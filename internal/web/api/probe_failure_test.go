package api

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// When no HTTP answer comes back there is no status code to explain it, so the
// check keeps which kind of failure it was.
func TestACheckWithNoAnswerSaysWhy(t *testing.T) {
	closed := httptest.NewServer(http.NotFoundHandler())
	closedURL := closed.URL
	closed.Close()
	plain := httptest.NewServer(http.NotFoundHandler())
	defer plain.Close()
	hangs := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		time.Sleep(time.Second)
	}))
	defer hangs.Close()
	drops := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic(http.ErrAbortHandler)
	}))
	defer drops.Close()
	short, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	for name, tc := range map[string]struct {
		ctx    context.Context
		url    string
		up     bool
		reason string
	}{
		"a name that does not resolve":         {context.Background(), "http://no-such-host.invalid/", false, "dns"},
		"nothing listens":                      {context.Background(), closedURL, false, "refused"},
		"https asked of a plain port":          {context.Background(), strings.Replace(plain.URL, "http://", "https://", 1), true, "tls"},
		"no answer in time":                    {short, hangs.URL, false, "timeout"},
		"hangs up without answering":           {context.Background(), drops.URL, true, "other"},
		"an account without the local network": {util.InternetOnly(context.Background()), plain.URL, false, "blocked"},
	} {
		up, _, code, reason := probeTimed(tc.ctx, tc.url)
		if up != tc.up || code != 0 || reason != tc.reason {
			t.Errorf("%s: up=%v code=%d reason=%q, want up=%v with %q", name, up, code, reason, tc.up, tc.reason)
		}
	}
}

// With a status code the code is the reason, and a second one would only be able
// to contradict it.
func TestACheckThatWasAnsweredKeepsNoReason(t *testing.T) {
	for _, status := range []int{http.StatusOK, http.StatusNotFound, http.StatusInternalServerError, http.StatusBadGateway} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
		}))
		_, _, code, reason := probeTimed(context.Background(), srv.URL)
		srv.Close()
		if code != status || reason != "" {
			t.Errorf("%d: code=%d reason=%q, want the code and no reason", status, code, reason)
		}
	}
}

func TestDNSFailuresThatAreTimeoutsAreStillDNS(t *testing.T) {
	err := &net.OpError{Op: "dial", Err: &net.DNSError{Name: "x", IsTimeout: true}}
	if got := probeFailure(err); got != "dns" {
		t.Errorf("a lookup that timed out = %q, want dns: the name server is what to look at", got)
	}
}

// The reason travels with the check to everything the page reads: the checks, the
// current state, and the outages by both of the ways they are computed.
func TestTheReasonReachesTheHistoryAndTheOutages(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	itemID := seedItem(t, store)
	userID := ownerOf(t, store, itemID)
	if _, err := db.Exec(`UPDATE items SET content = '{"label":"a","url":"http://a.example","statusCheck":true}' WHERE id = ?`, itemID); err != nil {
		t.Fatal(err)
	}

	ms := 5
	for _, c := range []struct {
		up     bool
		reason string
	}{{true, ""}, {false, "dns"}, {false, "refused"}, {true, "tls"}, {false, "timeout"}} {
		if err := store.Record(itemID, c.up, &ms, 0, c.reason); err != nil {
			t.Fatal(err)
		}
	}
	// A minute apart, oldest first, so that no two outages begin at one moment.
	if _, err := db.Exec(`UPDATE monitor_checks SET checked_at = datetime('now', '-' || (10 - (id - (SELECT MIN(id) FROM monitor_checks))) || ' minutes')`); err != nil {
		t.Fatal(err)
	}
	since, now := time.Now().Add(-time.Hour), time.Now().Add(time.Second)

	history, err := store.History(itemID, since)
	if err != nil || len(history) != 5 || history[1].Failure != "dns" {
		t.Fatalf("history, oldest first: %+v, %v", history, err)
	}
	checks, err := store.Recent(itemID, 10)
	if err != nil || len(checks) != 5 {
		t.Fatalf("recent: %d checks, %v", len(checks), err)
	}
	if checks[0].Failure != "timeout" || checks[1].Failure != "tls" {
		t.Errorf("newest checks carry %q and %q, want timeout and tls", checks[0].Failure, checks[1].Failure)
	}
	recent, err := store.RecentChecks(itemID, since, 1)
	if err != nil || len(recent) != 1 || recent[0].Failure != "timeout" {
		t.Errorf("recent checks: %+v, %v", recent, err)
	}
	page, _, err := store.ChecksPage(itemID, since, "", 2)
	if err != nil || len(page) != 2 || page[1].Failure != "tls" {
		t.Errorf("a page of checks: %+v, %v", page, err)
	}

	handler := &MonitorHandler{DB: db, store: store}
	quick, err := handler.outagesOfItem(context.Background(), itemID, since, now)
	if err != nil || len(quick) != 2 {
		t.Fatalf("outages: %+v, %v", quick, err)
	}
	slow, err := handler.incidentsAcrossScan(context.Background(), userID, since, now)
	if err != nil || len(slow) != 2 {
		t.Fatalf("outages by scan: %+v, %v", slow, err)
	}
	// An outage says why it began.
	if quick[0].Failure != "dns" || quick[1].Failure != "timeout" {
		t.Errorf("outages carry %q and %q, want dns and timeout", quick[0].Failure, quick[1].Failure)
	}
	if slow[0].Failure != "timeout" || slow[1].Failure != "dns" { // newest first
		t.Errorf("the scan carries %q and %q, want timeout and dns", slow[0].Failure, slow[1].Failure)
	}

	stats, err := store.OverviewStats(userID, since)
	if err != nil || stats[itemID].LastFailure != "timeout" {
		t.Errorf("current state: %+v, %v", stats[itemID], err)
	}
}
