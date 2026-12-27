package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestFailuresAreCountedInARow(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	sched := NewMonitorScheduler(db)
	cfg := notifyConfig{Enabled: false, FailThreshold: 2}
	it := MonitoredItem{ID: 1, Name: "x", URL: "http://x"}
	for i, step := range []struct {
		up    bool
		fails int
	}{{true, 0}, {false, 1}, {false, 2}, {false, 3}, {true, 0}, {false, 1}} {
		sched.evalAlert(context.Background(), it, step.up, cfg)
		if got := sched.alertState[1].fails; got != step.fails {
			t.Fatalf("step %d: %d failures in a row, want %d", i, got, step.fails)
		}
	}
}

func TestMonitorHandlerGetDefaults(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	h := NewMonitorHandler(db)

	rec := httptest.NewRecorder()
	h.GetSettings(rec, httptest.NewRequest("GET", "/api/monitor/settings", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", rec.Code)
	}
	var s monitorSettings
	if err := json.Unmarshal(rec.Body.Bytes(), &s); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if s.Mode != "tab" || s.IntervalSec != monitorDefaultIntervalSec {
		t.Errorf("unexpected defaults: %+v", s)
	}
}

func TestMonitorHandlerRejectsBadMode(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	h := NewMonitorHandler(db)

	req := httptest.NewRequest("POST", "/api/monitor/settings",
		strings.NewReader(`{"mode":"nonsense","interval_sec":60}`))
	rec := httptest.NewRecorder()
	h.UpdateSettings(rec, req)

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", rec.Code)
	}
}

func TestSchedulerRunCycleRecords(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	sched := NewMonitorScheduler(db)

	// A monitored bookmark pointing at the live test server.
	res, _ := db.Exec(`INSERT INTO users (username, password) VALUES ('u', 'p')`)
	uid, _ := res.LastInsertId()
	grant(t, db, int(uid), access.Homelab())
	if _, err := db.Exec(
		`INSERT INTO items (user_id, type, x, y, w, h, content)
		 VALUES (?, 'bookmark', 0, 0, 1, 1, ?)`, uid,
		`{"statusCheck":true,"url":"`+srv.URL+`"}`); err != nil {
		t.Fatalf("seed item: %v", err)
	}
	var itemID int
	db.QueryRow(`SELECT id FROM items LIMIT 1`).Scan(&itemID)

	sched.RunCycle()

	checks, err := sched.store.Recent(itemID, 10)
	if err != nil {
		t.Fatalf("recent: %v", err)
	}
	if len(checks) != 1 {
		t.Fatalf("expected 1 recorded check, got %d", len(checks))
	}
	if !checks[0].Up || checks[0].StatusCode != 200 {
		t.Errorf("expected up/200, got up=%v code=%d", checks[0].Up, checks[0].StatusCode)
	}
	if checks[0].LatencyMs == nil {
		t.Errorf("up check should carry latency")
	}
}

func TestSchedulerSettingsDefaults(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	sched := NewMonitorScheduler(db)

	// Unset → safe defaults: mode "tab" (idle), interval the 5-min default.
	if got := modeOrFail(t, sched, 1); got != "tab" {
		t.Errorf("default mode should be tab, got %q", got)
	}
	if got := sched.intervalSec(1); got != monitorDefaultIntervalSec {
		t.Errorf("default interval should be %d, got %d", monitorDefaultIntervalSec, got)
	}

	// A too-small interval clamps to the floor; a valid one passes through.
	db.Exec(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('monitoring_interval_sec', '5')`)
	if got := sched.intervalSec(1); got != monitorMinIntervalSec {
		t.Errorf("interval 5 should clamp to %d, got %d", monitorMinIntervalSec, got)
	}
	db.Exec(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('monitoring_interval_sec', '120')`)
	if got := sched.intervalSec(1); got != 120 {
		t.Errorf("interval 120 should pass through, got %d", got)
	}

	db.Exec(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('monitoring_mode', 'background')`)
	if got := modeOrFail(t, sched, 1); got != "background" {
		t.Errorf("mode should read back as background, got %q", got)
	}
}

// TestForgetStaleAlerts checks that alert state for monitors that no longer
// exist is dropped, while live monitors keep theirs.
func TestForgetStaleAlerts(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	sched := NewMonitorScheduler(db)
	cfg := notifyConfig{Enabled: false, FailThreshold: 1}

	sched.evalAlert(context.Background(), MonitoredItem{ID: 1, URL: "http://a"}, false, cfg)
	sched.evalAlert(context.Background(), MonitoredItem{ID: 2, URL: "http://b"}, false, cfg)
	if len(sched.alertState) != 2 {
		t.Fatalf("expected 2 seeded entries, got %d", len(sched.alertState))
	}

	// Item 2 is gone from the monitored set (bookmark deleted).
	sched.forgetStaleAlerts(0, []MonitoredItem{{ID: 1, URL: "http://a"}})

	if _, ok := sched.alertState[1]; !ok {
		t.Error("live monitor 1 should keep its alert state")
	}
	if _, ok := sched.alertState[2]; ok {
		t.Error("deleted monitor 2 should have been forgotten")
	}
}

// TestForgetStaleAlertsClearsAllWhenNoneMonitored covers turning monitoring off
// for every bookmark: nothing should be retained.
func TestForgetStaleAlertsClearsAllWhenNoneMonitored(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	sched := NewMonitorScheduler(db)
	cfg := notifyConfig{Enabled: false, FailThreshold: 1}

	sched.evalAlert(context.Background(), MonitoredItem{ID: 7, URL: "http://x"}, false, cfg)
	sched.forgetStaleAlerts(0, nil)

	if len(sched.alertState) != 0 {
		t.Fatalf("expected empty alert state, got %d entries", len(sched.alertState))
	}
}

// An account's mode, interval and failure threshold are its own; one that never
// saved them starts from what the server was set to.
func TestMonitoringSettingsAreEachAccountsOwn(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin'), (2, 'b', 'p', 'user')`)
	sched := NewMonitorScheduler(db)

	db.Exec(`INSERT INTO system_settings (key, value) VALUES ('monitoring_mode', 'background'), ('monitoring_interval_sec', '120')`)
	if modeOrFail(t, sched, 1) != "background" || sched.intervalSec(2) != 120 {
		t.Fatal("an account that chose nothing did not start from the server's setting")
	}

	db.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (1, 'monitoring_mode', 'off'), (1, 'monitoring_interval_sec', '45')`)
	if modeOrFail(t, sched, 1) != "off" || sched.intervalSec(1) != 45 {
		t.Errorf("an account's own choice was not used: %s %d", modeOrFail(t, sched, 1), sched.intervalSec(1))
	}
	if modeOrFail(t, sched, 2) != "background" || sched.intervalSec(2) != 120 {
		t.Errorf("one account's choice reached another: %s %d", modeOrFail(t, sched, 2), sched.intervalSec(2))
	}
	// The alert channel has no starting point to inherit.
	db.Exec(`INSERT INTO system_settings (key, value) VALUES ('monitoring_notify_url', 'http://leftover')`)
	if got := sched.notifyCfg(2).URL; got != "" {
		t.Errorf("an account inherited a channel nobody gave it: %q", got)
	}
}

// Each account's alerts go to its own channel, and only for its own bookmarks.
func TestAlertsGoToTheChannelOfTheAccountThatOwnsTheBookmark(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin'), (2, 'b', 'p', 'user')`)
	grant(t, db, 2, access.Homelab())

	var mu sync.Mutex
	got := map[string][]string{}
	channel := func(who string) *httptest.Server {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			mu.Lock()
			got[who] = append(got[who], r.Header.Get("Title"))
			mu.Unlock()
		}))
		t.Cleanup(srv.Close)
		return srv
	}
	chA, chB := channel("a"), channel("b")

	// One service for both, failing until it is brought back: the bookmarks keep
	// their address, as they do when a real service recovers.
	var alive atomic.Bool
	svc := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !alive.Load() {
			w.WriteHeader(http.StatusBadGateway) // a proxy with nothing behind it
		}
	}))
	defer svc.Close()
	for uid, label := range map[int]string{1: "svc-of-a", 2: "svc-of-b"} {
		db.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, ?)`,
			uid, `{"statusCheck":true,"url":"`+svc.URL+`","label":"`+label+`"}`)
	}
	for uid, ch := range map[int]string{1: chA.URL, 2: chB.URL} {
		db.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, 'monitoring_alerts_enabled', '1'), (?, 'monitoring_notify_type', 'ntfy'), (?, 'monitoring_notify_url', ?), (?, 'monitoring_fail_threshold', '1')`,
			uid, uid, uid, ch, uid)
	}

	sched := NewMonitorScheduler(db)
	// Both are down at once: each owner hears of the outage, and then, once both
	// services are back, of the recovery.
	sched.RunCycle()
	sched.sends.Wait()
	alive.Store(true)
	sched.RunCycle()

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(got["a"]) + len(got["b"])
		mu.Unlock()
		if n >= 4 {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	for _, who := range []string{"a", "b"} {
		want := []string{"svc-of-" + who + " is down", "svc-of-" + who + " is back up"}
		if !slices.Equal(got[who], want) {
			t.Errorf("account %s's channel got %v, want %v and nothing of the other's", who, got[who], want)
		}
	}
}

// Which accounts are watched is decided by their mode, which is a handful of
// settings. The loop used to find the accounts by reading and parsing every
// bookmark of everyone, every fifteen seconds, even when nobody had background
// monitoring on.
func TestATickReadsNoBookmarksWhenNobodyMonitorsInTheBackground(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin'), (2, 'b', 'p', 'user'), (3, 'c', 'p', 'user')`)
	db.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (1, 'monitoring_mode', 'tab'), (2, 'monitoring_mode', 'off')`)

	sched := NewMonitorScheduler(db)
	var read []int
	sched.itemsFor = func(uid int) ([]MonitoredItem, error) { read = append(read, uid); return nil, nil }

	last := map[int]time.Time{}
	now := time.Now()
	for i := 0; i < 5; i++ {
		sched.tick(now.Add(time.Duration(i)*time.Hour), last)
	}
	sched.cycles.Wait()
	if len(read) != 0 {
		t.Fatalf("bookmarks were read for accounts %v although nobody monitors in the background", read)
	}
}

// An account in background mode is probed once its interval has passed, and only
// that account's bookmarks are read.
func TestATickProbesOnlyTheAccountsInBackgroundModeWhenTheirIntervalPasses(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin'), (2, 'b', 'p', 'user')`)
	db.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES
		(1, 'monitoring_mode', 'background'), (1, 'monitoring_interval_sec', '60'), (2, 'monitoring_mode', 'tab')`)

	sched := NewMonitorScheduler(db)
	var read []int
	sched.itemsFor = func(uid int) ([]MonitoredItem, error) { read = append(read, uid); return nil, nil }

	last := map[int]time.Time{}
	t0 := time.Now()
	sched.tick(t0, last)                     // first sight: only starts the clock
	sched.tick(t0.Add(30*time.Second), last) // interval not over
	if len(read) != 0 {
		t.Fatalf("probed before the interval passed: %v", read)
	}
	sched.tick(t0.Add(61*time.Second), last)
	sched.cycles.Wait()
	if len(read) != 1 || read[0] != 1 {
		t.Fatalf("read bookmarks of %v, want only account 1", read)
	}
}

// Alert state is dropped for bookmarks that no longer exist. That used to happen
// only in a function the tests ran and the product did not, so a deleted
// bookmark's state stayed for as long as the process lived.
func TestACycleForgetsTheAlertStateOfDeletedBookmarks(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin'), (2, 'b', 'p', 'user')`)

	sched := NewMonitorScheduler(db)
	cfg := notifyConfig{FailThreshold: 1}
	// Two bookmarks of account 1 (one is about to be deleted) and one of account 2.
	sched.evalAlert(context.Background(), MonitoredItem{ID: 10, UserID: 1, URL: "http://x"}, false, cfg)
	sched.evalAlert(context.Background(), MonitoredItem{ID: 11, UserID: 1, URL: "http://y"}, false, cfg)
	sched.evalAlert(context.Background(), MonitoredItem{ID: 20, UserID: 2, URL: "http://z"}, false, cfg)

	sched.itemsFor = func(uid int) ([]MonitoredItem, error) {
		if uid == 1 {
			return []MonitoredItem{{ID: 10, UserID: 1, URL: "http://x"}}, nil // 11 is gone
		}
		return nil, nil
	}
	sched.runCycleFor(1)

	if _, ok := sched.alertState[11]; ok {
		t.Error("the deleted bookmark kept its alert state")
	}
	if _, ok := sched.alertState[10]; !ok {
		t.Error("a live bookmark lost its alert state")
	}
	if _, ok := sched.alertState[20]; !ok {
		t.Error("cycling account 1 dropped the state of account 2's bookmark")
	}
}

// grant gives an account these permissions, as the administrator would.
func grant(t *testing.T, db *sql.DB, userID int, g access.Grants) {
	t.Helper()
	if err := storeAccess(context.Background(), db, userID, g, ""); err != nil {
		t.Fatal(err)
	}
}

// The background monitor runs with the permissions of the account that owns each
// bookmark, though no request of theirs is behind it.
func TestTheMonitorRunsWithItsOwnersPermissions(t *testing.T) {
	var hits atomic.Int32
	local := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer local.Close()

	internetOnly := access.Homelab()
	internetOnly.NetworkLocal = false
	cases := []struct {
		name  string
		g     access.Grants
		reach bool
	}{
		{"may monitor and reach the local network", access.Homelab(), true},
		{"may not monitor", access.Standard(), false},
		{"may monitor, internet only", internetOnly, false},
	}
	for _, c := range cases {
		db, _ := setupTestDB(t)
		db.SetMaxOpenConns(1)
		sched := NewMonitorScheduler(db)
		res, _ := db.Exec(`INSERT INTO users (username, password) VALUES ('m', 'p')`)
		uid, _ := res.LastInsertId()
		grant(t, db, int(uid), c.g)
		if _, err := db.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, ?)`,
			uid, `{"statusCheck":true,"url":"`+local.URL+`"}`); err != nil {
			t.Fatal(err)
		}
		before := hits.Load()
		sched.RunCycle()
		if reached := hits.Load() > before; reached != c.reach {
			t.Errorf("%s: the local server was reached = %v, want %v", c.name, reached, c.reach)
		}
	}
}

// modeOrFail is the account's mode, failing the test when it cannot be read.
func modeOrFail(t *testing.T, m *MonitorScheduler, uid int) string {
	t.Helper()
	mode, err := m.modeOf(uid)
	if err != nil {
		t.Fatalf("reading the mode of %d: %v", uid, err)
	}
	return mode
}

// An account whose cycle is stuck (services that do not answer) holds back no
// other account, and is not started a second time while it is still going.
func TestASlowAccountHoldsBackNoOther(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1) // every connection to :memory: is a database of its own
	db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin'), (2, 'b', 'p', 'user')`)
	grant(t, db, 2, access.Homelab())
	db.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES
		(1, 'monitoring_mode', 'background'), (1, 'monitoring_interval_sec', '60'),
		(2, 'monitoring_mode', 'background'), (2, 'monitoring_interval_sec', '60')`)
	sched := NewMonitorScheduler(db)
	stuck := make(chan struct{})
	var mu sync.Mutex
	reads := map[int]int{}
	sched.itemsFor = func(uid int) ([]MonitoredItem, error) {
		mu.Lock()
		reads[uid]++
		mu.Unlock()
		if uid == 1 {
			<-stuck
		}
		return nil, nil
	}
	last := map[int]time.Time{}
	t0 := time.Now()
	sched.tick(t0, last)
	// On its own: if cycles ran one after another, the tick would never come
	// back, and the test must fail rather than hang.
	ticked := make(chan struct{})
	go func() {
		defer close(ticked)
		sched.tick(t0.Add(61*time.Second), last)
	}()
	deadline := time.Now().Add(2 * time.Second)
	for {
		mu.Lock()
		b := reads[2]
		mu.Unlock()
		if b == 1 {
			break
		}
		if time.Now().After(deadline) {
			close(stuck)
			<-ticked
			t.Fatal("account 2 waited for account 1's stuck cycle")
		}
		time.Sleep(10 * time.Millisecond)
	}
	<-ticked
	sched.tick(t0.Add(122*time.Second), last) // account 1 is still going
	close(stuck)
	sched.cycles.Wait()
	mu.Lock()
	defer mu.Unlock()
	if reads[1] != 1 {
		t.Errorf("a cycle still going was started again: account 1 read %d times", reads[1])
	}
}

// Stopping waits for alerts already on their way, so one a channel took is
// noted as told before the database closes.
func TestStoppingWaitsForTheAlertsOnTheirWay(t *testing.T) {
	db, _ := setupTestDB(t)
	sched := NewMonitorScheduler(db)
	var done atomic.Bool
	sched.sends.Add(1)
	go func() {
		time.Sleep(100 * time.Millisecond)
		done.Store(true)
		sched.sends.Done()
	}()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	sched.Run(ctx)
	if !done.Load() {
		t.Error("Run returned while an alert was still on its way")
	}
}

// Stopping the server in the middle of a round wrote down every service still
// being checked as down, and told of it.
func TestStoppingInTheMiddleOfARoundRecordsNoOutage(t *testing.T) {
	db, _ := setupTestDB(t)
	m := NewMonitorScheduler(db)
	owner := ownerOf(t, m.store, seedItem(t, m.store))
	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		select {
		case <-r.Context().Done():
		case <-time.After(5 * time.Second):
		}
	}))
	defer srv.Close()
	var items []MonitoredItem
	for i := range 12 {
		id := monitored(t, m.store, owner, fmt.Sprintf("s%d", i))
		items = append(items, MonitoredItem{ID: id, UserID: owner, URL: srv.URL})
	}
	ctx, stop := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { m.probe(ctx, items, true); close(done) }()
	for end := time.Now().Add(4 * time.Second); asked.Load() < monitorMaxConcurrency; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("the round did not begin")
		}
	}
	stop()
	select {
	case <-done:
	case <-time.After(4 * time.Second):
		t.Fatal("the round went on after the server stopped")
	}
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM monitor_checks`).Scan(&n); err != nil || n != 0 {
		t.Errorf("%d checks written down (%v), want none", n, err)
	}
}

// The interval an account may ask for has a maximum.
func TestTheIntervalHasAMaximum(t *testing.T) {
	db, _ := setupTestDB(t)
	m := NewMonitorScheduler(db)
	owner := ownerOf(t, m.store, seedItem(t, m.store))
	if err := NewUserSettings(db).Set(owner, keyMonInterval, "99999999"); err != nil {
		t.Fatal(err)
	}
	if got := m.intervalSec(owner); got != monitorMaxIntervalSec {
		t.Errorf("interval = %d, want %d", got, monitorMaxIntervalSec)
	}
}
