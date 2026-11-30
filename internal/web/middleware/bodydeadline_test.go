package middleware

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"golang.org/x/net/websocket"
)

const shortWait = 300 * time.Millisecond

// shortBodyTimeouts makes the waits short enough to sit through.
func shortBodyTimeouts(t *testing.T) {
	t.Helper()
	body, upload := BodyReadTimeout, UploadReadTimeout
	BodyReadTimeout, UploadReadTimeout = shortWait, 5*time.Second
	t.Cleanup(func() { BodyReadTimeout, UploadReadTimeout = body, upload })
}

func limitedServer(t *testing.T, h http.HandlerFunc) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(LimitBody(h))
	t.Cleanup(srv.Close)
	return srv
}

// dialPost opens a connection and announces a body of size bytes, sending none.
// The connection has a deadline of its own, so a server that never gives up
// fails the test instead of hanging it.
func dialPost(t *testing.T, srv *httptest.Server, size int) net.Conn {
	t.Helper()
	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(4 * time.Second))
	fmt.Fprintf(conn, "POST /api/x HTTP/1.1\r\nHost: x\r\nContent-Length: %d\r\n\r\n", size)
	return conn
}

func readingHandler(read chan<- error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, err := io.ReadAll(r.Body)
		read <- err
	}
}

func waitRead(t *testing.T, read <-chan error) error {
	t.Helper()
	select {
	case err := <-read:
		return err
	case <-time.After(3 * time.Second):
		t.Fatal("the server was still waiting for the body")
		return nil
	}
}

func TestABodyThatStopsArrivingIsCutOff(t *testing.T) {
	shortBodyTimeouts(t)
	read := make(chan error, 1)
	conn := dialPost(t, limitedServer(t, readingHandler(read)), 100)
	_, _ = conn.Write([]byte("only this"))
	if err := waitRead(t, read); err == nil {
		t.Fatal("a body that never finished was read without an error")
	}
}

// The wait is for the whole body: one that each byte started again would let a
// body sent byte by byte stay for as long as its sender likes.
func TestABodySentByteByByteIsCutOff(t *testing.T) {
	shortBodyTimeouts(t)
	read := make(chan error, 1)
	conn := dialPost(t, limitedServer(t, readingHandler(read)), 1000)
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		for {
			select {
			case <-stop:
				return
			case <-time.After(shortWait / 6):
				if _, err := conn.Write([]byte("x")); err != nil {
					return
				}
			}
		}
	}()
	if err := waitRead(t, read); err == nil {
		t.Fatal("a body sent byte by byte was read without an error")
	}
}

// A handler that turns the request away without reading it does not leave the
// connection waiting for the body either.
func TestABodyNobodyReadsDoesNotHoldTheConnection(t *testing.T) {
	shortBodyTimeouts(t)
	conn := dialPost(t, limitedServer(t, func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "no", http.StatusUnauthorized)
	}), 100)
	start := time.Now()
	_, err := io.ReadAll(conn) // until the server closes it
	if ne, ok := err.(net.Error); ok && ne.Timeout() {
		t.Fatalf("the connection was still open after %s", time.Since(start))
	}
}

// What takes long after the request has arrived is not touched: an update that
// reports its steps, or an order a slow server takes a while to carry out.
func TestAnAnswerMayTakeLongerThanItsBody(t *testing.T) {
	shortBodyTimeouts(t)
	srv := limitedServer(t, func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.ReadAll(r.Body); err != nil {
			t.Errorf("reading the body: %v", err)
		}
		select {
		case <-r.Context().Done():
			t.Error("the request was cancelled while it was being answered")
		case <-time.After(3 * shortWait):
		}
		io.WriteString(w, "done")
	})
	client := &http.Client{Timeout: 4 * time.Second}
	for name, body := range map[string]io.Reader{"with a body": strings.NewReader(`{"a":1}`), "without one": nil} {
		req, _ := http.NewRequest(http.MethodPost, srv.URL+"/api/x", body)
		res, err := client.Do(req)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		got, _ := io.ReadAll(res.Body)
		res.Body.Close()
		if string(got) != "done" {
			t.Errorf("%s: answered %q", name, got)
		}
	}
}

// A handler that expects a whole file asks for longer, and gets it.
func TestAnUploadMayAskForLonger(t *testing.T) {
	shortBodyTimeouts(t)
	read := make(chan error, 1)
	conn := dialPost(t, limitedServer(t, func(w http.ResponseWriter, r *http.Request) {
		AllowSlowUpload(w)
		readingHandler(read)(w, r)
	}), 8)
	_, _ = conn.Write([]byte("half"))
	time.Sleep(3 * shortWait)
	_, _ = conn.Write([]byte("rest"))
	if err := waitRead(t, read); err != nil {
		t.Fatalf("a slow upload was cut off: %v", err)
	}
	if res, err := http.ReadResponse(bufio.NewReader(conn), nil); err != nil || res.StatusCode != http.StatusOK {
		t.Fatalf("answer: %v %v", res, err)
	}
}

// The telemetry socket stays open past both waits: the server's for an idle
// connection and the one for a body.
func TestAWebSocketOutlivesTheWaits(t *testing.T) {
	shortBodyTimeouts(t)
	srv := httptest.NewUnstartedServer(LimitBody(websocket.Handler(func(ws *websocket.Conn) {
		_, _ = io.Copy(ws, ws)
	})))
	srv.Config.IdleTimeout = shortWait
	srv.Config.ReadHeaderTimeout = shortWait
	srv.Start()
	t.Cleanup(srv.Close)
	ws, err := websocket.Dial("ws://"+srv.Listener.Addr().String()+"/ws", "", srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	_ = ws.SetDeadline(time.Now().Add(4 * time.Second))
	time.Sleep(3 * shortWait)
	if err := websocket.Message.Send(ws, "still there"); err != nil {
		t.Fatal(err)
	}
	var back string
	if err := websocket.Message.Receive(ws, &back); err != nil || back != "still there" {
		t.Fatalf("got %q, %v", back, err)
	}
}
