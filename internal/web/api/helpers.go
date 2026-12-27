package api

import (
	"database/sql"
	"encoding/json"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"html"
	"log/slog"
	"net/http"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// isAdminUser checks whether the currently authenticated user is the first admin
// (the first user with role='admin' by ID). Single source of truth for all handlers.
func isAdminUser(db *sql.DB, r *http.Request) bool {
	// The middleware already resolved the account behind the session.
	return isFirstAdmin(db, middleware.GetUserIDFromContext(r))
}

// isFirstAdmin reports whether userID is the first admin (lowest ID with role='admin').
func isFirstAdmin(db *sql.DB, userID int) bool {
	var firstAdminID int
	err := db.QueryRow("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").Scan(&firstAdminID)
	return err == nil && userID > 0 && userID == firstAdminID
}

// invalidateSession expires the session and CSRF cookies, forcing the client to re-login.
// Flags must mirror those used at login (auth.go) so browsers accept the deletion cookie.
func invalidateSession(w http.ResponseWriter, r *http.Request) {
	expired := time.Now().Add(-1 * time.Hour)
	secure := util.IsSecureRequest(r)
	http.SetCookie(w, &http.Cookie{
		Name:     "session_token",
		Value:    "",
		Path:     "/",
		Expires:  expired,
		HttpOnly: true,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	http.SetCookie(w, &http.Cookie{
		Name:     "csrf_token",
		Value:    "",
		Path:     "/",
		Expires:  expired,
		HttpOnly: false,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
}

// iconURL builds the CDN URL for a dashboard icon name.
func iconURL(name string) string {
	return "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/webp/" + name + ".webp"
}

// bookmarkContent builds the JSON content of a bookmark. The URL must live
// inside the content (the frontend reads it from there); the `url` column is
// kept in sync only for compatibility with older exports.
func bookmarkContent(label, url, icon string) string {
	payload, _ := json.Marshal(map[string]any{
		"label":        label,
		"url":          url,
		"icon":         iconURL(icon),
		"iconName":     icon,
		"openInNewTab": true,
	})
	return string(payload)
}

// seedBookmark is one starter bookmark, either loose on the grid or inside a section.
type seedBookmark struct {
	x, y  int
	icon  string
	label string
	url   string
}

// seedWelcome and seedNotes write the two starter tiles in a language. Blank
// lines render as <br><br> (see MarkdownParser), which eats a lot of the 4x2
// tile, so the copy stays on single lines and fits without scrolling. An account
// that may not change its board is not sent to edit mode, which it has not got.
func seedWelcome(t func(string) string, canEdit bool) string {
	what := t(alerttext.KeySeedWelcomeEdit)
	if !canEdit {
		what = t(alerttext.KeySeedWelcomeView)
	}
	return "# " + t(alerttext.KeySeedWelcome) + " 👋\n" + what + "\n" +
		"[" + t(alerttext.KeySeedDocs) + " →](https://codigosh.com/docs/lastboard/)"
}

func seedNotes(t func(string) string, canEdit bool) string {
	lines := []string{alerttext.KeySeedNotesOpen, alerttext.KeySeedNotesDrag, alerttext.KeySeedNotesAdd}
	if !canEdit {
		lines = []string{alerttext.KeySeedNotesClick, alerttext.KeySeedNotesSearch}
	}
	out := "<div><b>" + html.EscapeString(t(alerttext.KeySeedNotes)) + "</b> ✍️</div><div><br></div>"
	for _, key := range lines {
		out += "<div>• " + html.EscapeString(t(key)) + "</div>"
	}
	return out
}

// SeedDefaultItems inserts the default dashboard items for a new user.
//
// This is the starter board of a new install and of a new account: one board
// with the basics, little enough to make it one's own. The demo has its own,
// fuller dashboards (web/src/config/defaults.ts). Keep the widget sizes in sync
// with web/src/widgets/registry.ts — a stale seed is how new installs ended up
// with a 2x1 telemetry widget.
//
// canEdit is whether the account may change its board; it decides what the
// welcome and the notes say. They are written in lang, the account's language.
//
// Items are inserted with a NULL dashboard_id on purpose: they are adopted by
// the user's default dashboard the first time the dashboard list is requested.
func SeedDefaultItems(tx *sql.Tx, userID int, canEdit bool, texts *alerttext.Catalog, lang string) error {
	word := func(key string) string { return texts.Text(lang, key) }
	welcome, notes := seedWelcome(word, canEdit), seedNotes(word, canEdit)

	// ── Widgets (row 1-2) ────────────────────────────────────────────────
	widgets := []struct {
		x, y, w, h int
		content    string
	}{
		{1, 1, 4, 2, `{"widgetId":"markdown","text":` + jsonString(welcome) + `}`},
		{5, 1, 3, 2, `{"widgetId":"weather","city":"Madrid","latitude":40.4168,"longitude":-3.7038,"unit":"celsius","showForecast":true,"forecastDays":6}`},
		{8, 1, 2, 2, `{"widgetId":"notepad","text":` + jsonString(notes) + `}`},
		{10, 1, 2, 1, `{"widgetId":"clock","city":"Madrid","timezone":"Europe/Madrid","hour12":false,"showDate":true,"showSeconds":true,"showCity":true}`},
		{10, 2, 3, 1, `{"widgetId":"telemetry","interval":5000}`},
	}
	for _, wgt := range widgets {
		if _, err := tx.Exec(
			`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'widget', ?, ?, ?, ?, ?)`,
			userID, wgt.x, wgt.y, wgt.w, wgt.h, wgt.content); err != nil {
			return err
		}
	}

	// ── Sections with their bookmarks (row 3) ────────────────────────────
	sections := []struct {
		x, y, w, h int
		title      string
		bookmarks  []seedBookmark
	}{
		{1, 3, 6, 1, "Self-Hosted Apps", []seedBookmark{
			{1, 1, "jellyfin", "Jellyfin", "https://jellyfin.org"},
			{2, 1, "nextcloud", "Nextcloud", "https://nextcloud.com"},
			{3, 1, "immich", "Immich", "https://immich.app"},
			{4, 1, "vaultwarden", "Vaultwarden", "https://github.com/dani-garcia/vaultwarden"},
			{5, 1, "home-assistant", "Home Assistant", "https://www.home-assistant.io"},
			{6, 1, "pi-hole", "Pi-hole", "https://pi-hole.net"},
		}},
	}
	for _, sec := range sections {
		res, err := tx.Exec(
			`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'section', ?, ?, ?, ?, ?)`,
			userID, sec.x, sec.y, sec.w, sec.h, `{"title":`+jsonString(sec.title)+`}`)
		if err != nil {
			return err
		}
		sectionID, err := res.LastInsertId()
		if err != nil {
			return err
		}
		for _, b := range sec.bookmarks {
			if _, err := tx.Exec(
				`INSERT INTO items (user_id, parent_id, type, x, y, w, h, content, url) VALUES (?, ?, 'bookmark', ?, ?, 1, 1, ?, ?)`,
				userID, sectionID, b.x, b.y, bookmarkContent(b.label, b.url, b.icon), b.url); err != nil {
				return err
			}
		}
	}

	// ── Loose bookmarks (no section) ─────────────────────────────────────
	loose := []seedBookmark{
		{12, 1, "github", "GitHub", "https://github.com"},
		{7, 3, "google", "Google", "https://google.com"},
		{8, 3, "youtube", "YouTube", "https://youtube.com"},
		{9, 3, "gmail", "Gmail", "https://mail.google.com"},
		{10, 3, "cloudflare", "Cloudflare", "https://dash.cloudflare.com"},
		{11, 3, "wikipedia", "Wikipedia", "https://www.wikipedia.org"},
		{12, 3, "reddit", "Reddit", "https://www.reddit.com"},
	}
	for _, b := range loose {
		if _, err := tx.Exec(
			`INSERT INTO items (user_id, type, x, y, w, h, content, url) VALUES (?, 'bookmark', ?, ?, 1, 1, ?, ?)`,
			userID, b.x, b.y, bookmarkContent(b.label, b.url, b.icon), b.url); err != nil {
			return err
		}
	}

	return nil
}

// jsonString quotes and escapes s so it can be embedded in a JSON literal.
func jsonString(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

// writeJSON answers 200 with v as JSON.
func writeJSON(w http.ResponseWriter, v any) { writeJSONStatus(w, http.StatusOK, v) }

// writeJSONStatus answers with a status and v as JSON. The content type is set
// before the status is written: a header set after WriteHeader is never sent.
func writeJSONStatus(w http.ResponseWriter, status int, v any) {
	body, err := json.Marshal(v)
	if err != nil {
		slog.Error("An answer could not be written", "error", err)
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	w.Write(append(body, '\n'))
}
