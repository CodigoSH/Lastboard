package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// An API widget made with a preset for a service that has its own widget can
// become that widget. It is offered, never done on its own: the owner chose
// what the API widget shows, and only they decide to trade it.
//
// presetServices is each such preset: the service it becomes, and the name the
// preset's key ("user:password" for AdGuard Home) takes there.
var presetServices = map[string]struct{ service, secret string }{
	"adguard": {service: "adguard", secret: "credentials"},
}

// POST /api/widget/{id}/service/convert — {"service": "adguard", "url": "…"}.
//
// An API widget saved with that service's preset keeps its address, its key
// (with the server it was typed for), its place, its size and its title. One
// that was not, a widget just added whose owner picked the preset, becomes the
// service at the address sent, with no secret: whatever it kept was for the
// API widget's own requests.
func (h *ServiceWidgetHandler) Convert(w http.ResponseWriter, r *http.Request) {
	if a, ok := accountFrom(r); !ok || !a.Allows(access.BoardEdit) {
		http.Error(w, "error.forbidden", http.StatusForbidden)
		return
	}
	id, ok := widgetID(r)
	if !ok {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var in struct {
		Service string `json:"service"`
		URL     string `json:"url"`
	}
	if json.NewDecoder(r.Body).Decode(&in) != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	adapter, known := services.Get(in.Service)
	if !known {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	// The write does not hang on the page: a reload mid-way must not cut it.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
	defer cancel()
	tx, err := h.DB.BeginTx(ctx, nil)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	var raw sql.NullString
	if tx.QueryRowContext(ctx, `SELECT content FROM items WHERE id = ? AND user_id = ? AND type = 'widget'`,
		id, middleware.GetUserIDFromContext(r)).Scan(&raw) != nil {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	var old map[string]any
	if json.Unmarshal([]byte(raw.String), &old) != nil || old["widgetId"] != "api" {
		// Only an API widget becomes a service; anything else stays as it is.
		http.Error(w, "general.invalid_input", http.StatusConflict)
		return
	}
	text := func(key string) string { s, _ := old[key].(string); return s }

	preset, fromPreset := presetServices[text("preset")]
	fromPreset = fromPreset && preset.service == in.Service
	address := in.URL
	if fromPreset {
		// The address the owner typed; a widget saved before it was kept apart
		// has only the request's, whose server is the same.
		if address = text("baseUrl"); strings.TrimSpace(address) == "" {
			address = originOf(text("url"))
		}
	}
	if strings.TrimSpace(address) != "" {
		if address, err = services.Base(address); err != nil {
			http.Error(w, "widget.service.invalid_url_title", http.StatusBadRequest)
			return
		}
	}

	next := map[string]any{
		"widgetId": "service", "service": in.Service, "url": address,
		"values": map[string]string{}, "show": map[string]bool{},
		"icon": adapter.Schema().Icon,
	}
	if t := text("title"); t != "" {
		next["title"] = t
	}
	if i := text("icon"); i != "" {
		next["icon"] = i
	}
	blob, _ := json.Marshal(next)
	content := string(blob)

	// What the API widget kept goes; a preset's key stays as the service's
	// secret, as it was: the same value for the same server.
	keep := ""
	if fromPreset {
		keep = "key"
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM widget_secrets WHERE item_id = ? AND name <> ?`, id, keep); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if fromPreset {
		if _, err := tx.ExecContext(ctx, `UPDATE widget_secrets SET name = ? WHERE item_id = ? AND name = 'key'`, preset.secret, id); err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE items SET content = ? WHERE id = ?`, content, id); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	// AdGuard Home's preset kept "user:password" in one box; the widget has two.
	if content, err = splitServiceLogin(tx, id, content); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if err := tx.Commit(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"content": content})
}
