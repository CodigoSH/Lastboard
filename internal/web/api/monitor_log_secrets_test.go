package api

// A webhook's path or query, and a push endpoint, are credentials: a log line
// about a send that failed must say why without writing them down.

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"sync"
	"testing"
)

type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string { s.mu.Lock(); defer s.mu.Unlock(); return s.b.String() }

func captureLogs(t *testing.T) *syncBuffer {
	t.Helper()
	buf := &syncBuffer{}
	before := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(buf, nil)))
	t.Cleanup(func() { slog.SetDefault(before) })
	return buf
}

func TestAnAlertThatCannotBeSentLogsNoSecretOfItsAddress(t *testing.T) {
	r := newAlertRig(t)
	logs := captureLogs(t)
	cfg := channels(1)
	// Nothing listens on port 1: the send fails in the transport, whose error names the whole address.
	cfg.Enabled, cfg.Type, cfg.Channel = true, "webhook", "cha"
	cfg.URL = "http://127.0.0.1:1/hooks/s3cr3t-path?key=s3cr3t-query"
	r.m.evalAlertCode(context.Background(), r.item, false, 0, cfg)
	r.settle()
	out := logs.String()
	if !strings.Contains(out, "alert failed") {
		t.Fatalf("the failure was not logged: %q", out)
	}
	if strings.Contains(out, "s3cr3t") {
		t.Errorf("the log carries the address's secret: %s", out)
	}
	if !strings.Contains(out, "refused") {
		t.Errorf("the log no longer says why it failed: %s", out)
	}
}

func TestAPushServiceThatCannotBeReachedLogsNoEndpoint(t *testing.T) {
	logs := captureLogs(t)
	db, _ := setupTestDB(t)
	s := NewPushSender(db)
	private, _, err := s.VAPIDKeys()
	if err != nil {
		t.Fatal(err)
	}
	s.allowed = func(string) bool { return true } // a local address stands in for a push service
	b := newBrowser(t)
	sub := pushSubscription{ID: 1, Endpoint: "https://127.0.0.1:1/send/s3cr3t-device", P256dh: b.p256dh, Auth: b.auth}
	s.sendOne(context.Background(), sub, []byte(`{}`), private, "high")
	out := logs.String()
	if !strings.Contains(out, "could not be reached") {
		t.Fatalf("the failure was not logged: %q", out)
	}
	if strings.Contains(out, "s3cr3t") {
		t.Errorf("the log carries the device's endpoint: %s", out)
	}
}
