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
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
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
		if got := certStage(now.Add(tc.left), now, certWindow(0)); got != tc.stage {
			t.Errorf("%v left: stage %d, want %d", tc.left, got, tc.stage)
		}
		if got := certDaysLeft(now.Add(tc.left), now); got != tc.days {
			t.Errorf("%v left: %d days, want %d", tc.left, got, tc.days)
		}
	}
}

// One warning when it comes within two weeks, one when it expires, none again
// after a restart, and it starts over when the certificate is renewed.
func TestEachCertificateWarningIsToldOnce(t *testing.T) {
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
	// claim says whether a channel still has this warning to hear, and if so
	// notes that it took it.
	claim := func(stage int, expires time.Time, want bool, when string) {
		t.Helper()
		told, err := store.Told(id, certWarning(stage, expires))
		if _, knows := told["c"]; err != nil || knows == want {
			t.Errorf("%s: still to be told=%v err=%v, want %v", when, !knows, err, want)
		}
		if err := store.MarkTold(id, "c", certWarning(stage, expires), time.Time{}, "", ""); err != nil {
			t.Fatal(err)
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
	idleClosedAt.Store(0) // no drop within the last hour holds this one back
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
	m.sends.Wait()
	if told, err := store.Told(id, certWarning(certSoon, expires)); err != nil || len(told) != 0 {
		t.Errorf("told=%v err=%v, want the warning still to be given", told, err)
	}
}

// A warning no channel took is not noted as told, and waits before it is sent
// again, however many checks come meanwhile.
func TestAWarningNoChannelTookWaitsBeforeItIsSentAgain(t *testing.T) {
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
	cfg := notifyConfig{Enabled: true, Type: "webhook", URL: hook.URL, Channel: "c", Catalog: alerttext.New(nil), Lang: "en"}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	expires := time.Now().Add(5 * 24 * time.Hour)
	check := func() {
		m.evalCert(context.Background(), item, seenCert{expires: expires}, cfg)
		m.sends.Wait()
	}
	for range 3 {
		check()
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("%d tries before the wait was over, want 1", n)
	}
	if told, err := store.Told(id, certWarning(certSoon, expires)); err != nil || len(told) != 0 {
		t.Errorf("a refused warning is noted as told: %v %v", told, err)
	}
	wait := "c|" + certWarning(certSoon, expires)
	if left := time.Until(m.alertState[id].retry[wait]); left < alertRetryAfter-time.Minute || left > alertRetryAfter {
		t.Errorf("it waits %v, want %v", left, alertRetryAfter)
	}
	m.alertState[id].retry[wait] = time.Now().Add(-time.Second) // the wait is over
	check()
	if n := calls.Load(); n != 2 {
		t.Errorf("%d tries after the wait, want 2", n)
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
	if err := store.MarkTold(id, "c", certWarning(certSoon, expires), time.Time{}, "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`DELETE FROM items WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	var left int
	db.QueryRow(`SELECT (SELECT COUNT(*) FROM monitor_certs) + (SELECT COUNT(*) FROM monitor_told)`).Scan(&left)
	if left != 0 {
		t.Errorf("%d certificate rows outlived their bookmark", left)
	}
}

// Each channel is told on its own: the one that took the warning is not sent it
// again, and the one that failed still has it to hear.
func TestEachChannelHearsACertificateWarningOnItsOwn(t *testing.T) {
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
	channel := func(id, url string) notifyConfig {
		return notifyConfig{Enabled: true, Type: "webhook", URL: url, Channel: id, Catalog: alerttext.New(nil), Lang: "en"}
	}
	cfg := channel("good", works.URL)
	cfg.Others = []notifyConfig{channel("bad", fails.URL)}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	expires := time.Now().Add(5 * 24 * time.Hour)
	for range 3 {
		m.evalCert(context.Background(), item, seenCert{expires: expires}, cfg)
		m.sends.Wait()
		clear(m.alertState[id].retry) // each check finds the wait over
	}
	if good.Load() != 1 || bad.Load() != 3 {
		t.Errorf("the working channel got %d and the failing one %d tries, want 1 and 3", good.Load(), bad.Load())
	}
}

// A kept connection is dropped only near a certificate's end. For one renewed
// every few days that is its last third, not its whole life: the client is
// shared, and every check of such a certificate dropped every monitor's
// connections.
func TestAShortLivedCertificateDropsConnectionsOnlyInItsLastThird(t *testing.T) {
	now := time.Now()
	week := seenCert{issued: now.Add(-2 * 24 * time.Hour), expires: now.Add(5 * 24 * time.Hour)}
	if week.nearEnd(now, certWindow(0)) {
		t.Error("a 7-day certificate with 5 days left is near its end")
	}
	week = seenCert{issued: now.Add(-6 * 24 * time.Hour), expires: now.Add(24 * time.Hour)}
	if !week.nearEnd(now, certWindow(0)) {
		t.Error("a 7-day certificate with one day left is not near its end")
	}
	// A long one is near its end in the warning window, as before.
	year := seenCert{issued: now.Add(-300 * 24 * time.Hour), expires: now.Add(10 * 24 * time.Hour)}
	if !year.nearEnd(now, certWindow(0)) {
		t.Error("a year-long certificate with 10 days left is not near its end")
	}
	unknown := seenCert{expires: now.Add(60 * 24 * time.Hour)}
	if unknown.nearEnd(now, certWindow(0)) {
		t.Error("a certificate with 60 days left and no known start is near its end")
	}
}

// Kept connections are dropped at most once an hour, however many certificates
// are near their end: the client is shared by every monitor.
func TestConnectionsAreDroppedAtMostOnceAnHour(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	m := &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}}
	item := MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}
	nearItsEnd := seenCert{expires: time.Now().Add(3 * 24 * time.Hour)}
	t.Cleanup(func() { idleClosedAt.Store(0) })

	recent := time.Now().Add(-10 * time.Minute).Unix()
	idleClosedAt.Store(recent)
	m.evalCert(context.Background(), item, nearItsEnd, notifyConfig{})
	if got := idleClosedAt.Load(); got != recent {
		t.Error("connections were dropped again ten minutes after the last time")
	}
	idleClosedAt.Store(time.Now().Add(-2 * time.Hour).Unix())
	m.evalCert(context.Background(), item, nearItsEnd, notifyConfig{})
	if got := idleClosedAt.Load(); time.Since(time.Unix(got, 0)) > time.Minute {
		t.Error("connections were not dropped two hours after the last time")
	}
}

// The number of days before the end is the account's to choose: a certificate with a month left is warned of for
// one that asked for 30 and left alone for one that did not.
func TestACertificateIsWarnedOfAtTheDaysTheAccountChose(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	expires := time.Now().Add(25 * 24 * time.Hour)
	cfg := channels(1, h)
	r.m.evalCert(context.Background(), r.item, seenCert{expires: expires}, cfg)
	r.settle()
	r.want(h, "", "25 days left and the default is 14")
	cfg.CertWarnDays = 30
	r.m.evalCert(context.Background(), r.item, seenCert{expires: expires}, cfg)
	r.settle()
	r.want(h, "certificate_expiring", "25 days left and the account asked for 30")
}

func TestTheDaysOfACertificateWarningAreKeptWithinWhatMakesSense(t *testing.T) {
	for saved, want := range map[string]int{"": 14, "abc": 14, "0": 14, "-3": 14, "1": 1, " 30 ": 30, "90": 90, "500": 90} {
		if got := certWarnDaysOf(saved); got != want {
			t.Errorf("%q: %d days, want %d", saved, got, want)
		}
	}
	if certWindow(0) != 14*24*time.Hour || certWindow(7) != 7*24*time.Hour || certWindow(1000) != 90*24*time.Hour {
		t.Error("the window does not follow the days")
	}
}

// With the warning off, which is how every account starts, nothing is said about a certificate, near its end or
// expired, and the page still knows when it ends.
func TestACertificateIsNotWarnedOfWhenTheAccountSwitchedTheWarningOff(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	cfg.CertWarnOff = true
	for _, left := range []time.Duration{5 * 24 * time.Hour, -time.Hour} {
		r.m.evalCert(context.Background(), r.item, seenCert{expires: time.Now().Add(left)}, cfg)
		r.settle()
		r.want(h, "", "the warning is off")
	}
	cfg.CertWarnOff = false
	r.m.evalCert(context.Background(), r.item, seenCert{expires: time.Now().Add(5 * 24 * time.Hour)}, cfg)
	r.settle()
	r.want(h, "certificate_expiring", "switched on again, it is told")
}

// Each channel says whether it carries certificate warnings. One that has not said answers as the account's
// one switch of earlier versions did, so nobody's warnings change by updating: off for whoever never turned
// them on, on for the channels of whoever did.
func TestWhichChannelsAreWarnedOfCertificates(t *testing.T) {
	r := newAlertRig(t)
	uid := r.item.UserID
	store := NewUserSettings(r.db)
	yes, no := true, false
	saved := func(list ...notifyChannel) (alerts, certs []string) {
		t.Helper()
		if err := saveChannels(store, uid, list); err != nil {
			t.Fatal(err)
		}
		cfg := r.m.notifyCfg(uid)
		for _, c := range cfg.alertTargets() {
			alerts = append(alerts, c.Channel)
		}
		for _, c := range cfg.certTargets() {
			certs = append(certs, c.Channel)
		}
		return alerts, certs
	}
	hook := func(id string, o notifyChannel) notifyChannel {
		o.ID, o.Type, o.URL, o.Enabled = id, "webhook", "http://hooks.test/"+id, true
		return o
	}
	before := []notifyChannel{hook("plain", notifyChannel{}), hook("updates-only", notifyChannel{AlertsOff: true, Updates: true})}

	if alerts, certs := saved(before...); !slices.Equal(alerts, []string{"plain"}) || len(certs) != 0 {
		t.Errorf("never turned on: alerts %v certificates %v", alerts, certs)
	}
	if err := store.Set(uid, keyMonCertOn, "1"); err != nil {
		t.Fatal(err)
	}
	if _, certs := saved(before...); !slices.Equal(certs, []string{"plain"}) {
		t.Errorf("turned on before: certificates %v, want the channel that carried alerts", certs)
	}
	alerts, certs := saved(
		hook("said-no", notifyChannel{Certs: &no}),
		hook("certs-only", notifyChannel{AlertsOff: true, Certs: &yes}),
	)
	if !slices.Equal(alerts, []string{"said-no"}) || !slices.Equal(certs, []string{"certs-only"}) {
		t.Errorf("chosen by channel: alerts %v certificates %v", alerts, certs)
	}
}

// A page loaded before channels had the switch saves them without it, and must not undo what was chosen.
func TestSavingChannelsWithoutTheCertificateSwitchKeepsIt(t *testing.T) {
	db, _ := setupTestDB(t)
	uid := ownerOf(t, NewMonitorStore(db), seedItem(t, NewMonitorStore(db)))
	store := NewUserSettings(db)
	yes := true
	if err := saveChannels(store, uid, []notifyChannel{{ID: "a", Type: "webhook", URL: "http://hooks.test/a", Enabled: true, Certs: &yes}}); err != nil {
		t.Fatal(err)
	}
	h := NewMonitorHandler(db)
	post := func(body string) {
		t.Helper()
		req := httptest.NewRequest("POST", "/api/monitor/channels", strings.NewReader(body))
		w := httptest.NewRecorder()
		h.UpdateChannels(w, middleware.ActAs(req, uid))
		if w.Code != http.StatusOK {
			t.Fatalf("save: %d %s", w.Code, w.Body)
		}
	}
	post(`{"channels":[{"id":"a","type":"webhook","url":"http://hooks.test/a","enabled":true,"alerts":true}]}`)
	if v := channelsViewOf(store, uid).Channels; len(v) != 1 || !v[0].Certs {
		t.Errorf("after an old page saved: %+v", v)
	}
	post(`{"channels":[{"id":"a","type":"webhook","url":"http://hooks.test/a","enabled":true,"alerts":true,"certs":false}]}`)
	if v := channelsViewOf(store, uid).Channels; len(v) != 1 || v[0].Certs {
		t.Errorf("switched off: %+v", v)
	}
}

// A channel that carries certificate warnings and not outages hears nothing of a service going down.
func TestAChannelOfCertificatesOnlyIsNotToldOfOutages(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	cfg.AlertsOff = true
	r.m.evalAlertCode(context.Background(), r.item, false, 500, cfg)
	r.settle()
	r.want(h, "", "the channel does not carry outages")
}
