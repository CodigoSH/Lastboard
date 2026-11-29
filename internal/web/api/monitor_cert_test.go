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
	var seen seenCert
	if up, _, _, _ := probeWithCert(context.Background(), secure.URL, &seen); !up {
		t.Fatal("the secure server should be up")
	}
	if !seen.expires.Equal(secure.Certificate().NotAfter) || !seen.issued.Equal(secure.Certificate().NotBefore) {
		t.Errorf("seen %v to %v, want the certificate's %v to %v", seen.issued, seen.expires, secure.Certificate().NotBefore, secure.Certificate().NotAfter)
	}
}

// The certificate is the service's own: not that of wherever it sends the check on to.
func TestTheCertificateIsNotThatOfARedirectTarget(t *testing.T) {
	secure := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	defer secure.Close()
	plain := httptest.NewServer(http.RedirectHandler(secure.URL, http.StatusFound))
	defer plain.Close()
	var seen seenCert
	if up, _, code, _ := probeWithCert(context.Background(), plain.URL, &seen); !up || code != http.StatusOK {
		t.Fatalf("the redirect was not followed: up=%v code=%d", up, code)
	}
	if !seen.expires.IsZero() {
		t.Errorf("a plain service was given the expiry %v of the address it redirects to", seen.expires)
	}
}

// A certificate renewed every few days always has less than two weeks left.
// It is a service that is fine: nothing is said until one has expired.
func TestAShortLivedCertificateIsWarnedAboutOnlyOnceExpired(t *testing.T) {
	var calls atomic.Int32
	hook := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { calls.Add(1) }))
	defer hook.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	cfg := notifyConfig{Enabled: true, Type: "webhook", URL: hook.URL, Catalog: alerttext.New(nil), Lang: "en"}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}

	// Six renewals of a seven-day certificate, each seen a few times.
	start := time.Now().Add(-6 * 24 * time.Hour)
	for i := range 6 {
		issued := start.Add(time.Duration(i) * 12 * time.Hour)
		for range 3 {
			m.evalCert(context.Background(), item, seenCert{issued: issued, expires: issued.Add(7 * 24 * time.Hour)}, cfg)
		}
	}
	time.Sleep(300 * time.Millisecond)
	if n := calls.Load(); n != 0 {
		t.Fatalf("a short-lived certificate that is renewed in time warned %d times, want none", n)
	}
	certs, err := store.Certs(item.UserID)
	if c, ok := certFor(certs, item); err != nil || !ok || !c.shortLived() {
		t.Errorf("the page is not told it is short-lived: %+v %v %v", c, ok, err)
	}

	// One that was not renewed and has run out is told of.
	m.evalCert(context.Background(), item, seenCert{issued: start.Add(-7 * 24 * time.Hour), expires: time.Now().Add(-time.Minute)}, cfg)
	for deadline := time.Now().Add(3 * time.Second); calls.Load() == 0 && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("an expired short-lived certificate warned %d times, want 1", n)
	}

	// The line is drawn at four weeks: a 30-day certificate is warned about early.
	long := seenCert{issued: time.Now().Add(-25 * 24 * time.Hour), expires: time.Now().Add(5 * 24 * time.Hour)}
	if long.shortLived() || long.stage(time.Now()) != certSoon {
		t.Errorf("a 30-day certificate counts as short-lived")
	}
	if (seenCert{expires: time.Now().Add(time.Hour)}).stage(time.Now()) != certSoon {
		t.Errorf("a certificate whose start was not read lost its warning")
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
		if err := store.SaveCert(id, address, seenCert{expires: expires}); err != nil {
			t.Fatal(err)
		}
	}
	claim := func(stage int, expires time.Time, want bool, when string) {
		t.Helper()
		got, err := store.ClaimCertWarning(id, stage, expires)
		if err != nil || got != want {
			t.Errorf("%s: claimed=%v err=%v, want %v", when, got, err, want)
		}
	}
	save("https://a.example", soon)
	claim(certSoon, soon, true, "first time within two weeks")
	save("https://a.example", soon) // the next check sees the same certificate
	claim(certSoon, soon, false, "again")
	claim(certExpired, soon, true, "when it expires")
	claim(certExpired, soon, false, "expired again")
	save("https://a.example", time.Time{}) // a check that failed saw no certificate: what is known is kept
	claim(certExpired, soon, false, "after a failed check")
	renewed := soon.Add(90 * 24 * time.Hour)
	save("https://a.example", renewed)
	claim(certSoon, renewed, true, "after a renewal")

	// Two servers behind one address, each with its own certificate: checks
	// see one and then the other, and neither is news a second time.
	other := renewed.Add(24 * time.Hour)
	save("https://a.example", other)
	claim(certSoon, other, true, "the second server's certificate")
	for range 3 {
		save("https://a.example", renewed)
		claim(certSoon, renewed, false, "back to the first server")
		save("https://a.example", other)
		claim(certSoon, other, false, "back to the second server")
	}

	// A certificate replaced by one that ends sooner is the one that matters most.
	sooner := soon.Add(-5 * 24 * time.Hour)
	save("https://a.example", sooner)
	claim(certSoon, sooner, true, "a replacement that ends earlier")
	claim(certSoon, sooner, false, "the same one again")

	// Taking back a warning that reached nobody takes back that one only: what
	// was told before stays told.
	if err := store.ReleaseCertWarning(id, certSoon, sooner, "https://a.example"); err != nil {
		t.Fatal(err)
	}
	claim(certSoon, other, false, "one told before, after another was taken back")
	claim(certSoon, sooner, true, "the one that was taken back")

	// A warning about the old address, taken back after the bookmark moved to a
	// new one with a certificate of the same date, leaves the new one's alone.
	save("https://moved.example", sooner)
	claim(certSoon, sooner, true, "the same date at the new address")
	if err := store.ReleaseCertWarning(id, certSoon, sooner, "https://a.example"); err != nil {
		t.Fatal(err)
	}
	claim(certSoon, sooner, false, "the new address's warning, after the old one's was taken back")
	save("https://a.example", sooner)

	// Another address is another certificate, whatever its date; both stages.
	save("https://b.example", soon)
	claim(certSoon, soon, true, "after the address changed")
	claim(certExpired, soon, true, "expired, after the address changed")
	// Also when the address changed while no certificate could be read.
	save("https://c.example", time.Time{})
	save("https://c.example", soon)
	claim(certExpired, soon, true, "after the address changed during a failed check")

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
		m.evalCert(context.Background(), item, seenCert{expires: expires}, cfg)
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
	day := 24 * time.Hour
	for name, old := range map[string]*tls.Certificate{
		"a year-long one in its warning window": selfSignedFrom(t, time.Now().Add(-360*day), time.Now().Add(3*day)),
		"a week-long one in its last third":     selfSignedFrom(t, time.Now().Add(-6*day), time.Now().Add(day)),
	} {
		t.Run(name, func(t *testing.T) { renewalIsSeen(t, old) })
	}
}

func renewalIsSeen(t *testing.T, old *tls.Certificate) {
	var renewed atomic.Bool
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
		var seen seenCert
		probeWithCert(context.Background(), srv.URL, &seen)
		expires := seen.expires
		m.evalCert(context.Background(), item, seen, notifyConfig{})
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
	return selfSignedFrom(t, time.Now().Add(-time.Hour), notAfter)
}

// selfSignedFrom is selfSigned with its start chosen too.
func selfSignedFrom(t *testing.T, notBefore, notAfter time.Time) *tls.Certificate {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(notAfter.Unix()), Subject: pkix.Name{CommonName: "localhost"},
		NotBefore: notBefore, NotAfter: notAfter, IPAddresses: []net.IP{net.ParseIP("127.0.0.1")},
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
	if err := store.SaveCert(id, "https://a.example", seenCert{expires: time.Now().Add(time.Hour)}); err != nil {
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
	if err := store.SaveCert(id, "https://b.example", seenCert{expires: time.Time{}}); err != nil {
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
	if err := store.SaveCert(id, "https://a.example", seenCert{expires: time.Now().Add(time.Hour)}); err != nil {
		t.Fatal(err)
	}
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	tcp, _ := checkOptionsOf(checkTCP, "")
	m.evalCert(context.Background(), MonitoredItem{ID: id, UserID: userID, URL: "https://a.example", Check: tcp}, seenCert{}, notifyConfig{})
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
	expires := time.Now().Add(24 * time.Hour)
	m.evalCert(context.Background(), item, seenCert{expires: expires}, notifyConfig{})
	if claimed, err := store.ClaimCertWarning(id, certSoon, expires); err != nil || !claimed {
		t.Errorf("claimed=%v err=%v, want the warning still to be given", claimed, err)
	}
}

// A warning no channel took was not given: it is tried again, an hour later and
// not at every check, until one takes it.
func TestAWarningNoChannelTookIsTriedAgainLater(t *testing.T) {
	var calls atomic.Int32
	var working atomic.Bool
	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		if !working.Load() {
			w.WriteHeader(http.StatusBadGateway)
		}
	}))
	defer hook.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	cfg := notifyConfig{Enabled: true, Type: "webhook", URL: hook.URL, Catalog: alerttext.New(nil), Lang: "en"}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	expires := time.Now().Add(5 * 24 * time.Hour)
	check := func() { m.evalCert(context.Background(), item, seenCert{expires: expires}, cfg) }
	waitFor := func(what string, done func() bool) {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); !done(); time.Sleep(10 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("waited in vain for %s", what)
			}
		}
	}

	check()
	waitFor("the first try", func() bool { return calls.Load() == 1 })
	key := certHoldKey{item: id, stage: certSoon, address: item.URL, expires: expires.Unix()}
	var until time.Time
	waitFor("the failed warning to be held", func() bool {
		v, ok := m.certHold.Load(key)
		if ok {
			until = v.(time.Time)
		}
		return ok
	})
	if left := time.Until(until); left < certRetryAfter-time.Minute || left > certRetryAfter {
		t.Errorf("held for %v, want %v", left, certRetryAfter)
	}
	waitFor("the warning to be given back", func() bool {
		var told int
		return db.QueryRow(`SELECT COUNT(*) FROM monitor_cert_told WHERE item_id = ?`, id).Scan(&told) == nil && told == 0
	})
	check() // within the hour: not tried
	time.Sleep(200 * time.Millisecond)
	if n := calls.Load(); n != 1 {
		t.Errorf("%d tries within the hour, want 1", n)
	}

	working.Store(true)
	m.certHold.Store(key, time.Now().Add(-time.Second)) // the hour has passed
	check()
	waitFor("the second try", func() bool { return calls.Load() == 2 })
	time.Sleep(200 * time.Millisecond)
	m.certHold.Delete(key)
	check() // it was taken this time: told once
	time.Sleep(200 * time.Millisecond)
	if n := calls.Load(); n != 2 {
		t.Errorf("%d tries after one got through, want 2", n)
	}
}

// The wait belongs to the warning that failed. A different one, the certificate
// expiring or another certificate, does not wait for it.
func TestAHeldWarningDoesNotHoldBackAnother(t *testing.T) {
	var calls atomic.Int32
	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer hook.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	cfg := notifyConfig{Enabled: true, Type: "webhook", URL: hook.URL, Catalog: alerttext.New(nil), Lang: "en"}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	tried := func(want int32, what string) {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); calls.Load() < want && time.Now().Before(deadline); {
			time.Sleep(10 * time.Millisecond)
		}
		time.Sleep(200 * time.Millisecond) // let it be held and given back
		if got := calls.Load(); got != want {
			t.Fatalf("%s: %d tries so far, want %d", what, got, want)
		}
	}
	soon := time.Now().Add(5 * 24 * time.Hour)
	m.evalCert(context.Background(), item, seenCert{expires: soon}, cfg)
	tried(1, "the first warning")
	m.evalCert(context.Background(), item, seenCert{expires: time.Now().Add(-time.Minute)}, cfg)
	tried(2, "the certificate has expired")
	m.evalCert(context.Background(), item, seenCert{expires: soon.Add(24 * time.Hour)}, cfg)
	tried(3, "another certificate")
	moved := item
	moved.URL = "https://b.example"
	m.evalCert(context.Background(), moved, seenCert{expires: soon}, cfg)
	tried(4, "the same date at another address")

	// The same certificate, now expired, while its "soon" warning waits: the
	// wait is that warning's alone. (The clock cannot be moved, so the wait is
	// planted for a certificate that has already ended.)
	ended := time.Now().Add(-time.Hour)
	m.certHold.Store(holdKeyFor(moved, certSoon, ended), time.Now().Add(time.Hour))
	m.evalCert(context.Background(), moved, seenCert{expires: ended}, cfg)
	tried(5, "the same certificate having expired")

	// What has waited its hour is forgotten the next time one is held.
	m.certHold.Store(certHoldKey{item: id, address: "https://gone.example"}, time.Now().Add(-time.Second))
	m.evalCert(context.Background(), moved, seenCert{expires: soon.Add(48 * time.Hour)}, cfg)
	tried(6, "yet another certificate")
	if _, kept := m.certHold.Load(certHoldKey{item: id, address: "https://gone.example"}); kept {
		t.Error("a wait that had ended was kept")
	}
}

// What was told about a bookmark's certificates goes with the bookmark.
func TestWhatWasToldGoesWithTheBookmark(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	expires := time.Now().Add(24 * time.Hour)
	if err := store.SaveCert(id, "https://a.example", seenCert{expires: expires}); err != nil {
		t.Fatal(err)
	}
	if ok, err := store.ClaimCertWarning(id, certSoon, expires); !ok || err != nil {
		t.Fatalf("claim %v %v", ok, err)
	}
	if _, err := db.Exec(`DELETE FROM items WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	var left int
	db.QueryRow(`SELECT (SELECT COUNT(*) FROM monitor_certs) + (SELECT COUNT(*) FROM monitor_cert_told)`).Scan(&left)
	if left != 0 {
		t.Errorf("%d certificate rows outlived their bookmark", left)
	}
}

// One channel that takes the warning is enough: it was given, and the channel
// that failed does not bring it round again.
func TestAWarningOneChannelTookIsNotRepeated(t *testing.T) {
	var good, bad atomic.Int32
	works := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { good.Add(1) }))
	defer works.Close()
	fails := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		bad.Add(1)
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer fails.Close()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	channel := func(url string) notifyConfig {
		return notifyConfig{Enabled: true, Type: "webhook", URL: url, Catalog: alerttext.New(nil), Lang: "en"}
	}
	cfg := channel(works.URL)
	cfg.Others = []notifyConfig{channel(fails.URL)}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	expires := time.Now().Add(5 * 24 * time.Hour)
	for range 3 {
		m.evalCert(context.Background(), item, seenCert{expires: expires}, cfg)
		time.Sleep(300 * time.Millisecond)
	}
	if good.Load() != 1 || bad.Load() != 1 {
		t.Errorf("the working channel got %d and the failing one %d, want 1 each", good.Load(), bad.Load())
	}
	// Counting the calls is not enough: a warning taken back waits an hour
	// before it goes again. It must not have been taken back at all.
	var told int
	if err := db.QueryRow(`SELECT COUNT(*) FROM monitor_cert_told WHERE item_id = ?`, id).Scan(&told); err != nil || told != 1 {
		t.Errorf("%d warnings are recorded as given (%v), want 1", told, err)
	}
	m.certHold.Range(func(k, _ any) bool {
		t.Errorf("a warning a channel took is waiting to be tried again: %+v", k)
		return true
	})
}

// A kept connection is dropped only near a certificate's end. For one renewed
// every few days that is its last third, not its whole life: the client is
// shared, and every check of such a certificate dropped every monitor's
// connections.
func TestAShortLivedCertificateDropsConnectionsOnlyInItsLastThird(t *testing.T) {
	now := time.Now()
	week := seenCert{issued: now.Add(-2 * 24 * time.Hour), expires: now.Add(5 * 24 * time.Hour)}
	if week.nearEnd(now) {
		t.Error("a 7-day certificate with 5 days left is near its end")
	}
	week = seenCert{issued: now.Add(-6 * 24 * time.Hour), expires: now.Add(24 * time.Hour)}
	if !week.nearEnd(now) {
		t.Error("a 7-day certificate with one day left is not near its end")
	}
	// A long one is near its end in the warning window, as before.
	year := seenCert{issued: now.Add(-300 * 24 * time.Hour), expires: now.Add(10 * 24 * time.Hour)}
	if !year.nearEnd(now) {
		t.Error("a year-long certificate with 10 days left is not near its end")
	}
	unknown := seenCert{expires: now.Add(60 * 24 * time.Hour)}
	if unknown.nearEnd(now) {
		t.Error("a certificate with 60 days left and no known start is near its end")
	}
}
