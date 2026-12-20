package api

import (
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

/* ---------------------------------------------------------------------------
 * Muting the alerts of one service
 *
 * A mute holds back what would be sent about a bookmark and nothing else:
 * its checks and history go on. It is a row, not a state in memory, so a
 * restart in the middle of a maintenance does not bring the alerts back.
 *
 * Nothing is marked as told while it lasts, which is what makes it end well:
 * once it is over, a service that is still down is an outage no channel has
 * heard of, and the next check tells it as it would have. The same holds for a
 * certificate warning. A recovery that comes during a mute is not sent, and
 * what was told of the outage is dropped, so the next outage is not taken for
 * one already told.
 * ------------------------------------------------------------------------ */

// maxMuteMinutes is the longest a mute with an end may last: a week. Longer is
// "until I turn it back on".
const maxMuteMinutes = 7 * 24 * 60

// Muted says whether alerts about a bookmark are held back now. A failed read
// counts as not muted: an alert sent when it should have waited is better than
// one lost.
func (s *MonitorStore) Muted(itemID int, now time.Time) bool {
	var until int64
	err := s.DB.QueryRow(`SELECT until FROM monitor_mutes WHERE item_id = ?`, itemID).Scan(&until)
	if err != nil {
		if err != sql.ErrNoRows {
			slog.Error("monitor: reading a mute", "item", itemID, "error", err)
		}
		return false
	}
	return until == 0 || until > now.Unix()
}

// SetMute holds back the alerts of a bookmark until the time given, or until it
// is turned back on when that is the zero time.
func (s *MonitorStore) SetMute(itemID int, until time.Time) error {
	_, err := s.DB.Exec(`INSERT INTO monitor_mutes (item_id, until) VALUES (?, ?)
		ON CONFLICT (item_id) DO UPDATE SET until = excluded.until`, itemID, unixOrZero(until))
	return err
}

// ClearMute lets the alerts of a bookmark through again.
func (s *MonitorStore) ClearMute(itemID int) error {
	_, err := s.DB.Exec(`DELETE FROM monitor_mutes WHERE item_id = ?`, itemID)
	return err
}

// muteEnd is when a mute ends: nil for one that lasts until it is turned off.
type muteEnd struct {
	until *time.Time
}

// Mutes is the bookmarks of an account that are muted now, with when each ends.
// The ones whose time has passed are dropped on the way.
func (s *MonitorStore) Mutes(userID int, now time.Time) (map[int]muteEnd, error) {
	const mine = ` item_id IN (SELECT id FROM items WHERE user_id = ?)`
	if _, err := s.DB.Exec(`DELETE FROM monitor_mutes WHERE until > 0 AND until <= ? AND`+mine, now.Unix(), userID); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(`SELECT item_id, until FROM monitor_mutes WHERE`+mine, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]muteEnd{}
	for rows.Next() {
		var id int
		var until int64
		if err := rows.Scan(&id, &until); err != nil {
			return nil, err
		}
		if until == 0 {
			out[id] = muteEnd{}
			continue
		}
		at := time.Unix(until, 0).UTC()
		out[id] = muteEnd{until: &at}
	}
	return out, rows.Err()
}

type muteRequest struct {
	ItemID int `json:"item_id"`
	// Minutes is how long to hold alerts back; 0 holds them until they are turned back on.
	Minutes int `json:"minutes"`
}

// SetMute answers POST /api/monitor/mute: hold back the alerts of one of the
// caller's bookmarks for a number of minutes, or until turned back on.
func (h *MonitorHandler) SetMute(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	var in muteRequest
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.ItemID <= 0 || in.Minutes < 0 || in.Minutes > maxMuteMinutes {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if !h.ownsItem(r, userID, in.ItemID) {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	var until time.Time
	if in.Minutes > 0 {
		until = time.Now().Add(time.Duration(in.Minutes) * time.Minute).UTC().Truncate(time.Second)
	}
	if err := h.store.SetMute(in.ItemID, until); err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	out := map[string]any{"muted": true, "muted_until": nil}
	if !until.IsZero() {
		out["muted_until"] = until
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(out)
}

// ClearMute answers DELETE /api/monitor/mute?item_id=: let the alerts of one of
// the caller's bookmarks through again.
func (h *MonitorHandler) ClearMute(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)
	id, err := strconv.Atoi(r.URL.Query().Get("item_id"))
	if err != nil || id <= 0 {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if !h.ownsItem(r, userID, id) {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	if err := h.store.ClearMute(id); err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"muted": false})
}

func (h *MonitorHandler) ownsItem(r *http.Request, userID, itemID int) bool {
	var one int
	return h.DB.QueryRowContext(r.Context(), `SELECT 1 FROM items WHERE id = ? AND user_id = ?`, itemID, userID).Scan(&one) == nil
}
