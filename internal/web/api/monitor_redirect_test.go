package api

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// A channel whose address answers with a redirect that turns the POST into a
// GET (301, 302, 303) did not receive the alert: it must count as failed, so it
// is sent again, not as delivered.
func TestARedirectThatDropsTheAlertIsNotDelivered(t *testing.T) {
	for _, code := range []int{http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther} {
		var bodies []string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/hook" {
				http.Redirect(w, r, "/hook/", code)
				return
			}
			b, _ := io.ReadAll(r.Body)
			bodies = append(bodies, string(b))
		}))
		cfg := notifyConfig{Enabled: true, Type: "webhook", URL: srv.URL + "/hook"}
		err := sendNotice(context.Background(), cfg, Notice{Service: "x", Title: "x is down", Body: "b"})
		srv.Close()
		if err == nil {
			t.Errorf("%d: counted as delivered, and the address received %q", code, bodies)
		}
	}
}

// A 307 or 308 keeps the method and the body, so the alert arrives and counts.
func TestARedirectThatKeepsTheAlertIsFollowed(t *testing.T) {
	var got string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/hook" {
			http.Redirect(w, r, "/hook/", http.StatusPermanentRedirect)
			return
		}
		b, _ := io.ReadAll(r.Body)
		got = string(b)
	}))
	defer srv.Close()
	cfg := notifyConfig{Enabled: true, Type: "webhook", URL: srv.URL + "/hook"}
	if err := sendNotice(context.Background(), cfg, Notice{Service: "x", Title: "x is down", Body: "b"}); err != nil {
		t.Fatalf("a 308 on the same server should be followed: %v", err)
	}
	if !strings.Contains(got, "x is down") {
		t.Errorf("the alert did not arrive whole after the 308: %q", got)
	}
}
