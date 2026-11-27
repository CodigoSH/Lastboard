package api

import (
	"context"
	"encoding/binary"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// A reverse proxy answers for a service that is not there. Its port is open, so
// the TCP fallback used to call a stopped service up.
func TestAGatewayErrorIsDownEvenThoughTheProxyAccepts(t *testing.T) {
	for _, status := range []int{http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout} {
		var gets int32
		proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodGet {
				atomic.AddInt32(&gets, 1)
			}
			w.WriteHeader(status)
		}))
		up, latency, code, _ := probeTimed(context.Background(), proxy.URL)
		proxy.Close()
		if up || latency != nil || code != status {
			t.Errorf("%d from a proxy: up=%v latency=%v code=%d, want down with that code", status, up, latency, code)
		}
		if got := atomic.LoadInt32(&gets); got != 1 {
			t.Errorf("%d: GET was asked %d times, want once before giving the verdict", status, got)
		}
	}
}

// Some services answer HEAD with a gateway error and GET properly. The latency
// is then that of the GET.
func TestAGatewayErrorToHEADAloneIsAskedAgainWithGET(t *testing.T) {
	const wasted = 600 * time.Millisecond
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			time.Sleep(wasted)
			w.WriteHeader(http.StatusServiceUnavailable)
		}
	}))
	defer srv.Close()

	up, latency, code, _ := probeTimed(context.Background(), srv.URL)
	if !up || latency == nil || code != http.StatusOK {
		t.Fatalf("up=%v latency=%v code=%d, want up with 200", up, latency, code)
	}
	if *latency >= int(wasted.Milliseconds())/2 {
		t.Errorf("latency %d ms still carries the %v the HEAD took", *latency, wasted)
	}
}

// HEAD said the proxy had nothing, and GET never answered.
func TestAGatewayErrorFollowedBySilenceIsDown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		panic(http.ErrAbortHandler)
	}))
	defer srv.Close()

	up, latency, code, _ := probeTimed(context.Background(), srv.URL)
	if up || latency != nil || code != http.StatusBadGateway {
		t.Errorf("up=%v latency=%v code=%d, want down with 502", up, latency, code)
	}
}

// When the port answers for a request that failed, the figure is how long the
// port took, not how long was spent waiting for the request that failed.
func TestTheFallbackLatencyLeavesOutTheFailedRequest(t *testing.T) {
	const wasted = 600 * time.Millisecond
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(wasted)
		panic(http.ErrAbortHandler)
	}))
	defer srv.Close()

	began := time.Now()
	up, latency, code, _ := probeTimed(context.Background(), srv.URL)
	if time.Since(began) < wasted {
		t.Fatal("the request did not take its time, so this measures nothing")
	}
	if !up || latency == nil || code != 0 {
		t.Fatalf("up=%v latency=%v code=%d, want up through the port", up, latency, code)
	}
	if *latency >= int(wasted.Milliseconds())/2 {
		t.Errorf("latency %d ms still carries the %v the failed request took", *latency, wasted)
	}
}

// countingDNS stands in for the system's name server for one name, answering
// 127.0.0.1, and counts how many times its address is asked for.
func countingDNS(t *testing.T, name string) *int32 {
	t.Helper()
	server, err := net.ListenPacket("udp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	var asked int32
	go func() {
		buf := make([]byte, 1500)
		for {
			n, from, err := server.ReadFrom(buf)
			if err != nil {
				return
			}
			// The question: labels from byte 12, then its type and class.
			var labels []string
			i := 12
			for i < n && buf[i] != 0 {
				end := i + 1 + int(buf[i])
				labels = append(labels, string(buf[i+1:end]))
				i = end
			}
			end := i + 5
			qtype := binary.BigEndian.Uint16(buf[i+1:])
			ours := strings.EqualFold(strings.Join(labels, "."), name)

			reply := []byte{buf[0], buf[1], 0x81, 0x80, 0, 1, 0, 0, 0, 0, 0, 0}
			if !ours {
				reply[3] = 0x83 // no such name
			}
			reply = append(reply, buf[12:end]...)
			if ours && qtype == 1 { // A
				atomic.AddInt32(&asked, 1)
				reply[7] = 1
				reply = append(reply, 0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 0, 0, 4, 127, 0, 0, 1)
			}
			_, _ = server.WriteTo(reply, from)
		}
	}()
	previous := net.DefaultResolver
	net.DefaultResolver = &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "udp", server.LocalAddr().String())
	}}
	t.Cleanup(func() {
		net.DefaultResolver = previous
		server.Close()
	})
	return &asked
}

// One lookup per check. A check used to resolve the name and then let the
// request resolve it again; a name server that drops queries over a rate limit
// lost the second one, and the check cost the whole dial timeout.
func TestACheckLooksTheNameUpOnce(t *testing.T) {
	var host atomic.Value
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host.Store(r.Host)
	}))
	defer srv.Close()
	const name = "once.probe.test"
	asked := countingDNS(t, name)
	_, port, err := net.SplitHostPort(srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}

	up, _, code, _ := probeTimed(context.Background(), "http://"+net.JoinHostPort(name, port)+"/")
	if !up || code != http.StatusOK {
		t.Fatalf("up=%v code=%d, want 200 by name", up, code)
	}
	if got, _ := host.Load().(string); got != net.JoinHostPort(name, port) {
		t.Errorf("Host = %q, want the name that was asked for", got)
	}
	if got := atomic.LoadInt32(asked); got != 1 {
		t.Errorf("the name was looked up %d times for one check, want once", got)
	}
}
