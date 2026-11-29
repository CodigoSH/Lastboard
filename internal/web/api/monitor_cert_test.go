package api

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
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

// A kept connection shows the certificate it was opened with. While one is near
// its end, the next check has to open a new one, or a renewal is not seen.
func TestARenewalIsSeenWhileTheOldCertificateIsNearItsEnd(t *testing.T) {
	var renewed atomic.Bool
	old := selfSigned(t, time.Now().Add(3*24*time.Hour))
	fresh := selfSigned(t, time.Now().Add(200*24*time.Hour))
	srv := httptest.NewUnstartedServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	// A whole config per handshake: the test server adds a certificate of its own,
	// and that one wins over GetCertificate when the address is an IP.
	srv.TLS = &tls.Config{GetConfigForClient: func(*tls.ClientHelloInfo) (*tls.Config, error) {
		cert := old
		if renewed.Load() {
			cert = fresh
		}
		return &tls.Config{Certificates: []tls.Certificate{*cert}}, nil
	}}
	srv.StartTLS()
	defer srv.Close()

	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: srv.URL}
	check := func() time.Time {
		var expires time.Time
		probeWithCert(context.Background(), srv.URL, &expires)
		m.evalCert(context.Background(), item, expires, notifyConfig{})
		return expires
	}
	first := check()
	renewed.Store(true)
	if second := check(); !second.After(first.Add(100 * 24 * time.Hour)) {
		t.Errorf("after the renewal the check still sees %v, as before (%v)", second, first)
	}
}

// selfSigned makes a certificate for 127.0.0.1 that expires when asked.
func selfSigned(t *testing.T, notAfter time.Time) *tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(notAfter.Unix()), Subject: pkix.Name{CommonName: "localhost"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: notAfter, IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return &tls.Certificate{Certificate: [][]byte{der}, PrivateKey: key}
}

// The certificate shown is that of the address the bookmark has now, and a port
// check has none.
func TestACertificateBelongsToItsAddress(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	userID := ownerOf(t, store, id)
	if err := store.SaveCert(id, "https://a.example", time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	shown := func(it MonitoredItem) bool {
		certs, err := store.Certs(userID)
		if err != nil {
			t.Fatal(err)
		}
		_, ok := certFor(certs, it)
		return ok
	}
	if !shown(MonitoredItem{ID: id, URL: "https://a.example"}) {
		t.Error("the certificate of the address is not shown")
	}
	if shown(MonitoredItem{ID: id, URL: "https://b.example"}) {
		t.Error("another address was given the certificate of the one before")
	}
	if shown(MonitoredItem{ID: id, URL: "https://a.example", Check: checkOptions{kind: checkTCP}}) {
		t.Error("a port check was given a certificate")
	}
	// The first check of the new address fails before any certificate is seen.
	if err := store.SaveCert(id, "https://b.example", time.Time{}); err != nil {
		t.Fatal(err)
	}
	if certs, _ := store.Certs(userID); len(certs) != 0 {
		t.Errorf("the old address's certificate was kept: %v", certs)
	}
}

// A bookmark changed to a port check forgets the certificate read before.
func TestAPortCheckForgetsTheCertificate(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	userID := ownerOf(t, store, id)
	if err := store.SaveCert(id, "https://a.example", time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	tcp, _ := checkOptionsOf(checkTCP, "")
	m.evalCert(context.Background(), MonitoredItem{ID: id, UserID: userID, URL: "https://a.example", Check: tcp}, time.Time{}, notifyConfig{})
	if certs, err := store.Certs(userID); err != nil || len(certs) != 0 {
		t.Errorf("after a port check: %v, %v; want nothing kept", certs, err)
	}
}

// The single-address status check follows the bookmark's choice too. With no
// session in the request it reads nobody's choice, and answers as the default.
func TestTheSingleStatusCheckWithoutAnAccountReadsNoOptions(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	if _, err := db.Exec(`UPDATE items SET content = ? WHERE id = ?`, `{"label":"a","url":"`+srv.URL+`","statusCheck":true,"okCodes":"200"}`, id); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	(&DashboardHandler{DB: db}).CheckHealth(rec, httptest.NewRequest(http.MethodGet, "/api/dashboard/health?url="+srv.URL, nil))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"up"`) {
		t.Errorf("%d %s, want up: no account, no options", rec.Code, rec.Body.String())
	}
}

// The background monitor checks each bookmark the way the bookmark asks.
func TestTheSchedulerChecksAsTheBookmarkAsks(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	only200, _ := checkOptionsOf("", "200")
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	m.probe(context.Background(), []MonitoredItem{{ID: id, UserID: ownerOf(t, store, id), URL: srv.URL, Check: only200}}, false)
	checks, err := store.Recent(id, 1)
	if err != nil || len(checks) != 1 || checks[0].Up || checks[0].StatusCode != 404 {
		t.Errorf("recorded %+v, %v; want down with 404, which the bookmark does not accept", checks, err)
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
