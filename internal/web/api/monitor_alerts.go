package api

import (
	"context"
	"encoding/json"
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
	// back is when the service was first seen up again. A recovery reports the
	// outage up to here, not up to when it is sent: a retry of it, minutes later,
	// does not make the outage longer. After a restart it is the first check.
	back time.Time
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

// evalAlertCode takes the result of a check and tells each channel what it has
// not heard: an outage once the checks in a row that failed reach the account's
// threshold, and a recovery to those told of it. code is what a failing check
// got back, which an outage alert reports.
//
// What a channel was told counts only while it is still about the same thing:
// the bookmark at the same address, the channel at the same destination. Told
// about another address, or to another destination, it is dropped without a
// recovery, and the channel hears of what is going on now. Once the service is
// up, what was told to a channel that no longer gets alerts is dropped too: it
// will not hear of the recovery, so it must not be left waiting for it, or the
// next outage would find it "told" and be kept from it. That holds only when
// the account's list of channels was read: one that could not be says nothing
// about which are on, so what was told is kept for the next cycle.
func (m *MonitorScheduler) evalAlertCode(ctx context.Context, it MonitoredItem, up bool, code int, cfg notifyConfig) {
	targets := cfg.alertTargets()
	now := time.Now()
	m.alertMu.Lock()
	st := m.stateOf(it)
	if up {
		if st.fails > 0 || st.back.IsZero() {
			st.back = now
		}
		st.fails, st.since = 0, time.Time{}
	} else {
		if st.fails == 0 {
			st.since = now
		}
		st.fails++
	}
	fails, since, back := st.fails, st.since, st.back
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

	if !up && !down {
		return
	}
	told, err := m.store.Told(it.ID, toldDown)
	if err != nil {
		slog.Error("monitor: reading what was told", "item", it.ID, "error", err)
		return
	}
	current := make(map[string]notifyConfig, len(targets))
	for _, t := range targets {
		current[t.Channel] = t
	}
	for channel, news := range told {
		t, targeted := current[channel]
		stale := news.address != it.URL || (targeted && news.dest != destOf(t))
		if stale || (up && !targeted && !cfg.ChannelsUnread) {
			if err := m.store.ForgetTold(it.ID, channel, toldDown); err != nil {
				slog.Error("monitor: dropping what no longer holds", "item", it.ID, "channel", channel, "error", err)
				return
			}
			delete(told, channel)
		}
	}
	if len(targets) == 0 {
		return
	}
	name := it.Name
	if name == "" {
		name = it.URL
	}
	// A muted bookmark is checked and recorded as always; what would be sent waits.
	// Nothing is marked as told, so an outage still going on when the mute ends
	// is told by the next check as any other.
	muted := m.store.Muted(it.ID, now)
	for _, t := range targets {
		news, knows := told[t.Channel]
		switch {
		case muted && down && !knows:
			continue
		case muted && up && knows:
			// Its recovery is not sent; what was told of the outage is dropped
			// with it, or the next outage would find the channel "told" and stay silent.
			if err := m.store.ForgetTold(it.ID, t.Channel, toldDown); err != nil {
				slog.Error("monitor: dropping what a mute kept back", "item", it.ID, "channel", t.Channel, "error", err)
				return
			}
		case down && !knows:
			m.deliver(ctx, it, t, t.Channel+"|"+toldDown, cfg.outageNotice(name, fails, code), func() error {
				return m.store.MarkTold(it.ID, t.Channel, toldDown, since, it.URL, destOf(t))
			})
		case up && knows:
			lasted := back.Sub(news.since)
			// Nothing to count from where watching was off for part of it.
			if lasted < 0 || news.since.Unix() <= 0 {
				lasted = 0
			}
			m.deliver(ctx, it, t, t.Channel+"|up", cfg.recoveryNotice(name, lasted), func() error {
				return m.store.ForgetTold(it.ID, t.Channel, toldDown)
			})
		}
	}
}

// destOf is where a channel sends: its kind and its address. The same channel
// pointed somewhere else is, for what it was told, another channel.
func destOf(t notifyConfig) string { return t.Type + "|" + t.URL }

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
		// Stopping the server cancels ctx, but this alert is let finish (its request has its own limit): cut off,
		// a channel could take it and it never be noted, and it would be sent again after the restart.
		err := sendNotice(context.WithoutCancel(ctx), t, notice)
		recordChannelResult(NewUserSettings(m.store.DB), it.UserID, t.Channel, err)
		if err != nil {
			slog.Error("monitor: alert failed, it will be sent again", "item", it.ID, "channel", t.Channel, "error", withoutAddress(err))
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

// toldNews is what a channel was told about a bookmark: for an outage, when it
// began; and the bookmark's address and the channel's destination at the time.
type toldNews struct {
	since   time.Time
	address string
	dest    string
}

// Told is which channels have been told what about a bookmark.
func (s *MonitorStore) Told(itemID int, what string) (map[string]toldNews, error) {
	rows, err := s.DB.Query(`SELECT channel, since, address, dest FROM monitor_told WHERE item_id = ? AND what = ?`, itemID, what)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]toldNews{}
	for rows.Next() {
		var channel string
		var since int64
		var news toldNews
		if err := rows.Scan(&channel, &since, &news.address, &news.dest); err != nil {
			return nil, err
		}
		news.since = time.Unix(since, 0)
		out[channel] = news
	}
	return out, rows.Err()
}

// MarkTold records that a channel took the news, and what it was about.
func (s *MonitorStore) MarkTold(itemID int, channel, what string, since time.Time, address, dest string) error {
	_, err := s.DB.Exec(`INSERT INTO monitor_told (item_id, channel, what, since, address, dest) VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT DO NOTHING`, itemID, channel, what, unixOrZero(since), address, dest)
	return err
}

// ForgetTold drops what a channel was told, once it has been told it is over.
func (s *MonitorStore) ForgetTold(itemID int, channel, what string) error {
	_, err := s.DB.Exec(`DELETE FROM monitor_told WHERE item_id = ? AND channel = ? AND what = ?`, itemID, channel, what)
	return err
}

// toldKept is how long an outage told of a bookmark is remembered after it
// stops being watched.
const toldKept = 24 * time.Hour

// ForgetUnwatched looks after the outages told about an account's bookmarks,
// given those that are watched now. One no longer watched is remembered for
// toldKept: turned off and on again, its recovery is still told, without how long
// it was down, which nobody saw. After that it is dropped: watched again, such a
// bookmark is told of as it is then, not recovered from an outage of weeks ago.
func (s *MonitorStore) ForgetUnwatched(userID int, watched []int) error {
	if watched == nil {
		watched = []int{}
	}
	ids, err := json.Marshal(watched)
	if err != nil {
		return err
	}
	now := time.Now()
	const mine = ` AND item_id IN (SELECT id FROM items WHERE user_id = ?)`
	if _, err := s.DB.Exec(`DELETE FROM monitor_told WHERE what = ? AND unwatched > 0 AND unwatched < ?`+mine,
		toldDown, now.Add(-toldKept).Unix(), userID); err != nil {
		return err
	}
	if _, err := s.DB.Exec(`UPDATE monitor_told SET since = 0, unwatched = 0 WHERE what = ? AND unwatched > 0
		AND item_id IN (SELECT value FROM json_each(?))`+mine, toldDown, string(ids), userID); err != nil {
		return err
	}
	_, err = s.DB.Exec(`UPDATE monitor_told SET unwatched = ? WHERE what = ? AND unwatched = 0
		AND item_id NOT IN (SELECT value FROM json_each(?))`+mine, now.Unix(), toldDown, string(ids), userID)
	return err
}

// ForgetOutages drops every outage told about an account's bookmarks: the
// account stopped being watched, and when it is again it hears of what is down
// then.
func (s *MonitorStore) ForgetOutages(userID int) error {
	_, err := s.DB.Exec(`DELETE FROM monitor_told WHERE what = ?
		AND item_id IN (SELECT id FROM items WHERE user_id = ?)`, toldDown, userID)
	return err
}
