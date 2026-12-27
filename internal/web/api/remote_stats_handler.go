package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// RemoteStatsHandler serves the numbers of a Server Health widget that points
// at another server. The browser only names the widget; the address and the
// credential are read here, so the credential never travels to the page.
type RemoteStatsHandler struct {
	DB      *sql.DB
	secrets *WidgetSecrets
	// History is where the chart of each server is kept; nil where none is.
	History *HealthHistory
}

func NewRemoteStatsHandler(db *sql.DB) *RemoteStatsHandler {
	return &RemoteStatsHandler{DB: db, secrets: NewWidgetSecrets(db)}
}

// remoteSecretAgain is the reason given when a saved secret belongs to another
// server than the one it would be sent to.
const remoteSecretAgain = "secret_again"

// secretNameFor is the stored secret a configuration sends, "" when it sends none.
func secretNameFor(c remoteConfig) string {
	switch {
	case c.Source == remoteGlances:
		return "password"
	case c.Source == remoteCustom && c.HeaderName != "":
		return "header_value"
	}
	return ""
}

// storedFor is the saved secret a configuration of this widget would send; ok is
// false when there is one and it belongs to another server.
func (h *RemoteStatsHandler) storedFor(id int, c remoteConfig) (secret string, ok bool, err error) {
	saved, err := h.secrets.All(id)
	if err != nil {
		return "", false, err
	}
	s, has := saved[secretNameFor(c)]
	if has && !s.mayGoTo(c.URL) {
		return "", false, nil
	}
	return s.value, true, nil
}

type remoteReplyJSON struct {
	OK    bool         `json:"ok"`
	Error string       `json:"error,omitempty"`
	Stats *RemoteStats `json:"stats,omitempty"`
	// The last hour, when it was asked for, whether or not the server answers.
	History []healthPoint `json:"history,omitzero"`
}

func (h *RemoteStatsHandler) reply(w http.ResponseWriter, c remoteConfig, secret string, r *http.Request) {
	q := r.URL.Query()
	writeRemoteReply(w, h.read(r.Context(), c, secret, parseWant(q.Get("want")), q.Get("history") == "1"))
}

func (h *RemoteStatsHandler) read(ctx context.Context, c remoteConfig, secret string, want remoteWant, history bool) remoteReplyJSON {
	stats, err := readRemote(ctx, c, secret, want)
	out := remoteReplyJSON{OK: err == nil}
	if err != nil {
		out.Error = err.Error()
	} else {
		out.Stats = &stats
	}
	if h.History != nil && history {
		out.History = h.History.line(askOf(ctx, c, secret, remoteWant{}))
	}
	return out
}

func writeRemoteReply(w http.ResponseWriter, out remoteReplyJSON) { writeFresh(w, out) }

// writeFresh answers with a reading of this moment, which nothing may keep.
func writeFresh(w http.ResponseWriter, out any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(out)
}

// ownedConfig loads a widget the caller owns and reads its remote settings.
func (h *RemoteStatsHandler) ownedConfig(r *http.Request, id int) (remoteConfig, bool) {
	var content sql.NullString
	if h.DB.QueryRowContext(r.Context(),
		`SELECT content FROM items WHERE id = ? AND user_id = ? AND type = 'widget'`,
		id, middleware.GetUserIDFromContext(r)).Scan(&content) != nil {
		return remoteConfig{}, false
	}
	var c remoteConfig
	if json.Unmarshal([]byte(content.String), &c) != nil {
		return remoteConfig{}, false
	}
	return c, true
}

// GET /api/widget/{id}/remote-stats
func (h *RemoteStatsHandler) Get(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	c, ok := h.ownedConfig(r, id)
	if !ok {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	if !c.remote() {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	secret, ok, err := h.storedFor(id, c)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if !ok {
		writeRemoteReply(w, remoteReplyJSON{Error: remoteSecretAgain})
		return
	}
	h.reply(w, c, secret, r)
}

// POST /api/widget/remote-stats/test — try a configuration that may not be
// saved yet. A password typed in the form wins; otherwise the stored one of a
// widget the caller owns is used, so editing a field does not mean retyping it.
func (h *RemoteStatsHandler) Test(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	var in struct {
		ID       int          `json:"id"`
		Config   remoteConfig `json:"config"`
		Password string       `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if !in.Config.remote() {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	secret := in.Password
	if secret == "" && in.ID > 0 {
		if _, owned := h.ownedConfig(r, in.ID); owned {
			stored, ok, err := h.storedFor(in.ID, in.Config)
			if err != nil {
				http.Error(w, "general.db_error", http.StatusInternalServerError)
				return
			}
			if !ok {
				writeRemoteReply(w, remoteReplyJSON{Error: remoteSecretAgain})
				return
			}
			secret = stored
		}
	}
	h.reply(w, in.Config, secret, r)
}
