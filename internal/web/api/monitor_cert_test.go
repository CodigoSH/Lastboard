package api

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
)

func TestACheckReadsWhenTheCertificateExpires(t *testing.T) {
	secure := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer secure.Close()
	var expires time.Time
	if up, _, _, _ := probeWithCert(context.Background(), secure.URL, &expires); !up {
		t.Fatal("the secure server should be up")
	}
	if !expires.Equal(secure.Certificate().NotAfter) {
		t.Errorf("expiry = %v, want the certificate's %v", expires, secure.Certificate().NotAfter)
	}
}

// The certificate is the service's own: not that of wherever it sends the check on to.
func TestTheCertificateIsNotThatOfARedirectTarget(t *testing.T) {
	secure := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer secure.Close()
	plain := httptest.NewServer(http.RedirectHandler(secure.URL, http.StatusFound))
	defer plain.Close()
	var expires time.Time
	if up, _, code, _ := probeWithCert(context.Background(), plain.URL, &expires); !up || code != http.StatusOK {
		t.Fatalf("the redirect was not followed: up=%v code=%d", up, code)
	}
	if !expires.IsZero() {
		t.Errorf("a plain service was given the expiry %v of the address it redirects to", expires)
	}
}

func TestCertificateStages(t *testing.T) {
	now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		left        time.Duration
		stage, days int
	}{
		{30 * 24 * time.Hour, certFine, 30},
		{14*24*time.Hour + time.Minute, certFine, 15},
		{14 * 24 * time.Hour, certSoon, 14},
		{time.Hour, certSoon, 1},
		{0, certExpired, 0},
		{-48 * time.Hour, certExpired, 0},
	} {
		if got := certStage(now.Add(tc.left), now); got != tc.stage {
			t.Errorf("%v left: stage %d, want %d", tc.left, got, tc.stage)
		}
		if got := certDaysLeft(now.Add(tc.left), now); got != tc.days {
			t.Errorf("%v left: %d days, want %d", tc.left, got, tc.days)
		}
	}
}

// One warning when it comes within two weeks, one when it expires, none again
// after a restart, and it starts over when the certificate is renewed.
func TestEachCertificateWarningIsClaimedOnce(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	soon := time.Now().Add(10 * 24 * time.Hour).Truncate(time.Second)

	save := func(address string, expires time.Time) {
		t.Helper()
		if err := store.SaveCert(id, address, expires); err != nil {
			t.Fatal(err)
		}
	}
	claim := func(stage int, want bool, when string) {
		t.Helper()
		got, err := store.ClaimCertWarning(id, stage)
		if err != nil || got != want {
			t.Errorf("%s: claimed=%v err=%v, want %v", when, got, err, want)
		}
	}
	save("https://a.example", soon)
	claim(certSoon, true, "first time within two weeks")
	save("https://a.example", soon) // the next check sees the same certificate
	claim(certSoon, false, "again")
	claim(certExpired, true, "when it expires")
	claim(certExpired, false, "expired again")
	save("https://a.example", time.Time{}) // a check that failed saw no certificate: what is known is kept
	claim(certExpired, false, "after a failed check")
	save("https://a.example", soon.Add(90*24*time.Hour))
	claim(certSoon, true, "after a renewal")

	// An address that stops being https has no certificate to speak of.
	save("http://a.example", time.Time{})
	certs, err := store.Certs(ownerOf(t, store, id))
	if err != nil || len(certs) != 0 {
		t.Errorf("certificates after going to http: %v, %v", certs, err)
	}
}

func TestTheCheckSendsTheCertificateWarningOnce(t *testing.T) {
	got := make(chan string, 8)
	hook := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got <- string(body)
	}))
	defer hook.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	cfg := notifyConfig{Enabled: true, Type: "webhook", URL: hook.URL, Catalog: alerttext.New(nil), Lang: "en"}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	expires := time.Now().Add(5*24*time.Hour - time.Hour)

	for range 3 {
		m.evalCert(context.Background(), item, expires, cfg)
	}
	select {
	case body := <-got:
		if !strings.Contains(body, "Shop") || !strings.Contains(body, "Days left: 5") {
			t.Errorf("the warning does not name the service and the days: %s", body)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("no warning was sent")
	}
	select {
	case body := <-got:
		t.Errorf("a second warning for the same certificate: %s", body)
	case <-time.After(300 * time.Millisecond):
	}
}

// With nowhere to send it the warning is not used up: turning a channel on later
// still tells of it.
func TestAWarningWithNoChannelIsNotSpent(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	m.evalCert(context.Background(), item, time.Now().Add(24*time.Hour), notifyConfig{})
	if claimed, err := store.ClaimCertWarning(id, certSoon); err != nil || !claimed {
		t.Errorf("claimed=%v err=%v, want the warning still to be given", claimed, err)
	}
}
