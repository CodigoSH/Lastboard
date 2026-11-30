package main

import (
	"net/http"
	"testing"
	"time"
)

// A connection nobody is using is closed. The two waits that would cover the
// whole of a request or of its answer stay unset: each request's body has its
// own, and an answer that reports its progress takes as long as it takes.
func TestTheServerClosesIdleConnections(t *testing.T) {
	s := newHTTPServer(":0", http.NotFoundHandler())
	if s.IdleTimeout != 3*time.Minute {
		t.Errorf("IdleTimeout = %s", s.IdleTimeout)
	}
	if s.ReadHeaderTimeout != 5*time.Second {
		t.Errorf("ReadHeaderTimeout = %s", s.ReadHeaderTimeout)
	}
	if s.ReadTimeout != 0 || s.WriteTimeout != 0 {
		t.Errorf("ReadTimeout = %s, WriteTimeout = %s", s.ReadTimeout, s.WriteTimeout)
	}
}
