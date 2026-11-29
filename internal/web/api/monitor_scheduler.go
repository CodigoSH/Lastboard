package api

import (
	"context"
	"database/sql"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"log/slog"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

const (
	monitorRetentionDays      = 30  // history window; older rows pruned daily
	monitorMinIntervalSec     = 30  // floor to keep probing cheap
	monitorDefaultIntervalSec = 300 // 5 min, matches the tab-mode frontend cadence
	monitorMaxConcurrency     = 8   // parallel probes per cycle
)

// MonitorScheduler runs the always-on backend monitoring loop. For each account
// whose mode is "background" it probes that account's bookmarks with statusCheck
// enabled, on that account's own interval, and appends the results to
// monitor_checks, plus a daily retention prune. Alerts go to the channel of the
// account that owns the bookmark. An account in "off" or "tab" is left alone, so
// the loop writes nothing for it and is safe to start unconditionally at boot.
type MonitorScheduler struct {
	store      *MonitorStore
	alertMu    sync.Mutex
	alertState map[int]*itemAlert

	// itemsFor lists one account's bookmarks that have a status check. It is a
	// field so a test can see which accounts are read.
	itemsFor func(userID int) ([]MonitoredItem, error)

	// push tells an account's browsers, for the ones whose alerts go there.
	push *PushSender

	// texts are the translations alerts are written from. Without them everything is in English.
	texts *alerttext.Catalog

	// certHold is, per certHoldKey, until when a certificate warning that
	// reached nobody waits. In memory: a warning already taken back is tried
	// again after a restart. One still being sent when the process stops stays
	// recorded as told, and is not.
	certHold sync.Map
}

// WithCatalog gives the scheduler the translations alerts are written from.
func (m *MonitorScheduler) WithCatalog(c *alerttext.Catalog) *MonitorScheduler {
	m.texts = c
	return m
}

// itemAlert tracks a monitor's alerting state between cycles: consecutive
// failures and whether we currently consider it down (already alerted).
type itemAlert struct {
	user  int // the account that owns the bookmark, so one account's cycle only prunes its own
	fails int
	down  bool
	// since is when the outage began, so the recovery can say how long it lasted. Zero when it is
	// not known: a service that was already down when the server started.
	since time.Time
}

// NewMonitorScheduler builds a scheduler over the given database handle.
func NewMonitorScheduler(db *sql.DB) *MonitorScheduler {
	store := NewMonitorStore(db)
	return &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}, itemsFor: store.MonitoredItemsForUser, push: NewPushSender(db)}
}

// Run launches the probe loop and the daily prune. It is meant to be started in
// its own goroutine at startup and runs until ctx is cancelled.
func (m *MonitorScheduler) Run(ctx context.Context) {
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		m.pruneLoop(ctx)
	}()

	m.probeLoop(ctx)
	wg.Wait()
}

// monitorTick is how often the loop looks at whose turn it is. Intervals are
// each account's own, so there is no single sleep to take; thirty seconds is
// also the shortest interval anyone can ask for.
const monitorTick = 15 * time.Second

func (m *MonitorScheduler) probeLoop(ctx context.Context) {
	// When each account was last probed. An account seen for the first time is
	// probed one interval from now, never at once: the first cycle after a boot
	// has always been one interval away.
	last := map[int]time.Time{}
	for {
		if !sleep(ctx, monitorTick) {
			return
		}
		m.tick(time.Now(), last)
	}
}

// tick looks at each account once: those in background mode whose interval has
// passed are probed, and only their bookmarks are read. Which accounts to look at
// is a handful of settings; it used to be found by reading and parsing every
// bookmark of everyone, every fifteen seconds, whether or not anyone had
// background monitoring on.
func (m *MonitorScheduler) tick(now time.Time, last map[int]time.Time) {
	for _, uid := range m.userIDs() {
		if m.mode(uid) != "background" {
			delete(last, uid)
			continue
		}
		since, seen := last[uid]
		if !seen {
			last[uid] = now
			continue
		}
		if now.Sub(since) < time.Duration(m.intervalSec(uid))*time.Second {
			continue
		}
		last[uid] = now
		m.runCycleFor(uid)
	}
}

// userIDs lists every account.
func (m *MonitorScheduler) userIDs() []int {
	rows, err := m.store.DB.Query(`SELECT id FROM users`)
	if err != nil {
		slog.Error("monitor: listing accounts failed", "error", err)
		return nil
	}
	defer rows.Close()
	var out []int
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err == nil {
			out = append(out, id)
		}
	}
	return out
}

// sleep waits for d, or returns false as soon as ctx is cancelled. A plain
// time.Sleep here would hold shutdown for up to a day.
func sleep(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-ctx.Done():
		return false
	}
}

// pruneLoop enforces the retention window. It prunes before sleeping: waiting a
// full day first meant an instance restarted more often than that (a routine
// homelab update cadence) never pruned at all, and history grew unbounded.
func (m *MonitorScheduler) pruneLoop(ctx context.Context) {
	for {
		if n, err := m.store.Prune(monitorRetentionDays); err != nil {
			slog.Error("monitor: prune failed", "error", err)
		} else if n > 0 {
			slog.Info("monitor: pruned old history", "rows", n)
		}
		if !sleep(ctx, 24*time.Hour) {
			return
		}
	}
}

// RunCycle probes every monitored bookmark of every account once (bounded
// concurrency) and records each result. Exported so it can be unit-tested
// without the timing loop; the loop itself runs one account at a time, on its
// own schedule, through runCycleFor.
func (m *MonitorScheduler) RunCycle() {
	for _, uid := range m.userIDs() {
		m.runCycleFor(uid)
	}
}

// runCycleFor probes one account's bookmarks and alerts on its channel. It also
// forgets the alert state of that account's bookmarks that no longer exist: the
// state of a deleted bookmark would otherwise stay for as long as the process
// lives.
func (m *MonitorScheduler) runCycleFor(userID int) {
	// The checks run with the owner's permissions, though no request of theirs
	// is behind them: an account that may not monitor is not monitored, and one
	// that may only reach the internet is refused the local network here too.
	acct, err := LoadAccount(context.Background(), m.store.DB, userID)
	if err != nil {
		slog.Error("monitor: reading permissions failed", "user", userID, "error", err)
		return
	}
	if !acct.Allows(access.WatchMonitor) {
		return
	}
	items, err := m.itemsFor(userID)
	if err != nil {
		slog.Error("monitor: listing items failed", "user", userID, "error", err)
		return
	}
	m.forgetStaleAlerts(userID, items)
	m.probe(acct.Context(context.Background()), items, acct.Allows(access.WatchAlerts))
}

// probe checks one account's items in ctx, which carries what that account may
// reach. alerts says whether it may send alerts at all; without it the channel it
// configured stays quiet.
func (m *MonitorScheduler) probe(ctx context.Context, items []MonitoredItem, alerts bool) {
	if len(items) == 0 {
		return
	}
	cfgs := map[int]notifyConfig{}
	sem := make(chan struct{}, monitorMaxConcurrency)
	for _, it := range items {
		if _, ok := cfgs[it.UserID]; !ok {
			cfgs[it.UserID] = m.notifyCfg(it.UserID).gate(alerts)
		}
	}
	var wg sync.WaitGroup
	for _, it := range items {
		wg.Add(1)
		sem <- struct{}{}
		go func(it MonitoredItem) {
			defer wg.Done()
			defer func() { <-sem }()
			var cert time.Time
			up, latency, code, failure := probeCheck(ctx, it.URL, it.Check, &cert)
			if err := m.store.Record(it.ID, up, latency, code, failure); err != nil {
				slog.Error("monitor: recording check failed", "item", it.ID, "error", err)
			}
			m.evalAlertCode(ctx, it, up, code, cfgs[it.UserID])
			m.evalCert(ctx, it, cert, cfgs[it.UserID])
		}(it)
	}
	wg.Wait()
}

// notifyCfg reads one account's alerting configuration: what is the same for every channel (the threshold, the
// wording, the means of telling browsers), and the channels that are on. The first is the config itself and the
// rest are its Others, so an alert reaches all of them; an account with none on gets a config that sends nothing.
func (m *MonitorScheduler) notifyCfg(userID int) notifyConfig {
	th, _ := strconv.Atoi(m.setting(userID, keyMonThreshold))
	if th < 1 {
		th = 1
	}
	common := notifyConfig{
		FailThreshold: th,
		UserID:        userID,
		Push:          m.push,
		Lang:          userLanguage(m.store.DB, userID),
		Texts:         alertTemplates(m.store.DB, userID),
		Catalog:       m.texts,
	}
	var cfg notifyConfig
	var rest []notifyConfig
	first := true
	for _, ch := range channelsOf(NewUserSettings(m.store.DB), userID) {
		if !ch.takesAlerts() {
			continue
		}
		c := common
		c.Enabled, c.Type, c.URL, c.Token, c.Channel = true, ch.Type, ch.URL, ch.Token, ch.ID
		if first {
			cfg, first = c, false
		} else {
			rest = append(rest, c)
		}
	}
	if first {
		return common
	}
	cfg.Others = rest
	return cfg
}

// forgetStaleAlerts drops the alert state of one account's monitors that no
// longer exist, so a long-running instance does not accumulate an entry per
// bookmark ever monitored. Other accounts' state is left to their own cycles.
// Items that come back are re-seeded silently by evalAlert.
func (m *MonitorScheduler) forgetStaleAlerts(userID int, items []MonitoredItem) {
	live := make(map[int]struct{}, len(items))
	for _, it := range items {
		live[it.ID] = struct{}{}
	}
	m.alertMu.Lock()
	defer m.alertMu.Unlock()
	for id, st := range m.alertState {
		if st.user != userID {
			continue // another account's bookmark: its own cycle looks after it
		}
		if _, ok := live[id]; !ok {
			delete(m.alertState, id)
		}
	}
}

// evalAlert updates a monitor's alert state and fires a notification on a
// down↔up transition. The first observation of an item seeds state silently so
// a restart never re-alerts for services that were already down.
func (m *MonitorScheduler) evalAlert(ctx context.Context, it MonitoredItem, up bool, cfg notifyConfig) {
	m.evalAlertCode(ctx, it, up, 0, cfg)
}

// evalAlertCode is evalAlert knowing what the check got back, which an outage alert reports.
func (m *MonitorScheduler) evalAlertCode(ctx context.Context, it MonitoredItem, up bool, code int, cfg notifyConfig) {
	m.alertMu.Lock()
	st := m.alertState[it.ID]
	if st == nil {
		st = &itemAlert{user: it.UserID, down: !up}
		if !up {
			st.fails = cfg.FailThreshold
		}
		m.alertState[it.ID] = st
		m.alertMu.Unlock()
		return
	}

	var recovered bool
	var fire bool
	var fails int
	var downFor time.Duration
	if up {
		st.fails = 0
		if st.down {
			st.down = false
			fire, recovered = true, true
			if !st.since.IsZero() {
				downFor = time.Since(st.since)
			}
			st.since = time.Time{}
		}
	} else {
		st.fails++
		if !st.down && st.fails >= cfg.FailThreshold {
			st.down = true
			st.since = time.Now()
			fire = true
		}
	}
	fails = st.fails
	m.alertMu.Unlock()

	targets := cfg.targets()
	if !fire || len(targets) == 0 {
		return
	}
	name := it.Name
	if name == "" {
		name = it.URL
	}
	notice := cfg.outageNotice(name, fails, code)
	if recovered {
		notice = cfg.recoveryNotice(name, downFor)
	}
	m.send(ctx, it, targets, notice)
}

// send takes a notice about one monitored service to the channels given.
func (m *MonitorScheduler) send(ctx context.Context, it MonitoredItem, targets []notifyConfig, notice Notice) <-chan bool {
	// Every channel that is on is told, each on its own: a slow or failing one does not hold back the rest, and
	// what came of each is noted against it, so the list can say whether the last alert arrived.
	var wg sync.WaitGroup
	var arrived atomic.Bool
	for _, t := range targets {
		wg.Add(1)
		go func() {
			defer wg.Done()
			err := sendNotice(ctx, t, notice)
			if err != nil {
				slog.Error("monitor: alert failed", "item", it.ID, "channel", t.Channel, "error", err)
			} else {
				arrived.Store(true)
			}
			recordChannelResult(NewUserSettings(m.store.DB), it.UserID, t.Channel, err)
		}()
	}
	// Answers once they have all finished: whether any of them took it. Nobody
	// has to read it.
	delivered := make(chan bool, 1)
	go func() {
		wg.Wait()
		delivered <- arrived.Load()
	}()
	return delivered
}

// mode returns an account's monitoring mode, defaulting to "tab" (today's
// frontend-orchestrated behavior) when it has none.
func (m *MonitorScheduler) mode(userID int) string {
	if s := m.setting(userID, keyMonMode); s != "" {
		return s
	}
	return "tab"
}

// intervalSec returns an account's probe interval in seconds, clamped to a sane
// floor and defaulting when unset or invalid.
func (m *MonitorScheduler) intervalSec(userID int) int {
	n, _ := strconv.Atoi(m.setting(userID, keyMonInterval))
	if n <= 0 {
		return monitorDefaultIntervalSec
	}
	if n < monitorMinIntervalSec {
		return monitorMinIntervalSec
	}
	return n
}

func (m *MonitorScheduler) setting(userID int, key string) string {
	return monitorSetting(m.store.DB, userID, key)
}
