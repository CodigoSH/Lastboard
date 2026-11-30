package api

// What a monitoring product promises, as scenarios: whatever happens to the
// server or to a channel, an outage that reaches the threshold is told to every
// channel that is on, once, and a recovery follows only what was told.

import (
	"context"
	"database/sql"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
)

// alertHook is a webhook that can be broken and mended, and remembers what it took.
type alertHook struct {
	mu     sync.Mutex
	broken bool
	tries  int
	taken  []string // the "status" of each alert it accepted, in order
	srv    *httptest.Server
}

func newAlertHook(t *testing.T) *alertHook {
	h := &alertHook{}
	h.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		h.mu.Lock()
		defer h.mu.Unlock()
		h.tries++
		if h.broken {
			w.WriteHeader(http.StatusBadGateway)
			return
		}
		_, after, _ := strings.Cut(string(raw), `"status":"`)
		status, _, _ := strings.Cut(after, `"`)
		h.taken = append(h.taken, status)
	}))
	t.Cleanup(h.srv.Close)
	return h
}

func (h *alertHook) set(broken bool) { h.mu.Lock(); h.broken = broken; h.mu.Unlock() }
func (h *alertHook) got() string     { h.mu.Lock(); defer h.mu.Unlock(); return strings.Join(h.taken, " ") }

type alertRig struct {
	t     *testing.T
	db    *sql.DB
	store *MonitorStore
	m     *MonitorScheduler
	item  MonitoredItem
}

func newAlertRig(t *testing.T) *alertRig {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	r := &alertRig{t: t, db: db, store: store,
		item: MonitoredItem{ID: id, UserID: ownerOf(t, store, id), Name: "Shop", URL: "https://a.example"}}
	r.restart()
	return r
}

// restart is the server stopping and starting: only the database survives.
func (r *alertRig) restart() {
	r.m = &MonitorScheduler{store: r.store, alertState: map[int]*itemAlert{}}
}

func channels(threshold int, hooks ...*alertHook) notifyConfig {
	common := notifyConfig{FailThreshold: threshold, Catalog: alerttext.New(nil), Lang: "en"}
	cfg := common
	for i, h := range hooks {
		c := common
		c.Enabled, c.Type, c.URL, c.Channel = true, "webhook", h.srv.URL, "ch"+string(rune('a'+i))
		if i == 0 {
			cfg = c
		} else {
			cfg.Others = append(cfg.Others, c)
		}
	}
	return cfg
}

func (r *alertRig) check(up bool, cfg notifyConfig) {
	r.m.evalAlertCode(context.Background(), r.item, up, 0, cfg)
	r.settle()
}

// settle waits for what was sent to arrive or fail.
func (r *alertRig) settle() { r.m.sends.Wait() }

// later is the time for a retry having come.
func (r *alertRig) later() {
	for _, st := range r.m.alertState {
		clear(st.retry)
	}
}

func (r *alertRig) want(h *alertHook, want, when string) {
	r.t.Helper()
	if got := h.got(); got != want {
		r.t.Errorf("%s: the channel took %q, want %q", when, got, want)
	}
}

func TestAServiceAlreadyDownWhenAddedIsTold(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(2, h)
	for range 3 {
		r.check(false, cfg)
	}
	r.want(h, "down", "a new service that never answered")
}

func TestARestartWhileCountingDoesNotSilenceTheOutage(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(3, h)
	r.check(true, cfg)
	r.check(false, cfg)
	r.check(false, cfg)
	r.restart()
	for range 4 {
		r.check(false, cfg)
	}
	r.want(h, "down", "restarted before the third failure")
}

func TestAnOutageAChannelRefusedIsTriedAgain(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(true, cfg)
	h.set(true)
	r.check(false, cfg)
	h.set(false)
	r.later()
	r.check(false, cfg)
	r.check(false, cfg)
	r.want(h, "down", "the channel failed once and came back")
}

func TestAChannelTurnedOnDuringAnOutageHearsOfIt(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	r.check(true, channels(1))
	r.check(false, channels(1))
	r.check(false, channels(1, h))
	r.check(false, channels(1, h))
	r.want(h, "down", "turned on while the service was down")
}

func TestARestartDuringAToldOutageRepeatsNothingAndStillRecovers(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(true, cfg)
	r.check(false, cfg)
	r.restart()
	r.check(false, cfg)
	r.check(false, cfg)
	r.want(h, "down", "restarted while down")
	r.restart()
	r.check(true, cfg)
	r.check(true, cfg)
	r.want(h, "down up", "back up after another restart")
}

func TestOnlyTheChannelThatFailedIsTriedAgain(t *testing.T) {
	r, good, bad := newAlertRig(t), newAlertHook(t), newAlertHook(t)
	cfg := channels(1, good, bad)
	r.check(true, cfg)
	bad.set(true)
	r.check(false, cfg)
	bad.set(false)
	r.later()
	r.check(false, cfg)
	r.want(good, "down", "the channel that took it")
	r.want(bad, "down", "the channel that failed, afterwards")
}

func TestNoRecoveryForAnOutageThatWasNeverTold(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(true, cfg)
	h.set(true)
	r.check(false, cfg)
	h.set(false)
	r.later()
	r.check(true, cfg)
	r.want(h, "", "back before its outage could be delivered")
}

func TestARecoveryAChannelRefusedIsTriedAgain(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(false, cfg)
	h.set(true)
	r.check(true, cfg)
	h.set(false)
	r.later()
	r.check(true, cfg)
	r.check(true, cfg)
	r.want(h, "down up", "the recovery failed once")
}

func TestUpsAndDownsAreEachToldOnce(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	for _, up := range []bool{true, false, false, true, true, false, true} {
		r.check(up, cfg)
	}
	r.want(h, "down up down up", "two outages in a row")
}

func TestACertificateWarningAChannelRefusedIsTriedAgain(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	expires := time.Now().Add(5 * 24 * time.Hour)
	check := func() {
		r.m.evalCert(context.Background(), r.item, seenCert{expires: expires}, cfg)
		r.settle()
	}
	h.set(true)
	check()
	h.set(false)
	r.later()
	check()
	r.restart()
	check()
	r.want(h, "certificate_expiring", "the warning failed once, then the server restarted")
}

// While the service stays down, a channel that refuses is not sent the outage at
// every check: it waits its time between tries.
func TestABrokenChannelIsNotSentTheOutageAtEveryCheck(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	h.set(true)
	for range 5 {
		r.check(false, cfg)
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.tries != 1 {
		t.Errorf("%d tries in five checks before the wait was over, want 1", h.tries)
	}
}

// A wait belongs to the news that failed: a new outage soon after one that could
// not be delivered goes at once, not when the old wait ends.
func TestANewOutageDoesNotWaitForAnOldOne(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	h.set(true)
	r.check(false, cfg)
	r.check(true, cfg)
	h.set(false)
	r.check(false, cfg)
	r.want(h, "down", "a second outage within five minutes of a refused one")
}
