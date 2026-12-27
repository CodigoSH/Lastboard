package middleware

import (
	"bytes"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"golang.org/x/net/websocket"
)

func stallServer(t *testing.T, wait time.Duration, h http.HandlerFunc) *httptest.Server {
	t.Helper()
	old := WriteStallTimeout
	WriteStallTimeout = wait
	var answering sync.WaitGroup
	cut := CutStalledReaders(h)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		answering.Add(1)
		defer answering.Done()
		cut.ServeHTTP(w, r)
	}))
	t.Cleanup(func() {
		srv.Close()
		answering.Wait() // closing the server does not wait for a WebSocket
		WriteStallTimeout = old
	})
	return srv
}

func ask(t *testing.T, srv *httptest.Server) net.Conn {
	t.Helper()
	conn, err := net.Dial("tcp", srv.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	fmt.Fprint(conn, "GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
	return conn
}

// More than the buffers of both ends of a connection hold.
var largeAnswer = bytes.Repeat([]byte("x"), 32<<20)

func TestAClientThatDoesNotReadItsAnswerIsCutOff(t *testing.T) {
	ended := make(chan error, 1)
	srv := stallServer(t, 200*time.Millisecond, func(w http.ResponseWriter, r *http.Request) {
		_, err := w.Write(largeAnswer)
		ended <- err
	})
	ask(t, srv)
	select {
	case err := <-ended:
		if err == nil {
			t.Error("the whole answer was written to a client that read none of it")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the answer was still waiting for a client that does not read")
	}
}

// Slow is not stopped: one that keeps reading takes as long as it needs, though
// the answer as a whole takes far longer than the wait.
func TestAClientThatReadsSlowlyGetsItsWholeAnswer(t *testing.T) {
	const wait = 500 * time.Millisecond
	srv := stallServer(t, wait, func(w http.ResponseWriter, r *http.Request) { w.Write(largeAnswer) })
	conn := ask(t, srv)
	start, got := time.Now(), 0
	buf := make([]byte, 1<<20)
	for {
		n, err := conn.Read(buf)
		got += n
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatalf("after %d bytes and %s: %v", got, time.Since(start), err)
		}
		time.Sleep(time.Duration(n) * 60 * time.Millisecond / (1 << 20))
	}
	if got < len(largeAnswer) {
		t.Errorf("got %d bytes of %d", got, len(largeAnswer))
	}
	if took := time.Since(start); took < 2*wait {
		t.Errorf("it took %s, too little to show anything about a wait of %s", took, wait)
	}
}

// An answer that takes long to work out, or comes in steps far apart, is whole;
// and so is the next one on the same connection.
func TestAnAnswerThatTakesLongIsNotCut(t *testing.T) {
	const wait = 100 * time.Millisecond
	srv := stallServer(t, wait, func(w http.ResponseWriter, r *http.Request) {
		for range 2 {
			time.Sleep(2 * wait)
			fmt.Fprint(w, "step ")
			time.Sleep(2 * wait)
			w.(http.Flusher).Flush()
		}
		time.Sleep(2 * wait)
		fmt.Fprint(w, "done")
	})
	for range 2 {
		asked := time.Now()
		res, err := srv.Client().Get(srv.URL)
		if err != nil {
			t.Fatal(err)
		}
		first := make([]byte, len("step "))
		if _, err := io.ReadFull(res.Body, first); err != nil {
			t.Fatal(err)
		}
		until := time.Since(asked)
		rest, err := io.ReadAll(res.Body)
		res.Body.Close()
		if body := string(first) + string(rest); err != nil || body != "step step done" {
			t.Errorf("got %q, %v", body, err)
		}
		if all := time.Since(asked); until > all/2 {
			t.Errorf("the first step came after %s of %s: the steps were kept to the end", until, all)
		}
		time.Sleep(2 * wait)
	}
}

func TestAWebSocketIsLeftWithoutTheWait(t *testing.T) {
	const wait = 100 * time.Millisecond
	srv := stallServer(t, wait, websocket.Handler(func(ws *websocket.Conn) {
		time.Sleep(3 * wait)
		io.WriteString(ws, "still here")
	}).ServeHTTP)
	ws, err := websocket.Dial("ws"+srv.URL[len("http"):], "", srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	defer ws.Close()
	var got string
	if err := websocket.Message.Receive(ws, &got); err != nil || got != "still here" {
		t.Errorf("got %q, %v", got, err)
	}
}
