package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// MonitorCheck is one recorded probe of a monitored bookmark. LatencyMs is nil
// when the check failed (the service was down), and StatusCode is 0 when no HTTP
// response came back; Failure then says why (see probe_failure.go), also for a
// check that passed because the port answered.
type MonitorCheck struct {
	ItemID     int       `json:"item_id"`
	CheckedAt  time.Time `json:"checked_at"`
	Up         bool      `json:"up"`
	LatencyMs  *int      `json:"latency_ms"`
	StatusCode int       `json:"status_code"`
	Failure    string    `json:"failure,omitempty"`
}

// MonitorStore is the data-access layer for the append-only monitor_checks
// history. The monitor IS the bookmark (item_id), so the table's FK cascade
// prunes an item's history when the bookmark is deleted.
type MonitorStore struct {
	DB *sql.DB
}

// NewMonitorStore wraps a database handle for monitoring history access.
func NewMonitorStore(db *sql.DB) *MonitorStore {
	return &MonitorStore{DB: db}
}

// Record appends one check result. latencyMs must be nil when up is false.
func (s *MonitorStore) Record(itemID int, up bool, latencyMs *int, statusCode int, failure string) error {
	_, err := s.DB.Exec(
		`INSERT INTO monitor_checks (item_id, up, latency_ms, status_code, failure) VALUES (?, ?, ?, ?, ?)`,
		itemID, up, latencyMs, statusCode, failure,
	)
	return err
}

// pruneBatch is how many checks one write of the prune removes.
const pruneBatch = 5000

// pruneRest is how long the prune waits between two writes. Without it, the next
// batch takes the write lock back before a write that is waiting asks for it
// again. 100 ms is the longest SQLite leaves between two of those tries.
var pruneRest = 100 * time.Millisecond

// Prune deletes checks older than the retention window and returns how many
// rows were removed. Meant to run on a daily tick. Removed in one statement, a
// day of many services held the write lock for long enough, on a slow disk, for
// the checks recorded meanwhile to give up; so it goes in batches. When ctx ends
// it stops between two of them, and the next run removes the rest.
func (s *MonitorStore) Prune(ctx context.Context, days int) (int64, error) {
	var removed int64
	for {
		res, err := s.DB.Exec(
			`DELETE FROM monitor_checks WHERE id IN
				(SELECT id FROM monitor_checks WHERE checked_at < datetime('now', ?) LIMIT ?)`,
			fmt.Sprintf("-%d days", days), pruneBatch,
		)
		if err != nil {
			return removed, err
		}
		n, err := res.RowsAffected()
		removed += n
		if err != nil || n < pruneBatch {
			return removed, err
		}
		if !sleep(ctx, pruneRest) {
			return removed, nil
		}
	}
}

// MonitoredItem is a bookmark opted into status checking: its id (the monitor
// key), display name and the URL to probe.
type MonitoredItem struct {
	ID     int
	UserID int
	Name   string
	URL    string
	// Board is the name of the dashboard the bookmark is on, and Icon what its
	// tile wears (an address or an icon name). The status page shows both; the
	// scheduler ignores them.
	Board string
	Icon  string
	// Check is how the bookmark asks to be checked.
	Check checkOptions
}

// MonitoredItemsForUser lists one account's bookmarks that have statusCheck
// enabled — the set the scheduler probes for it each cycle. Both the flag and the
// URL live in the content JSON blob (the items.url column is unused for
// bookmarks), so they are parsed from there.
func (s *MonitorStore) MonitoredItemsForUser(userID int) ([]MonitoredItem, error) {
	return s.monitoredItems(userID)
}

func (s *MonitorStore) monitoredItems(userID int) ([]MonitoredItem, error) {
	query := `SELECT i.id, i.user_id, i.content, COALESCE(d.name, '')
		FROM items i LEFT JOIN dashboards d ON d.id = i.dashboard_id
		WHERE i.type = 'bookmark' AND i.content IS NOT NULL`
	args := []any{}
	if userID > 0 {
		query += ` AND i.user_id = ?`
		args = append(args, userID)
	}
	rows, err := s.DB.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []MonitoredItem
	for rows.Next() {
		var id, owner int
		var content sql.NullString
		var board string
		if err := rows.Scan(&id, &owner, &content, &board); err != nil {
			return nil, err
		}
		if !content.Valid {
			continue
		}
		var c struct {
			StatusCheck bool   `json:"statusCheck"`
			URL         string `json:"url"`
			Label       string `json:"label"`
			Icon        string `json:"icon"`
			IconName    string `json:"iconName"`
			CheckType   string `json:"checkType"`
			OkCodes     string `json:"okCodes"`
			NoRedirect  bool   `json:"noRedirect"`
		}
		if json.Unmarshal([]byte(content.String), &c) == nil && c.StatusCheck && c.URL != "" {
			icon := c.Icon
			if icon == "" {
				icon = c.IconName
			}
			// Options that cannot be read leave the default check: the editor and the
			// server refuse to save them, so this is content made some other way.
			check, _ := checkOptionsOf(c.CheckType, c.OkCodes)
			out = append(out, MonitoredItem{ID: id, UserID: owner, Name: c.Label, URL: c.URL, Board: board, Icon: icon, Check: check.keepRedirect(c.NoRedirect)})
		}
	}
	return out, rows.Err()
}

// MonitorHandler exposes each account's monitoring configuration to the
// frontend. The mode, interval and alert channel are the account's own
// (user_settings); the scheduler reads them each cycle.
type MonitorHandler struct {
	DB    *sql.DB
	store *MonitorStore

	// Texts are the translations an alert is written from. Nil reads as English.
	Texts *alerttext.Catalog

	// OnUpdatesChannel is called, in its own goroutine, when a channel is saved that carries the notice of a new
	// version and did not before, so that the version that is already waiting is told at once. Nil does nothing.
	OnUpdatesChannel func()
}

// NewMonitorHandler builds the monitoring settings handler.
func NewMonitorHandler(db *sql.DB) *MonitorHandler {
	return &MonitorHandler{DB: db, store: NewMonitorStore(db)}
}

type monitorSettings struct {
	Mode        string `json:"mode"`         // off | tab | background
	IntervalSec int    `json:"interval_sec"` // probe cadence for background mode
	// AlertsEnabled and NotifyMethods are read-only: alerts are on when any channel is, and the methods are
	// the kinds of the channels that are on. The channels themselves are their own list (see monitor_channels.go);
	// a page that still sends the old fields here changes nothing.
	AlertsEnabled bool     `json:"alerts_enabled"`
	NotifyMethods []string `json:"notify_methods"`
	FailThreshold int      `json:"fail_threshold"` // consecutive fails before a down alert
	CertWarnDays  int      `json:"cert_warn_days"` // days before a certificate expires that it is warned of; sent as 0 it keeps what is saved
	RetentionDays int      `json:"retention_days"` // how long the history is kept; read-only
	// CertWarnOn says the account is warned of certificates; a pointer so that "not sent" keeps what is saved.
	CertWarnOn *bool `json:"cert_warn_on,omitempty"`

	// The wording this account chose for its alerts. A pointer so that "not sent" keeps what is
	// saved (a page that has not reloaded since these existed sends the whole form without them)
	// and "" clears the text, which brings back the translated default.
	TextDownTitle *string `json:"text_down_title,omitempty"`
	TextDownBody  *string `json:"text_down_body,omitempty"`
	TextUpTitle   *string `json:"text_up_title,omitempty"`
	TextUpBody    *string `json:"text_up_body,omitempty"`
}

// alertTextFields pairs each of the four texts with the setting that holds it.
func (s *monitorSettings) alertTextFields() []struct {
	key string
	val **string
} {
	return []struct {
		key string
		val **string
	}{
		{keyMonTextDownTitle, &s.TextDownTitle}, {keyMonTextDownBody, &s.TextDownBody},
		{keyMonTextUpTitle, &s.TextUpTitle}, {keyMonTextUpBody, &s.TextUpBody},
	}
}

// GetSettings returns the caller's monitoring configuration, filling defaults
// when unset (mode "tab" = today's frontend-driven behavior).
//
// It is the account's own: how its monitoring runs and where its alerts go.
// Nobody reads another account's channel, and the token is never sent — only
// whether one is saved.
func (h *MonitorHandler) GetSettings(w http.ResponseWriter, r *http.Request) {
	uid := middleware.GetUserIDFromContext(r)
	mode := h.getSetting(uid, keyMonMode)
	if mode == "" {
		mode = "tab"
	}
	interval, _ := strconv.Atoi(h.getSetting(uid, keyMonInterval))
	if interval <= 0 {
		interval = monitorDefaultIntervalSec
	}
	interval = min(interval, monitorMaxIntervalSec)
	threshold, _ := strconv.Atoi(h.getSetting(uid, keyMonThreshold))
	if threshold < 1 {
		threshold = 1
	}
	methods := []string{}
	for _, ch := range channelsOf(NewUserSettings(h.DB), uid) {
		if ch.takesAlerts() {
			methods = append(methods, ch.Type)
		}
	}
	settings := monitorSettings{
		Mode:          mode,
		IntervalSec:   interval,
		AlertsEnabled: len(methods) > 0,
		NotifyMethods: methods,
		FailThreshold: threshold,
		CertWarnDays:  certWarnDaysOf(h.getSetting(uid, keyMonCertDays)),
		RetentionDays: monitorRetentionDays,
	}
	certOn := h.getSetting(uid, keyMonCertOn) == "1"
	settings.CertWarnOn = &certOn
	for _, f := range settings.alertTextFields() {
		v := h.getSetting(uid, f.key)
		*f.val = &v
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(settings)
}

// UpdateSettings persists the caller's monitoring configuration. Each account
// has its own: it decides whether its bookmarks are probed on the server, how
// often, and where its alerts go.
func (h *MonitorHandler) UpdateSettings(w http.ResponseWriter, r *http.Request) {
	uid := middleware.GetUserIDFromContext(r)
	r.Body = http.MaxBytesReader(w, r.Body, 12*1024)
	var s monitorSettings
	if err := json.NewDecoder(r.Body).Decode(&s); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	switch s.Mode {
	case "off", "tab", "background":
	default:
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if s.IntervalSec < monitorMinIntervalSec {
		s.IntervalSec = monitorMinIntervalSec
	}
	s.IntervalSec = min(s.IntervalSec, monitorMaxIntervalSec)
	if s.FailThreshold < 1 {
		s.FailThreshold = 1
	}
	values := map[string]string{
		keyMonMode:      s.Mode,
		keyMonInterval:  strconv.Itoa(s.IntervalSec),
		keyMonThreshold: strconv.Itoa(s.FailThreshold),
	}
	// A page that does not know the field sends none: what was chosen stays.
	if s.CertWarnDays >= 1 {
		s.CertWarnDays = min(s.CertWarnDays, certWarnDaysMax)
		values[keyMonCertDays] = strconv.Itoa(s.CertWarnDays)
	} else {
		s.CertWarnDays = certWarnDaysOf(h.getSetting(uid, keyMonCertDays))
	}
	if s.CertWarnOn != nil {
		values[keyMonCertOn] = map[bool]string{true: "1", false: "0"}[*s.CertWarnOn]
	}
	// Only the texts that were sent are written, cleaned; the others keep what they had.
	for _, f := range s.alertTextFields() {
		if *f.val != nil {
			values[f.key] = alerttext.Clean(**f.val)
		}
	}
	if err := NewUserSettings(h.DB).SetMany(uid, values); err != nil {
		slog.Error("monitor: persisting settings failed", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	// What goes back is what is saved; the channels are read, not written, here.
	s.NotifyMethods = []string{}
	for _, ch := range channelsOf(NewUserSettings(h.DB), uid) {
		if ch.takesAlerts() {
			s.NotifyMethods = append(s.NotifyMethods, ch.Type)
		}
	}
	s.AlertsEnabled = len(s.NotifyMethods) > 0
	certOn := h.getSetting(uid, keyMonCertOn) == "1"
	s.CertWarnOn = &certOn
	for _, f := range s.alertTextFields() {
		v := h.getSetting(uid, f.key)
		*f.val = &v
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(s)
}

// badNotifyURL refuses an address for alerts that is not an http or https one,
// or that is the instance's cloud metadata service. Pointing at your own network
// is the product; that is not.
func badNotifyURL(raw string) bool {
	if strings.TrimSpace(raw) == "" {
		return false
	}
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return true
	}
	return util.IsCloudMetadataHost(u.Hostname())
}

// incident is a contiguous down period that shows in the queried window. Its
// start is the outage's own, even when that is before the window began (see
// incidentsFor). End is nil while the outage is still going on.
type incident struct {
	Start       time.Time  `json:"start"`
	End         *time.Time `json:"end"`
	DurationSec int        `json:"duration_sec"`
	// StatusCode is what the first failing check got back: the HTTP code, or 0
	// when nothing answered. It is why the service went down, in one number.
	StatusCode int `json:"status_code"`
	// Failure is that check's reason when nothing answered.
	Failure string `json:"failure,omitempty"`
}

// heartbeatBucket is one recent check in the heartbeat strip: green up / red
// down, with its timestamp. The strip shows the most recent beats
// (Uptime-Kuma style), not time buckets, so it always reads dense and solid.
type heartbeatBucket struct {
	Status string    `json:"status"` // up | down
	At     time.Time `json:"at"`
	// Ms is how long it took to answer, for a check that was answered; the status page's
	// widget draws it as a line.
	Ms *int `json:"ms,omitempty"`
}

type historyResponse struct {
	Range     string            `json:"range"`
	Current   *MonitorCheck     `json:"current"`    // latest check, or null if no data
	UptimePct float64           `json:"uptime_pct"` // 0..100, -1 when no data
	Total     int               `json:"total"`
	Checks    []MonitorCheck    `json:"checks"` // oldest-first
	Incidents []incident        `json:"incidents"`
	Heartbeat []heartbeatBucket `json:"heartbeat"`
	Stats     MonitorStats      `json:"stats"`

	// Only with ?lite=1: the chart already folded into points, and a mark that the
	// checks are the newest few and not all of them (see monitor_history.go).
	Latency []latencyPoint `json:"latency,omitempty"`
	Lite    bool           `json:"lite,omitempty"`
}

// bucketBeats folds a window of checks into exactly n buckets spanning
// since..now, oldest first, so the strip reads as the range the user asked for.
//
// It replaces a version that returned the most recent n checks instead. That is
// the same thing only while the window holds n checks or fewer: at one check
// every five minutes, forty of them are the last three hours, so picking 7d or
// 30d moved the numbers above the strip and left the strip itself showing the
// same three hours. Measured before the change: 24h, 7d and 30d all returned
// 3.2 hours of beats.
//
// Buckets with no checks come back as "empty" rather than being dropped, or a
// gap in the history would silently shorten the window instead of showing as
// the hole it is.
func bucketBeats(checks []MonitorCheck, since, now time.Time, n int) []heartbeatBucket {
	if n <= 0 || !now.After(since) {
		return []heartbeatBucket{}
	}
	width := now.Sub(since) / time.Duration(n)
	if width <= 0 {
		return []heartbeatBucket{}
	}

	total := make([]int, n)
	failed := make([]int, n)
	for _, c := range checks {
		offset := c.CheckedAt.Sub(since)
		if offset < 0 {
			continue
		}
		i := int(offset / width)
		if i >= n {
			// A check stamped at or after now lands in the last bucket rather
			// than off the end.
			i = n - 1
		}
		total[i]++
		if !c.Up {
			failed[i]++
		}
	}

	out := make([]heartbeatBucket, 0, n)
	for i := 0; i < n; i++ {
		st := "empty"
		switch {
		case total[i] == 0:
			// Say nothing rather than guess: a gap is not an outage.
		case failed[i] == 0:
			st = "up"
		case failed[i] == total[i]:
			st = "down"
		default:
			// Some failed and some did not. Over thirty days a bucket is
			// eighteen hours wide, so painting it fully down for one failed
			// check told the reader the service was gone all day while the
			// figure beside it said 99.9%. Painting it up would hide the
			// outage, which is worse. This is the third answer status pages
			// give, and the only honest one.
			st = "partial"
		}
		out = append(out, heartbeatBucket{Status: st, At: since.Add(time.Duration(i) * width)})
	}
	return out
}

// rangeSince maps a range label to its start time, clamped to the 30-day
// retention window. Unknown labels fall back to 24h.
func rangeSince(label string, now time.Time) (string, time.Time) {
	switch label {
	case "7d":
		return "7d", now.Add(-7 * 24 * time.Hour)
	case "30d":
		return "30d", now.Add(-monitorRetentionDays * 24 * time.Hour)
	default:
		return "24h", now.Add(-24 * time.Hour)
	}
}

// summarizeHistory computes the uptime percentage and the list of outages from
// an oldest-first slice of checks. now bounds the duration of an ongoing outage.
func summarizeHistory(checks []MonitorCheck, now time.Time) (uptimePct float64, incidents []incident) {
	if len(checks) == 0 {
		return -1, nil
	}
	up := 0
	var start *time.Time
	var first MonitorCheck // the check the outage began with
	for _, c := range checks {
		if c.Up {
			up++
			if start != nil {
				end := c.CheckedAt
				incidents = append(incidents, incident{
					Start: *start, End: &end,
					DurationSec: int(end.Sub(*start).Seconds()),
					StatusCode:  first.StatusCode, Failure: first.Failure,
				})
				start = nil
			}
		} else if start == nil {
			s := c.CheckedAt
			start = &s
			first = c
		}
	}
	if start != nil { // still down at the end of the window
		incidents = append(incidents, incident{
			Start: *start, End: nil,
			DurationSec: int(now.Sub(*start).Seconds()),
			StatusCode:  first.StatusCode, Failure: first.Failure,
		})
	}
	return float64(up) / float64(len(checks)) * 100, incidents
}

// widenStart moves an incident's start earlier and recomputes its length from
// that start to its end, or to now while it is still going on.
func widenStart(inc incident, start, now time.Time) incident {
	end := now
	if inc.End != nil {
		end = *inc.End
	}
	inc.Start = start
	inc.DurationSec = int(end.Sub(start).Seconds())
	return inc
}

// incidentsFor summarises a window of checks, then gives the first outage its
// real start when it began before the window did. Only the first can be cut:
// every later one starts inside the window by construction.
func (h *MonitorHandler) incidentsFor(itemID int, checks []MonitorCheck, now time.Time) (float64, []incident) {
	uptime, incidents := summarizeHistory(checks, now)
	if len(incidents) > 0 && len(checks) > 0 && !checks[0].Up {
		if start, ok, err := h.store.OutageStart(itemID, checks[0].CheckedAt); err == nil && ok {
			incidents[0] = widenStart(incidents[0], start, now)
		}
	}
	return uptime, incidents
}

// GetHistory returns the availability history for one owned bookmark over the
// requested range: the raw checks (for heartbeat + latency chart), uptime %,
// the current status, and the list of outages.
func (h *MonitorHandler) GetHistory(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)
	itemID, err := strconv.Atoi(r.URL.Query().Get("item_id"))
	if err != nil || itemID <= 0 {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	var one int
	if h.DB.QueryRowContext(r.Context(), `SELECT 1 FROM items WHERE id = ? AND user_id = ?`, itemID, userID).Scan(&one) != nil {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}

	now := time.Now()
	label, since := rangeSince(r.URL.Query().Get("range"), now)
	if r.URL.Query().Get("lite") == "1" {
		h.historyLite(w, r, itemID, label, since, now)
		return
	}
	var checks []MonitorCheck
	err = inTurn(r.Context(), func() (err error) {
		checks, err = h.store.History(r.Context(), itemID, since)
		return err
	})
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	uptime, incidents := h.incidentsFor(itemID, checks, now)
	// Return empty arrays (not null) so the JSON contract stays consistent.
	if checks == nil {
		checks = []MonitorCheck{}
	}
	if incidents == nil {
		incidents = []incident{}
	}
	var current *MonitorCheck
	if n := len(checks); n > 0 {
		current = &checks[n-1]
	}
	resp := historyResponse{
		Range:     label,
		Current:   current,
		UptimePct: uptime,
		Total:     len(checks),
		Checks:    checks,
		Incidents: incidents,
		Heartbeat: bucketBeats(checks, since, now, 40),
	}
	if stats, err := h.store.Stats(r.Context(), itemID, now); err == nil {
		resp.Stats = stats
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(resp)
}

type overviewRow struct {
	ItemID    int               `json:"item_id"`
	Name      string            `json:"name"`
	Status    string            `json:"status"` // up | down | none
	UptimePct float64           `json:"uptime_pct"`
	LatencyMs *int              `json:"latency_ms"`
	Heartbeat []heartbeatBucket `json:"heartbeat"`

	// What the status page adds to the row. All of it is additive: a browser
	// that has not reloaded reads the six fields above and ignores these.
	URL        string     `json:"url"`
	Board      string     `json:"board"`
	Icon       string     `json:"icon"`
	StatusCode int        `json:"status_code"` // the last check's answer; 0 when nothing answered
	Failure    string     `json:"failure,omitempty"`
	CheckedAt  *time.Time `json:"checked_at"` // when it was last checked
	DownSince  *time.Time `json:"down_since"` // when the outage in course began; null while it answers
	Uptime7d   float64    `json:"uptime_7d"`  // -1 without data
	Uptime30d  float64    `json:"uptime_30d"` // -1 without data
	AvgMs24h   *int       `json:"avg_ms_24h"` // null without a successful check
	// CertExpiresAt is when the certificate of an https address expires; null when none has been seen.
	CertExpiresAt *time.Time `json:"cert_expires_at"`
	// Muted says its alerts are held back, and MutedUntil until when; null with
	// Muted true is until they are turned back on.
	Muted      bool       `json:"muted"`
	MutedUntil *time.Time `json:"muted_until"`
}

// GetOverview returns a 24h status summary for every monitored bookmark the user
// owns — the status-page view. Each row carries current status, uptime %, latency
// and a compact heartbeat, and rows link to the detail drawer by item_id.
func (h *MonitorHandler) GetOverview(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)
	items, err := h.store.MonitoredItemsForUser(userID)
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	now := time.Now()
	since := now.Add(-24 * time.Hour)

	var stats map[int]*overviewStat
	var windows map[int]overviewWindow
	err = inTurn(r.Context(), func() (err error) {
		if stats, err = h.store.OverviewStats(r.Context(), userID, since); err != nil {
			return err
		}
		windows, err = h.store.OverviewWindows(r.Context(), userID, now)
		return err
	})
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	certs, err := h.store.Certs(userID)
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	mutes, err := h.store.Mutes(userID, now)
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	rows := make([]overviewRow, 0, len(items))
	for _, it := range items {
		// A service with no checks in the window keeps the "never measured"
		// shape the client already handles: status none and uptime -1.
		row := overviewRow{
			ItemID:    it.ID,
			Name:      it.Name,
			Status:    "none",
			UptimePct: -1,
			Heartbeat: []heartbeatBucket{},
			URL:       it.URL,
			Board:     it.Board,
			Icon:      it.Icon,
			Uptime7d:  -1,
			Uptime30d: -1,
		}
		if st, ok := stats[it.ID]; ok && st.Total > 0 {
			row.UptimePct = float64(st.Up) / float64(st.Total) * 100
			row.Status = "down"
			if st.LastUp {
				row.Status = "up"
			}
			row.LatencyMs = st.LastLatency
			row.StatusCode, row.Failure = st.LastCode, st.LastFailure
			if !st.LastAt.IsZero() {
				at := st.LastAt
				row.CheckedAt = &at
			}
			if st.Beats != nil {
				row.Heartbeat = st.Beats
			}
		}
		if w, ok := windows[it.ID]; ok {
			row.Uptime7d, row.Uptime30d, row.AvgMs24h = w.Uptime7d, w.Uptime30d, w.AvgMs24h
		}
		if c, ok := certFor(certs, it); ok {
			at := c.expires
			row.CertExpiresAt = &at
		}
		if m, ok := mutes[it.ID]; ok {
			row.Muted, row.MutedUntil = true, m.until
		}
		if row.Status == "down" {
			// An outage's own start, however long ago: the same figure the
			// service's detail gives, not the moment the 24 hours cut it.
			if at, ok, err := h.store.OutageStart(it.ID, now.Add(time.Minute)); err == nil && ok {
				row.DownSince = &at
			}
		}
		rows = append(rows, row)
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(rows)
}

// ClearHistory deletes recorded history: for one owned monitor when item_id is
// given, otherwise for all of the user's monitors.
func (h *MonitorHandler) ClearHistory(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)
	var deleted int64
	var err error

	if idStr := r.URL.Query().Get("item_id"); idStr != "" {
		itemID, convErr := strconv.Atoi(idStr)
		if convErr != nil || itemID <= 0 {
			http.Error(w, "general.invalid_input", http.StatusBadRequest)
			return
		}
		var one int
		if h.DB.QueryRowContext(r.Context(), `SELECT 1 FROM items WHERE id = ? AND user_id = ?`, itemID, userID).Scan(&one) != nil {
			http.Error(w, "error.not_found", http.StatusNotFound)
			return
		}
		deleted, err = h.store.ClearItem(itemID)
	} else {
		deleted, err = h.store.ClearAllForUser(userID)
	}
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"ok": true, "deleted": deleted})
}

// monitorSetting is one of an account's monitoring settings. An account that
// has not chosen its own mode, interval or threshold starts from what the server
// was configured with before accounts had their own; the alert channel has no
// such starting point.
func monitorSetting(db *sql.DB, userID int, key string) string {
	if v, ok := NewUserSettings(db).Get(userID, key); ok {
		return v
	}
	switch key {
	case keyMonMode, keyMonInterval, keyMonThreshold:
		var v sql.NullString
		if err := db.QueryRow(`SELECT value FROM system_settings WHERE key = ?`, key).Scan(&v); err == nil && v.Valid {
			return v.String
		}
	}
	return ""
}

func (h *MonitorHandler) getSetting(userID int, key string) string {
	return monitorSetting(h.DB, userID, key)
}

// isGatewayError says whether a status is the one a reverse proxy or tunnel
// answers with when the service behind it is not there. The proxy's port is
// open either way, so for these the port says nothing about the service.
func isGatewayError(status int) bool {
	return status == http.StatusBadGateway || status == http.StatusServiceUnavailable ||
		status == http.StatusGatewayTimeout
}

// requestStatus makes one request of a check and returns the status it got. The
// body is not read: the status is all a check asks. cert, when given, receives
// the certificate of the address.
func requestStatus(ctx context.Context, method, rawUrl string, cert *seenCert, noRedirect bool) (int, error) {
	req, err := http.NewRequestWithContext(ctx, method, rawUrl, nil)
	if err != nil {
		return 0, err
	}
	client := *healthClient
	if noRedirect {
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, err
	}
	resp.Body.Close()
	if cert != nil {
		if seen := certSeenIn(resp); !seen.expires.IsZero() {
			*cert = seen
		}
	}
	return resp.StatusCode, nil
}

// probeCheck checks a URL and reports whether it is up, how long the answer took
// (nil when down), and the observed HTTP status code (0 when no response came
// back). Up is an HTTP answer below 500, or failing that a TCP connection to the
// port. A gateway error is the exception: it is asked again with GET, and if the
// proxy still has nothing behind it the service is down. It is the only probe,
// so the status checks on the board and the background monitor never disagree
// about what up means.
//
// o is the bookmark's own options (see monitor_options.go). "Port only" asks
// nothing over HTTP. "HTTP only" never lets the port stand in for an answer, and
// asks with GET before giving up on HEAD. With a list of accepted codes, an
// answer outside it is down: the port is not looked at, since the service did
// answer.
//
// The time is that of the attempt that gave the verdict, with whatever it took to
// connect. It leaves out any attempt that failed before it.
//
// The last result says why no HTTP answer came back (see probe_failure.go), also
// when the check passed through the port. It is empty when there was an answer:
// the status code is then the reason.
//
// cert, when it is given, is where the certificate it was shown is noted. ctx
// carries who the check is for: an account that may only reach the internet has
// its checks refused at the dialer when they point at the local network.
func probeCheck(ctx context.Context, rawUrl string, o checkOptions, cert *seenCert) (bool, *int, int, string) {
	u, err := url.Parse(rawUrl)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return false, nil, 0, ""
	}
	// This one runs unattended every cycle for as long as the bookmark exists,
	// so it is the last place that should be allowed to reach the instance
	// metadata service — see util.IsCloudMetadataHost.
	if util.IsCloudMetadataHost(u.Hostname()) {
		return false, nil, 0, ""
	}
	// The name is not resolved here: the request and, if it comes to it, the
	// port are dialled by name, so a check that is answered asks the name server
	// once. A second lookup per check is lost by a name server with a rate limit
	// when many bookmarks are checked together.
	elapsed := func(since time.Time) *int {
		ms := int(time.Since(since).Milliseconds())
		return &ms
	}

	// openPort connects to the port of the address and closes again.
	openPort := func() error {
		port := u.Port()
		if port == "" {
			if u.Scheme == "https" {
				port = "443"
			} else {
				port = "80"
			}
		}
		conn, err := util.NewDialer(2*time.Second, 0).DialContext(ctx, "tcp", net.JoinHostPort(u.Hostname(), port))
		if err == nil {
			conn.Close()
		}
		return err
	}
	if o.kind == checkTCP {
		start := time.Now()
		if err := openPort(); err != nil {
			return false, nil, 0, probeFailure(err)
		}
		return true, elapsed(start), 0, ""
	}
	// A gateway error the owner listed is the answer they expect.
	nothingBehind := func(status int) bool { return isGatewayError(status) && !o.lists(status) }
	strict := o.kind == checkHTTP || len(o.accept) > 0

	start := time.Now()
	statusCode, err := requestStatus(ctx, http.MethodHead, rawUrl, cert, o.noRedirect)
	askAgain := err == nil && (nothingBehind(statusCode) || strict && !o.accepts(statusCode))
	if askAgain || err != nil && o.kind == checkHTTP {
		start = time.Now()
		again, getErr := requestStatus(ctx, http.MethodGet, rawUrl, cert, o.noRedirect)
		if getErr != nil {
			if statusCode == 0 {
				return false, nil, 0, probeFailure(getErr)
			}
			return false, nil, statusCode, ""
		}
		statusCode, err = again, nil
		if nothingBehind(statusCode) {
			return false, nil, statusCode, ""
		}
	}
	if err == nil {
		if o.accepts(statusCode) {
			return true, elapsed(start), statusCode, ""
		}
		if strict {
			return false, nil, statusCode, ""
		}
	}
	failure := probeFailure(err)

	// TCP fallback: covers services that reject HEAD or answered 5xx but are
	// still listening.
	start = time.Now()
	if openPort() == nil {
		return true, elapsed(start), statusCode, failure
	}
	return false, nil, statusCode, failure
}

// MonitorStats are the fixed-window figures shown in the detail stat cards,
// independent of the selected chart range. Uptime is -1 when the window has no
// data; AvgMs24h is nil when there were no successful checks in 24h.
type MonitorStats struct {
	AvgMs24h  *int    `json:"avg_ms_24h"`
	Uptime24h float64 `json:"uptime_24h"`
	Uptime7d  float64 `json:"uptime_7d"`
	Uptime30d float64 `json:"uptime_30d"`
}

// Stats computes the uptime windows and 24h average latency for one item.
func (s *MonitorStore) Stats(ctx context.Context, itemID int, now time.Time) (MonitorStats, error) {
	uptime := func(dur time.Duration) (float64, error) {
		since := now.Add(-dur).UTC().Format("2006-01-02 15:04:05")
		var total, up int
		if err := s.DB.QueryRowContext(ctx,
			`SELECT COUNT(*), COALESCE(SUM(up), 0) FROM monitor_checks WHERE item_id = ? AND checked_at >= ?`,
			itemID, since).Scan(&total, &up); err != nil {
			return -1, err
		}
		if total == 0 {
			return -1, nil
		}
		return float64(up) / float64(total) * 100, nil
	}

	var st MonitorStats
	var err error
	if st.Uptime24h, err = uptime(24 * time.Hour); err != nil {
		return st, err
	}
	if st.Uptime7d, err = uptime(7 * 24 * time.Hour); err != nil {
		return st, err
	}
	if st.Uptime30d, err = uptime(30 * 24 * time.Hour); err != nil {
		return st, err
	}

	since := now.Add(-24 * time.Hour).UTC().Format("2006-01-02 15:04:05")
	var avg sql.NullFloat64
	if err := s.DB.QueryRowContext(ctx,
		`SELECT AVG(latency_ms) FROM monitor_checks WHERE item_id = ? AND checked_at >= ? AND up = 1 AND latency_ms IS NOT NULL`,
		itemID, since).Scan(&avg); err == nil && avg.Valid {
		v := int(avg.Float64 + 0.5)
		st.AvgMs24h = &v
	}
	return st, nil
}

// ClearItem deletes all recorded history for one monitor. Returns rows removed.
func (s *MonitorStore) ClearItem(itemID int) (int64, error) {
	res, err := s.DB.Exec(`DELETE FROM monitor_checks WHERE item_id = ?`, itemID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// ClearAllForUser deletes the recorded history of every monitor the user owns.
func (s *MonitorStore) ClearAllForUser(userID int) (int64, error) {
	res, err := s.DB.Exec(
		`DELETE FROM monitor_checks WHERE item_id IN (SELECT id FROM items WHERE user_id = ?)`, userID)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// overviewBeats is how many heartbeat bars a row shows.
const overviewBeats = 30

// overviewStat is one row's worth of summary, computed by the database rather
// than by reading every check into memory.
type overviewStat struct {
	Total       int
	Up          int
	LastUp      bool
	LastLatency *int
	LastCode    int
	LastFailure string
	LastAt      time.Time
	Beats       []heartbeatBucket // oldest first, at most overviewBeats
}

// OverviewStats summarises every monitored item of a user in two queries.
//
// The overview used to call History() once per service, which read the whole
// 24h window — 1.440 rows per service at a 60s interval — only to keep an
// average and the last 30 checks. Measured on a seeded database: 50 services at
// a 30s interval meant 144.000 rows and ~400 ms per call. Fine for a page
// opened now and then, not for a widget that refreshes.
//
// Both queries join items so they can be scoped by user without building an
// IN list: no placeholder juggling, and no ceiling on how many monitors a user
// may have. Items that are no longer monitored come back too and are ignored by
// the caller, which is cheaper than filtering them here.
func (s *MonitorStore) OverviewStats(ctx context.Context, userID int, since time.Time) (map[int]*overviewStat, error) {
	sinceStr := since.UTC().Format("2006-01-02 15:04:05")
	stats := make(map[int]*overviewStat)

	// 1. Uptime, as a count — the database never hands us the rows themselves.
	rows, err := s.DB.QueryContext(ctx,
		`SELECT c.item_id, COUNT(*), COALESCE(SUM(c.up), 0)
		 FROM monitor_checks c
		 JOIN items i ON i.id = c.item_id
		 WHERE i.user_id = ? AND c.checked_at >= ?
		 GROUP BY c.item_id`,
		userID, sinceStr,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	for rows.Next() {
		var itemID, total, up int
		if err := rows.Scan(&itemID, &total, &up); err != nil {
			return nil, err
		}
		stats[itemID] = &overviewStat{Total: total, Up: up}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// 2. The last N checks per item, for the heartbeat and the current status.
	//
	// One query per item, deliberately. The obvious "avoid the N+1" move is a
	// single ROW_NUMBER() OVER (PARTITION BY item_id) — it was written that way
	// first and measured: 104 ms against a 50-service database, because the
	// window has to rank the whole 24h window before discarding all but 30 rows
	// per service. These bounded lookups walk the index backwards and stop at 30:
	// 0,7 ms for the same 50 services, 150x faster.
	//
	// The lesson worth keeping: the cost was never the number of queries, it was
	// asking for rows nobody would read.
	for itemID := range stats {
		beats, lastUp, lastLatency, err := s.recentBeats(itemID, sinceStr)
		if err != nil {
			return nil, err
		}
		st := stats[itemID]
		st.Beats = beats
		st.LastUp = lastUp
		st.LastLatency = lastLatency
		if len(beats) > 0 {
			st.LastAt = beats[len(beats)-1].At
		}
		st.LastCode, st.LastFailure = s.lastAnswer(itemID)
	}
	return stats, nil
}

// lastAnswer is what the most recent check of an item got: its HTTP code, or 0
// with the reason when nothing answered.
func (s *MonitorStore) lastAnswer(itemID int) (int, string) {
	var code int
	var failure string
	if err := s.DB.QueryRow(
		`SELECT status_code, failure FROM monitor_checks WHERE item_id = ? ORDER BY checked_at DESC, id DESC LIMIT 1`, itemID,
	).Scan(&code, &failure); err != nil {
		return 0, ""
	}
	return code, failure
}

// recentBeats returns the newest overviewBeats checks of one item, oldest first,
// plus the status and latency of the most recent one.
func (s *MonitorStore) recentBeats(itemID int, sinceStr string) ([]heartbeatBucket, bool, *int, error) {
	rows, err := s.DB.Query(
		`SELECT checked_at, up, latency_ms
		 FROM monitor_checks
		 WHERE item_id = ? AND checked_at >= ?
		 ORDER BY checked_at DESC, id DESC
		 LIMIT ?`,
		itemID, sinceStr, overviewBeats,
	)
	if err != nil {
		return nil, false, nil, err
	}
	defer rows.Close()

	// Newest first out of the database; reversed below so the bars read
	// left-to-right in time.
	var newestFirst []heartbeatBucket
	var lastUp bool
	var lastLatency *int

	for rows.Next() {
		var checkedAt time.Time
		var up int
		var latency sql.NullInt64
		if err := rows.Scan(&checkedAt, &up, &latency); err != nil {
			return nil, false, nil, err
		}
		status := "up"
		if up == 0 {
			status = "down"
		}
		var ms *int
		if latency.Valid && up != 0 {
			v := int(latency.Int64)
			ms = &v
		}
		if len(newestFirst) == 0 { // the first row is the most recent check
			lastUp = up != 0
			if latency.Valid {
				v := int(latency.Int64)
				lastLatency = &v
			}
		}
		newestFirst = append(newestFirst, heartbeatBucket{Status: status, At: checkedAt, Ms: ms})
	}
	if err := rows.Err(); err != nil {
		return nil, false, nil, err
	}

	beats := make([]heartbeatBucket, 0, len(newestFirst))
	for i := len(newestFirst) - 1; i >= 0; i-- {
		beats = append(beats, newestFirst[i])
	}
	return beats, lastUp, lastLatency, nil
}

// History returns the checks for one item recorded at or after since, oldest
// first — the order the heartbeat bars and latency sparkline consume.
func (s *MonitorStore) History(ctx context.Context, itemID int, since time.Time) ([]MonitorCheck, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT item_id, checked_at, up, latency_ms, status_code, failure
		 FROM monitor_checks
		 WHERE item_id = ? AND checked_at >= ?
		 ORDER BY checked_at ASC, id ASC`,
		itemID, since.UTC().Format("2006-01-02 15:04:05"),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanChecks(rows)
}

// OutageStart finds where an outage that is already under way at `before`
// really began: the earliest failed check after the last successful one before
// it. ok is false when the check just before `before` succeeded, i.e. nothing
// carries over that edge.
//
// It exists because an incident list built from one window alone cuts every
// outage at the window's start. The same outage read as starting at a different
// time and lasting a different length depending on whether 24 hours, 7 days or
// 30 days were asked for - which is a statement about the question, not about
// the outage. It can still only reach back as far as the retention keeps.
func (s *MonitorStore) OutageStart(itemID int, before time.Time) (time.Time, bool, error) {
	b := before.UTC().Format("2006-01-02 15:04:05")
	rows, err := s.DB.Query(
		`SELECT item_id, checked_at, up, latency_ms, status_code, failure
		 FROM monitor_checks
		 WHERE item_id = ? AND up = 0 AND checked_at < ?
		   AND checked_at > COALESCE(
		       (SELECT MAX(checked_at) FROM monitor_checks
		         WHERE item_id = ? AND up = 1 AND checked_at < ?), '')
		 ORDER BY checked_at ASC, id ASC
		 LIMIT 1`,
		itemID, b, itemID, b,
	)
	if err != nil {
		return time.Time{}, false, err
	}
	defer rows.Close()
	found, err := scanChecks(rows)
	if err != nil || len(found) == 0 {
		return time.Time{}, false, err
	}
	return found[0].CheckedAt, true, nil
}

// scanChecks reads MonitorCheck rows, decoding the nullable latency and the
// integer-stored boolean.
func scanChecks(rows *sql.Rows) ([]MonitorCheck, error) {
	var out []MonitorCheck
	for rows.Next() {
		var c MonitorCheck
		var up int
		var latency sql.NullInt64
		if err := rows.Scan(&c.ItemID, &c.CheckedAt, &up, &latency, &c.StatusCode, &c.Failure); err != nil {
			return nil, err
		}
		c.Up = up != 0
		if latency.Valid {
			v := int(latency.Int64)
			c.LatencyMs = &v
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
