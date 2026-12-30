package api

import (
	"context"
	"database/sql"
	"errors"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"log/slog"
	"strconv"
	"sync"
	"time"
)

const (
	monitorRetentionDays      = 30           // history window; older rows pruned daily
	monitorMinIntervalSec     = 30           // floor to keep probing cheap
	monitorMaxIntervalSec     = 24 * 60 * 60 // a day: further apart it says nothing, and a huge one overflowed
	monitorDefaultIntervalSec = 300          // 5 min, matches the tab-mode frontend cadence
	monitorMaxConcurrency     = 8            // parallel probes per cycle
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
	// quiet holds the accounts whose outages were dropped because they are not
	// watched, so that is done once and not every tick. Under alertMu.
	quiet map[int]bool
	// running holds the accounts whose cycle is still going, so a slow one is
	// not started twice. Under alertMu.
	running map[int]bool
	// cycles counts the accounts' cycles under way, and sends the alerts on their
	// way: shutting down waits for both, and so can a test.
	cycles sync.WaitGroup
	sends  sync.WaitGroup
	// base is what the cycles run under: cancelled when the scheduler stops.
	base context.Context

	// itemsFor lists one account's bookmarks that have a status check. It is a
	// field so a test can see which accounts are read.
	itemsFor func(userID int) ([]MonitoredItem, error)

	// push tells an account's browsers, for the ones whose alerts go there.
	push *PushSender

	// texts are the translations alerts are written from. Without them everything is in English.
	texts *alerttext.Catalog
}

// WithCatalog gives the scheduler the translations alerts are written from.
func (m *MonitorScheduler) WithCatalog(c *alerttext.Catalog) *MonitorScheduler {
	m.texts = c
	return m
}

// NewMonitorScheduler builds a scheduler over the given database handle.
func NewMonitorScheduler(db *sql.DB) *MonitorScheduler {
	store := NewMonitorStore(db)
	return &MonitorScheduler{store: store, alertState: map[int]*itemAlert{}, quiet: map[int]bool{}, itemsFor: store.MonitoredItemsForUser, push: NewPushSender(db)}
}

// Run launches the probe loop and the daily prune. It is meant to be started in
// its own goroutine at startup and runs until ctx is cancelled.
//
// When it stops it waits for the cycles under way and for the alerts already
// sent: an alert a channel took and that was not yet noted as told would
// otherwise be sent again after the restart.
func (m *MonitorScheduler) Run(ctx context.Context) {
	m.base = ctx
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		m.pruneLoop(ctx)
	}()

	m.probeLoop(ctx)
	wg.Wait()
	m.cycles.Wait()
	m.sends.Wait()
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
		mode, err := m.modeOf(uid)
		if err != nil {
			// Not knowing is not "off": nothing is dropped and nothing is probed.
			slog.Error("monitor: reading the monitoring mode failed", "user", uid, "error", err)
			continue
		}
		if mode != "background" {
			delete(last, uid)
			m.quieten(uid)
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
		m.startCycle(uid)
	}
}

// startCycle runs one account's cycle on its own, so an account with many
// services that do not answer holds back no other account's checks and alerts.
// An account whose last cycle is still going is left for its next turn.
func (m *MonitorScheduler) startCycle(userID int) {
	m.alertMu.Lock()
	if m.running == nil {
		m.running = map[int]bool{}
	}
	if m.running[userID] {
		m.alertMu.Unlock()
		return
	}
	m.running[userID] = true
	m.alertMu.Unlock()
	m.cycles.Add(1)
	go func() {
		defer m.cycles.Done()
		defer func() {
			m.alertMu.Lock()
			delete(m.running, userID)
			m.alertMu.Unlock()
		}()
		m.runCycleFor(userID)
	}()
}

// runCtx is what a cycle runs under: the scheduler's, or, outside Run (a
// test), one that never ends.
func (m *MonitorScheduler) runCtx() context.Context {
	if m.base != nil {
		return m.base
	}
	return context.Background()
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
		if err := rows.Scan(&id); err != nil {
			slog.Error("monitor: listing accounts failed", "error", err)
			continue
		}
		out = append(out, id)
	}
	// The accounts read before a break are still checked.
	if err := rows.Err(); err != nil {
		slog.Error("monitor: listing accounts failed", "error", err)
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
		if n, err := m.store.Prune(ctx, monitorRetentionDays); err != nil {
			slog.Error("monitor: prune failed", "error", err)
		} else if n > 0 {
			slog.Info("monitor: pruned old history", "rows", n)
		}
		if !sleep(ctx, 24*time.Hour) {
			return
		}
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
	acct, err := LoadAccount(m.runCtx(), m.store.DB, userID)
	if err != nil {
		slog.Error("monitor: reading permissions failed", "user", userID, "error", err)
		return
	}
	if !acct.Allows(access.WatchMonitor) {
		m.quieten(userID)
		return
	}
	items, err := m.itemsFor(userID)
	if err != nil {
		slog.Error("monitor: listing items failed", "user", userID, "error", err)
		return
	}
	m.awaken(userID)
	m.forgetStaleAlerts(userID, items)
	watched := make([]int, len(items))
	for i, it := range items {
		watched[i] = it.ID
	}
	if err := m.store.ForgetUnwatched(userID, watched); err != nil {
		slog.Error("monitor: dropping what was told of bookmarks no longer watched", "user", userID, "error", err)
	}
	m.probe(acct.Context(m.runCtx()), items, acct.Allows(access.WatchAlerts))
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
		select {
		case sem <- struct{}{}:
		case <-ctx.Done():
			wg.Wait()
			return
		}
		wg.Add(1)
		go func(it MonitoredItem) {
			defer wg.Done()
			defer func() { <-sem }()
			var cert seenCert
			up, latency, code, failure := probeCheck(ctx, it.URL, it.Check, &cert)
			// A check cut short because the server is stopping says nothing of
			// the service: it is not an outage to write down or to tell of.
			if ctx.Err() != nil {
				return
			}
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
		CertWarnDays:  certWarnDaysOf(m.setting(userID, keyMonCertDays)),
		UserID:        userID,
		Push:          m.push,
		Lang:          userLanguage(m.store.DB, userID),
		Texts:         alertTemplates(m.store.DB, userID),
		Catalog:       m.texts,
	}
	var cfg notifyConfig
	var rest []notifyConfig
	first := true
	list, err := readChannels(NewUserSettings(m.store.DB), userID)
	if err != nil {
		slog.Error("monitor: the list of channels could not be read", "user", userID, "error", err)
		common.ChannelsUnread = true
	}
	certOn := m.setting(userID, keyMonCertOn) == "1"
	for _, ch := range list {
		alerts, certs := ch.takesAlerts(), ch.takesCerts(certOn)
		if !alerts && !certs {
			continue
		}
		c := common
		c.AlertsOff, c.CertWarnOff = !alerts, !certs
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
// An item that comes back starts its count again; what was told of it is in
// the database.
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

// modeOf returns an account's monitoring mode, defaulting to "tab" (today's
// frontend-orchestrated behavior) when it has none, and an error when it could
// not be read: a mode not known must not be taken for one that is off.
func (m *MonitorScheduler) modeOf(userID int) (string, error) {
	v, found, err := NewUserSettings(m.store.DB).Lookup(userID, keyMonMode)
	if err != nil {
		return "", err
	}
	if !found {
		var global sql.NullString
		err := m.store.DB.QueryRow(`SELECT value FROM system_settings WHERE key = ?`, keyMonMode).Scan(&global)
		switch {
		case err == nil:
			v = global.String
		case !errors.Is(err, sql.ErrNoRows):
			return "", err
		}
	}
	if v == "" {
		return "tab", nil
	}
	return v, nil
}

// quieten drops, once, the outages told about an account that is no longer
// watched: it will not hear of their recoveries, and when it is watched again it
// is told of what is down then. A failure leaves it to be tried on the next tick.
func (m *MonitorScheduler) quieten(userID int) {
	m.alertMu.Lock()
	if m.quiet == nil {
		m.quiet = map[int]bool{}
	}
	done := m.quiet[userID]
	m.quiet[userID] = true
	m.alertMu.Unlock()
	if done {
		return
	}
	if err := m.store.ForgetOutages(userID); err != nil {
		slog.Error("monitor: dropping what was told of an account no longer watched", "user", userID, "error", err)
		m.alertMu.Lock()
		delete(m.quiet, userID)
		m.alertMu.Unlock()
	}
}

// awaken marks an account as watched again, so leaving it later quietens it.
func (m *MonitorScheduler) awaken(userID int) {
	m.alertMu.Lock()
	delete(m.quiet, userID)
	m.alertMu.Unlock()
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
	return min(n, monitorMaxIntervalSec)
}

func (m *MonitorScheduler) setting(userID int, key string) string {
	return monitorSetting(m.store.DB, userID, key)
}
