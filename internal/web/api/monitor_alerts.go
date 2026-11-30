package api

import (
	"context"
	"log/slog"
	"time"
)

/* ---------------------------------------------------------------------------
 * One rule for every alert
 *
 * What is kept is what each channel has been told: that a service is down, or
 * a certificate warning. Something a channel should know and has not been told
 * is sent to it, and counts as told only once the channel takes it; otherwise
 * it is tried again. So a restart repeats nothing and loses nothing, a channel
 * that was failing or turned on later still hears of what is going on, and a
 * recovery goes only to a channel that was told of the outage.
 * ------------------------------------------------------------------------ */

// alertRetryAfter is how long a channel that did not take an alert waits for it
// to be sent again: soon enough to matter, far enough apart not to hammer a
// channel that is broken.
const alertRetryAfter = 5 * time.Minute

// toldDown is the "what" of an outage in monitor_told.
const toldDown = "down"

// itemAlert is what is kept in memory of one monitored bookmark. Nothing here
// has to survive a restart: the count of failures starts again, and what was
// told is in the database.
type itemAlert struct {
	user  int       // the account that owns the bookmark, so one account's cycle only prunes its own
	fails int       // checks in a row that failed
	since time.Time // when the first of them did
	// retry holds, for an alert sent to a channel and not yet taken, when it may
	// be sent again. It also keeps a send still on its way from being doubled.
	retry map[string]time.Time
}

// stateOf is the entry of a bookmark, made when there is none. Called with alertMu held.
func (m *MonitorScheduler) stateOf(it MonitoredItem) *itemAlert {
	st := m.alertState[it.ID]
	if st == nil {
		st = &itemAlert{user: it.UserID}
		m.alertState[it.ID] = st
	}
	if st.retry == nil {
		st.retry = map[string]time.Time{}
	}
	return st
}

func (m *MonitorScheduler) evalAlert(ctx context.Context, it MonitoredItem, up bool, cfg notifyConfig) {
	m.evalAlertCode(ctx, it, up, 0, cfg)
}

// evalAlertCode takes the result of a check and tells each channel what it has
// not heard: an outage once the checks in a row that failed reach the account's
// threshold, and a recovery to those told of it. code is what a failing check
// got back, which an outage alert reports.
func (m *MonitorScheduler) evalAlertCode(ctx context.Context, it MonitoredItem, up bool, code int, cfg notifyConfig) {
	targets := cfg.targets()
	m.alertMu.Lock()
	st := m.stateOf(it)
	if up {
		st.fails, st.since = 0, time.Time{}
	} else {
		if st.fails == 0 {
			st.since = time.Now()
		}
		st.fails++
	}
	fails, since := st.fails, st.since
	down := !up && fails >= cfg.FailThreshold
	// A wait belongs to the news that failed: once the service is the other way
	// round, the next news of this kind is new and goes at once.
	for _, t := range targets {
		if up {
			delete(st.retry, t.Channel+"|"+toldDown)
		} else if down {
			delete(st.retry, t.Channel+"|up")
		}
	}
	m.alertMu.Unlock()

	if len(targets) == 0 || (!up && !down) {
		return
	}
	told, err := m.store.Told(it.ID, toldDown)
	if err != nil {
		slog.Error("monitor: reading what was told", "item", it.ID, "error", err)
		return
	}
	name := it.Name
	if name == "" {
		name = it.URL
	}
	for _, t := range targets {
		outageBegan, knows := told[t.Channel]
		switch {
		case down && !knows:
			m.deliver(ctx, it, t, t.Channel+"|"+toldDown, cfg.outageNotice(name, fails, code), func() error {
				return m.store.MarkTold(it.ID, t.Channel, toldDown, since)
			})
		case up && knows:
			m.deliver(ctx, it, t, t.Channel+"|up", cfg.recoveryNotice(name, time.Since(outageBegan)), func() error {
				return m.store.ForgetTold(it.ID, t.Channel, toldDown)
			})
		}
	}
}

// deliver sends one notice about a bookmark to one channel, unless it was sent
// less than alertRetryAfter ago and has not been taken. taken records that it
// was, and runs only then. A slow or failing channel holds back no other, and
// what came of each is noted against it for the list of channels.
func (m *MonitorScheduler) deliver(ctx context.Context, it MonitoredItem, t notifyConfig, wait string, notice Notice, taken func() error) {
	now := time.Now()
	m.alertMu.Lock()
	st := m.stateOf(it)
	if now.Before(st.retry[wait]) {
		m.alertMu.Unlock()
		return
	}
	st.retry[wait] = now.Add(alertRetryAfter)
	m.alertMu.Unlock()

	m.sends.Add(1)
	go func() {
		defer m.sends.Done()
		err := sendNotice(ctx, t, notice)
		recordChannelResult(NewUserSettings(m.store.DB), it.UserID, t.Channel, err)
		if err != nil {
			slog.Error("monitor: alert failed, it will be sent again", "item", it.ID, "channel", t.Channel, "error", err)
			return
		}
		if err := taken(); err != nil {
			slog.Error("monitor: noting an alert as told", "item", it.ID, "channel", t.Channel, "error", err)
			return
		}
		m.alertMu.Lock()
		delete(st.retry, wait)
		m.alertMu.Unlock()
	}()
}

// Told is which channels have been told what about a bookmark, and for an
// outage when it began (nothing to read in it for a certificate warning).
func (s *MonitorStore) Told(itemID int, what string) (map[string]time.Time, error) {
	rows, err := s.DB.Query(`SELECT channel, since FROM monitor_told WHERE item_id = ? AND what = ?`, itemID, what)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]time.Time{}
	for rows.Next() {
		var channel string
		var since int64
		if err := rows.Scan(&channel, &since); err != nil {
			return nil, err
		}
		out[channel] = time.Unix(since, 0)
	}
	return out, rows.Err()
}

// MarkTold records that a channel took the news.
func (s *MonitorStore) MarkTold(itemID int, channel, what string, since time.Time) error {
	_, err := s.DB.Exec(`INSERT INTO monitor_told (item_id, channel, what, since) VALUES (?, ?, ?, ?)
		ON CONFLICT DO NOTHING`, itemID, channel, what, unixOrZero(since))
	return err
}

// ForgetTold drops what a channel was told, once it has been told it is over.
func (s *MonitorStore) ForgetTold(itemID int, channel, what string) error {
	_, err := s.DB.Exec(`DELETE FROM monitor_told WHERE item_id = ? AND channel = ? AND what = ?`, itemID, channel, what)
	return err
}
