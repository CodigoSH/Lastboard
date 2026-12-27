package api

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// The API widget keeps its credentials in the widget secret store, not in the
// widget's content, which every request for the board carries to the browser.
//
//   - The widget has one key, the secret "key". Its URL and its headers name it —
//     "Token {{key}}", "Basic {{key|base64}}", "apikey={{key|url}}" — and a
//     header written that way carries no secret, so it stays in the content.
//   - Every other header keeps its VALUE as the secret "header.<name>", and the
//     names are listed in the content's "secret_headers".

var keyTemplate = regexp.MustCompile(`\{\{key(?:\|(base64|url))?\}\}`)

// resolveKey puts the widget's key into a template.
func resolveKey(s, key string) string {
	return keyTemplate.ReplaceAllStringFunc(s, func(m string) string {
		switch keyTemplate.FindStringSubmatch(m)[1] {
		case "base64":
			return base64.StdEncoding.EncodeToString([]byte(key))
		case "url":
			return jsEncodeURIComponent(key)
		}
		return key
	})
}

// jsEncodeURIComponent escapes the way the browser's encodeURIComponent does,
// which is how a key has always been written into a URL.
func jsEncodeURIComponent(s string) string {
	e := strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
	for from, to := range map[string]string{"%21": "!", "%27": "'", "%28": "(", "%29": ")", "%2A": "*"} {
		e = strings.ReplaceAll(e, from, to)
	}
	return e
}

func headerSecretName(header string) string { return "header." + strings.ToLower(header) }

// WidgetAPIHandler runs the API widget's request for a widget the caller owns,
// reading the credentials on this side.
type WidgetAPIHandler struct {
	DB      *sql.DB
	secrets *WidgetSecrets
}

func NewWidgetAPIHandler(db *sql.DB) *WidgetAPIHandler {
	return &WidgetAPIHandler{DB: db, secrets: NewWidgetSecrets(db)}
}

// POST /api/widget/{id}/api-fetch — {"paths": [...], "history": true}. The
// address, method and headers come from the widget; history asks for the points
// of its chart too, when it keeps them.
func (h *WidgetAPIHandler) Fetch(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 32*1024)
	var in struct {
		Paths   []string `json:"paths"`
		History bool     `json:"history"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	var content sql.NullString
	if h.DB.QueryRowContext(r.Context(),
		`SELECT content FROM items WHERE id = ? AND user_id = ? AND type = 'widget'`,
		id, middleware.GetUserIDFromContext(r)).Scan(&content) != nil {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	c, ok := readAPIWidget(content.String)
	if !ok {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	reply, refused, err := h.read(r.Context(), id, c, in.Paths, in.History)
	switch {
	case err != nil:
		http.Error(w, "general.db_error", http.StatusInternalServerError)
	case refused != "":
		http.Error(w, refused, http.StatusBadRequest)
	default:
		writeJSON(w, reply)
	}
}

// read makes the widget's request and answers with the values at paths, and the
// points of its chart when they are asked for; refused is why it cannot be made.
func (h *WidgetAPIHandler) read(ctx context.Context, id int, c apiWidget, paths []string, history bool) (reply map[string]any, refused string, err error) {
	input, err := h.request(id, c)
	if errors.Is(err, errSecretAgain) {
		return map[string]any{"ok": false, "error": remoteSecretAgain}, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	input.Paths = paths
	reply, refused = runAPIFetch(ctx, input)
	if refused != "" {
		return nil, refused, nil
	}
	if c.historyPath() != "" {
		now := time.Now()
		h.keepPoint(ctx, id, c, reply, now)
		if history {
			// Without its chart the reading is still worth having.
			if points, err := h.history(ctx, id, c, now); err == nil {
				reply["history"] = points
			} else if ctx.Err() == nil {
				slog.Error("Failed to read a widget's history", "item", id, "error", err)
			}
		}
	}
	return reply, "", nil
}

// apiWidget is what the server reads of an API widget's content.
type apiWidget struct {
	WidgetID      string            `json:"widgetId"`
	URL           string            `json:"url"`
	Method        string            `json:"method"`
	Headers       map[string]string `json:"headers"`
	SecretHeaders []string          `json:"secret_headers"`
	apiWidgetView `json:"-"`
}

// apiWidgetView is what the widget draws, for the server to follow the figure
// of its chart.
type apiWidgetView struct {
	ViewMode  string     `json:"viewMode"`
	ArrayPath string     `json:"arrayPath"`
	Mappings  []apiField `json:"mappings"`
	Figures   []apiField `json:"figures"`
	Show      struct {
		History bool `json:"history"`
	} `json:"show"`
}

type apiField struct {
	Path string `json:"path"`
}

func readAPIWidget(content string) (c apiWidget, ok bool) {
	if json.Unmarshal([]byte(content), &c) != nil || c.WidgetID != "api" {
		return c, false
	}
	// Read apart: a view written oddly keeps no history, but its request, which
	// does not depend on it, is still made.
	if json.Unmarshal([]byte(content), &c.apiWidgetView) != nil {
		c.apiWidgetView = apiWidgetView{}
	}
	return c, true
}

// errSecretAgain: a credential of the widget was typed for another server.
var errSecretAgain = errors.New(remoteSecretAgain)

// request is what the widget asks of its service, with its credentials in it.
func (h *WidgetAPIHandler) request(id int, c apiWidget) (apiFetchInput, error) {
	secrets, err := h.secrets.All(id)
	if err != nil {
		return apiFetchInput{}, err
	}

	// Only the secrets this request carries have a say in where it may go.
	templated := keyTemplate.MatchString(c.URL)
	for _, value := range c.Headers {
		templated = templated || keyTemplate.MatchString(value)
	}
	var used []string
	if templated {
		used = append(used, "key")
	}
	for _, name := range c.SecretHeaders {
		used = append(used, headerSecretName(name))
	}
	for _, name := range used {
		if s, ok := secrets[name]; ok && !s.mayGoTo(c.URL) {
			return apiFetchInput{}, errSecretAgain
		}
	}

	key := secrets["key"].value
	headers := map[string]string{}
	for name, value := range c.Headers {
		headers[name] = resolveKey(value, key)
	}
	for _, name := range c.SecretHeaders {
		if s, ok := secrets[headerSecretName(name)]; ok {
			headers[name] = s.value
		}
	}
	return apiFetchInput{URL: resolveKey(c.URL, key), Method: c.Method, Headers: headers}, nil
}

// migrateWidgetContent moves the credentials out of a widget's content, whichever
// kind of widget it is, and says whether there was anything to move. It is the
// one definition of "content written the old way", used wherever content comes in.
func migrateWidgetContent(content string) (next string, secrets map[string]string, ok bool) {
	if next, secrets, ok = migrateAPIContent(content); ok {
		return next, secrets, true
	}
	return migrateDockerContent(content)
}

// execer is what a database and a transaction have in common.
// ctxExecer is a database or a transaction, for a write that ends with its request.
type ctxExecer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
}

type execer interface {
	Exec(query string, args ...any) (sql.Result, error)
}

// storeMovedSecrets writes the credentials taken out of a widget's content;
// they belong to the address that content has.
func storeMovedSecrets(db execer, itemID int, secrets map[string]string, content string) error {
	origin := originOf(widgetAddress(content))
	for name, value := range secrets {
		if _, err := db.Exec(`INSERT INTO widget_secrets (item_id, name, value, origin) VALUES (?, ?, ?, ?)
			ON CONFLICT (item_id, name) DO UPDATE SET value = excluded.value, origin = excluded.origin`,
			itemID, name, value, origin); err != nil {
			return err
		}
	}
	return nil
}

// MigrateWidgetSecrets moves the credentials of API and Docker widgets saved by an
// earlier version out of their content and into the secret store. It is safe to run on
// every start and after a restore: a widget with nothing left to move is left
// alone.
//
// What is found where, and what becomes of it:
//   - a preset widget has its key in "apiKey", and again inside its headers and
//     URL. The key becomes the secret "key" and each place it was written is
//     replaced by the template that names it; a header with no key in it (a
//     constant the preset sends) stays.
//   - any other widget has "headers" of name and value. A value that names the
//     key stays; every other one is treated as a secret: the name stays in the
//     content, the value moves.
func MigrateWidgetSecrets(db *sql.DB) (int, error) {
	rows, err := db.Query(`SELECT id, content FROM items WHERE type = 'widget'
		AND (content LIKE '%"api"%' OR content LIKE '%"docker"%')`)
	if err != nil {
		return 0, err
	}
	type row struct {
		id      int
		content string
	}
	var found []row
	for rows.Next() {
		var r row
		var c sql.NullString
		if err := rows.Scan(&r.id, &c); err != nil {
			rows.Close()
			return 0, err
		}
		r.content = c.String
		found = append(found, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return 0, err
	}
	rows.Close()

	migrated := 0
	for _, r := range found {
		next, secrets, ok := migrateWidgetContent(r.content)
		if !ok {
			continue
		}
		tx, err := db.Begin()
		if err != nil {
			return migrated, err
		}
		fail := func(err error) (int, error) { tx.Rollback(); return migrated, err }
		if err := storeMovedSecrets(tx, r.id, secrets, next); err != nil {
			return fail(err)
		}
		if _, err := tx.Exec(`UPDATE items SET content = ? WHERE id = ?`, next, r.id); err != nil {
			return fail(err)
		}
		if err := tx.Commit(); err != nil {
			return migrated, err
		}
		migrated++
	}
	if migrated > 0 {
		slog.Info("API widget credentials moved to the secret store", "widgets", migrated)
	}
	if err := bindWidgetSecrets(db); err != nil {
		return migrated, err
	}
	// After the binding: the password keeps the server its login was typed for.
	return migrated, splitServiceLogins(db)
}

// bindWidgetSecrets gives each secret saved before its server was kept the
// one its widget points at now. One that has been given any, even none, stays.
func bindWidgetSecrets(db *sql.DB) error {
	rows, err := db.Query(`SELECT DISTINCT i.id, i.content FROM widget_secrets s
		JOIN items i ON i.id = s.item_id WHERE s.origin IS NULL`)
	if err != nil {
		return err
	}
	defer rows.Close()
	found := map[int]string{}
	for rows.Next() {
		var id int
		var content sql.NullString
		if err := rows.Scan(&id, &content); err != nil {
			return err
		}
		found[id] = originOf(widgetAddress(content.String))
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()
	for id, origin := range found {
		if _, err := db.Exec(`UPDATE widget_secrets SET origin = ? WHERE item_id = ? AND origin IS NULL`, origin, id); err != nil {
			return err
		}
	}
	return nil
}

// migrateAPIContent is the pure half: the new content and the secrets that come
// out of one widget's old content. ok is false when there is nothing to do.
func migrateAPIContent(content string) (next string, secrets map[string]string, ok bool) {
	var m map[string]any
	if json.Unmarshal([]byte(content), &m) != nil || m["widgetId"] != "api" {
		return "", nil, false
	}
	apiKey, _ := m["apiKey"].(string)
	preset, _ := m["preset"].(string)
	headers, _ := m["headers"].(map[string]any)
	if apiKey == "" && (preset != "" || len(headers) == 0) {
		return "", nil, false
	}
	secrets = map[string]string{}

	if apiKey != "" {
		secrets["key"] = apiKey
		if u, _ := m["url"].(string); u != "" {
			// Only where a preset puts it, as the value of a query parameter.
			enc := jsEncodeURIComponent(apiKey)
			re := regexp.MustCompile(`=` + regexp.QuoteMeta(enc) + `(&|$)`)
			m["url"] = re.ReplaceAllString(u, "={{key|url}}$1")
		}
		delete(m, "apiKey")
	}

	if preset != "" {
		// Constants stay; the key, in any of its forms, becomes a template.
		out := map[string]any{}
		for name, v := range headers {
			s, _ := v.(string)
			if apiKey != "" {
				s = strings.ReplaceAll(s, base64.StdEncoding.EncodeToString([]byte(apiKey)), "{{key|base64}}")
				s = strings.ReplaceAll(s, apiKey, "{{key}}")
			}
			out[name] = s
		}
		if len(out) > 0 {
			m["headers"] = out
		}
	} else if len(headers) > 0 {
		templated := map[string]any{}
		names := []string{}
		existing, _ := m["secret_headers"].([]any)
		seen := map[string]bool{}
		for _, n := range existing {
			if s, _ := n.(string); s != "" && !seen[strings.ToLower(s)] {
				seen[strings.ToLower(s)] = true
				names = append(names, s)
			}
		}
		for name, v := range headers {
			value, _ := v.(string)
			if keyTemplate.MatchString(value) {
				templated[name] = value
				continue
			}
			if !secretName.MatchString(headerSecretName(name)) {
				continue // not a header name anything would send
			}
			if value != "" {
				secrets[headerSecretName(name)] = value
			}
			if !seen[strings.ToLower(name)] {
				seen[strings.ToLower(name)] = true
				names = append(names, name)
			}
		}
		if apiKey == "" && len(templated) == len(headers) {
			return "", nil, false // every header names the key: nothing to move
		}
		sort.Strings(names)
		if len(names) > 0 {
			m["secret_headers"] = names
		}
		if len(templated) > 0 {
			m["headers"] = templated
		} else {
			delete(m, "headers")
		}
	}

	b, err := json.Marshal(m)
	if err != nil {
		return "", nil, false
	}
	return string(b), secrets, true
}

// dockerSecretName is where a Docker host's agent token is kept: one secret per
// host, named after the host's id (which the widget generates as "h_" and six
// letters or digits).
func dockerSecretName(hostID string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(hostID) {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' || r == '_' || r == '.' || r == '-' {
			b.WriteRune(r)
		} else {
			b.WriteRune('-')
		}
	}
	name := "docker." + b.String()
	if len(name) > 64 {
		name = name[:64]
	}
	return name
}

// migrateDockerContent moves the agent token of each host out of a Docker
// widget's content. Anything else about the hosts stays where it is.
func migrateDockerContent(content string) (next string, secrets map[string]string, ok bool) {
	var m map[string]any
	if json.Unmarshal([]byte(content), &m) != nil || m["widgetId"] != "docker" {
		return "", nil, false
	}
	hosts, _ := m["hosts"].([]any)
	secrets = map[string]string{}
	changed := false
	for _, h := range hosts {
		host, _ := h.(map[string]any)
		if host == nil {
			continue
		}
		if _, has := host["token"]; !has {
			continue
		}
		token, _ := host["token"].(string)
		id, _ := host["id"].(string)
		if token != "" && id != "" {
			secrets[dockerSecretName(id)] = token
		}
		delete(host, "token")
		changed = true
	}
	if !changed {
		return "", nil, false
	}
	b, err := json.Marshal(m)
	if err != nil {
		return "", nil, false
	}
	return string(b), secrets, true
}
