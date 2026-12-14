package web

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
)

// apiWidget puts an API widget with content on the board of owner, at 4,5 and
// 2×1, with secrets stored for address.
func apiWidget(t *testing.T, srv *Server, owner string, content map[string]any, secrets map[string]string, address string) int {
	t.Helper()
	blob, _ := json.Marshal(content)
	res, err := srv.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content)
		SELECT id, 'widget', 4, 5, 2, 1, ? FROM users WHERE username = ?`, string(blob), owner)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if len(secrets) > 0 {
		if err := api.NewWidgetSecrets(srv.DB).Apply(int(id), secrets, nil, address); err != nil {
			t.Fatal(err)
		}
	}
	return int(id)
}

// adguardPreset is an API widget as the AdGuard Home preset saved it.
func adguardPreset(base string) map[string]any {
	return map[string]any{
		"widgetId": "api", "preset": "adguard", "title": "DNS de casa", "baseUrl": base,
		"url": base + "/control/stats", "method": "GET",
		"headers":  map[string]string{"Authorization": "Basic {{key|base64}}"},
		"mappings": []map[string]string{{"label": "Queries", "path": "num_dns_queries"}},
	}
}

type savedWidget struct {
	x, y, w, h int
	content    map[string]any
	secrets    map[string][2]string // name → value, origin
}

func widgetRow(t *testing.T, db *sql.DB, id int) savedWidget {
	t.Helper()
	var s savedWidget
	var raw string
	if err := db.QueryRow(`SELECT x, y, w, h, content FROM items WHERE id = ?`, id).Scan(&s.x, &s.y, &s.w, &s.h, &raw); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(raw), &s.content); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(`SELECT name, value, COALESCE(origin, '') FROM widget_secrets WHERE item_id = ?`, id)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	s.secrets = map[string][2]string{}
	for rows.Next() {
		var n, v, o string
		if err := rows.Scan(&n, &v, &o); err != nil {
			t.Fatal(err)
		}
		s.secrets[n] = [2]string{v, o}
	}
	return s
}

func TestAnAdGuardPresetBecomesTheServiceWidget(t *testing.T) {
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := apiWidget(t, srv, "owner", adguardPreset("http://192.0.2.7:3000/"),
		map[string]string{"key": "admin:pa:ss"}, "http://192.0.2.7:3000/control/stats")

	w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", id), `{"service":"adguard"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("convert: %d %s", w.Code, w.Body.String())
	}
	got := widgetRow(t, srv.DB, id)
	if got.x != 4 || got.y != 5 || got.w != 2 || got.h != 1 {
		t.Errorf("it moved or changed size: %+v", got)
	}
	c := got.content
	if c["widgetId"] != "service" || c["service"] != "adguard" || c["url"] != "http://192.0.2.7:3000" ||
		c["title"] != "DNS de casa" || c["icon"] != "adguard-home" || c["mappings"] != nil || c["preset"] != nil {
		t.Errorf("content %v", c)
	}
	if len(got.secrets) != 1 || got.secrets["password"] != [2]string{"pa:ss", "http://192.0.2.7:3000"} {
		t.Errorf("the key should be the service's password, for the same server: %v", got.secrets)
	}
	if v, _ := c["values"].(map[string]any); v["username"] != "admin" {
		t.Errorf("the username should be the widget's own: %v", c["values"])
	}
	var reply struct{ Content string }
	if json.Unmarshal(w.Body.Bytes(), &reply) != nil || reply.Content == "" {
		t.Errorf("the reply carries the new content: %s", w.Body.String())
	}
}

// A preset saved before its address was kept apart has only the request's.
func TestAnOlderPresetKeepsItsServer(t *testing.T) {
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	old := adguardPreset("")
	old["url"] = "https://dns.example.lan/control/stats"
	delete(old, "baseUrl")
	id := apiWidget(t, srv, "owner", old, map[string]string{"key": "a:b"}, "https://dns.example.lan/control/stats")
	if w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", id), `{"service":"adguard"}`); w.Code != http.StatusOK {
		t.Fatalf("convert: %d %s", w.Code, w.Body.String())
	}
	got := widgetRow(t, srv.DB, id)
	if got.content["url"] != "https://dns.example.lan" || got.secrets["password"][0] != "b" {
		t.Errorf("%v %v", got.content, got.secrets)
	}
}

// A key typed for another server than the address beside it stays that
// server's: converting does not make it go anywhere new.
func TestAConvertedKeyStillOnlyGoesWhereItWasTypedFor(t *testing.T) {
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := apiWidget(t, srv, "owner", adguardPreset("http://198.51.100.9:3000"),
		map[string]string{"key": "a:b"}, "http://192.0.2.7:3000")
	if w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", id), `{"service":"adguard"}`); w.Code != http.StatusOK {
		t.Fatalf("convert: %d", w.Code)
	}
	if got := widgetRow(t, srv.DB, id); got.secrets["password"][1] != "http://192.0.2.7:3000" {
		t.Errorf("the key was bound again: %v", got.secrets)
	}
}

// A widget just added, its owner having picked the preset: the address typed,
// and none of what the API widget kept.
func TestANewWidgetBecomesTheServiceAtTheAddressTyped(t *testing.T) {
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := apiWidget(t, srv, "owner", map[string]any{"widgetId": "api", "preset": "", "url": "https://api.example.com/x"},
		map[string]string{"header.authorization": "Bearer t"}, "https://api.example.com")
	w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", id), `{"service":"adguard","url":"http://192.0.2.7:3000/"}`)
	if w.Code != http.StatusOK {
		t.Fatalf("convert: %d %s", w.Code, w.Body.String())
	}
	got := widgetRow(t, srv.DB, id)
	if got.content["url"] != "http://192.0.2.7:3000" || got.content["title"] != nil || len(got.secrets) != 0 {
		t.Errorf("%v %v", got.content, got.secrets)
	}

	// With no address yet, it waits for one in its settings.
	id = apiWidget(t, srv, "owner", map[string]any{"widgetId": "api"}, nil, "")
	if w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", id), `{"service":"adguard"}`); w.Code != http.StatusOK {
		t.Fatalf("convert with no address: %d %s", w.Code, w.Body.String())
	}
	if got := widgetRow(t, srv.DB, id); got.content["url"] != "" {
		t.Errorf("url %v", got.content["url"])
	}
}

func TestWhatIsNotConverted(t *testing.T) {
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	other := asMember(t, srv, "other", access.Homelab())
	viewer := asMember(t, srv, "viewer", access.Viewer())
	g := access.Homelab()
	g.BoardEdit = false
	readOnly := asMember(t, srv, "readonly", g)

	preset := apiWidget(t, srv, "owner", adguardPreset("http://192.0.2.7:3000"), map[string]string{"key": "a:b"}, "http://192.0.2.7:3000")
	before := widgetRow(t, srv.DB, preset)
	path := fmt.Sprintf("/api/widget/%d/service/convert", preset)
	for _, c := range []struct {
		name string
		call func(method, path, body string) *httptest.ResponseRecorder
		body string
		want int
	}{
		{"another account's widget", other, `{"service":"adguard"}`, http.StatusNotFound},
		{"a viewer", viewer, `{"service":"adguard"}`, http.StatusForbidden},
		{"an account that changes nothing on its board", readOnly, `{"service":"adguard"}`, http.StatusForbidden},
		{"a service that does not exist", owner, `{"service":"nope"}`, http.StatusBadRequest},
		{"a body that is not JSON", owner, `service=adguard`, http.StatusBadRequest},
	} {
		if w := c.call(http.MethodPost, path, c.body); w.Code != c.want {
			t.Errorf("%s: %d, want %d", c.name, w.Code, c.want)
		}
	}
	if after := widgetRow(t, srv.DB, preset); fmt.Sprint(after) != fmt.Sprint(before) {
		t.Errorf("a refused conversion changed the widget:\n%v\n%v", before, after)
	}

	// Only an API widget, and only to an address that can be one.
	notAPI := serviceWidget(t, srv, "owner", "http://192.0.2.7:3000", "")
	if w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", notAPI), `{"service":"adguard"}`); w.Code != http.StatusConflict {
		t.Errorf("a widget that is not an API widget: %d, want 409", w.Code)
	}
	fresh := apiWidget(t, srv, "owner", map[string]any{"widgetId": "api"}, nil, "")
	if w := owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/convert", fresh), `{"service":"adguard","url":"ftp://x"}`); w.Code != http.StatusBadRequest {
		t.Errorf("an address that is no service's: %d, want 400", w.Code)
	}
	if got := widgetRow(t, srv.DB, fresh); got.content["widgetId"] != "api" {
		t.Errorf("a refused address changed the widget: %v", got.content)
	}
}

// A sign-in saved as one "user:password" secret is taken apart at start, once,
// and the password stays for the server it was typed for.
func TestAServiceLoginSavedAsOneIsSplit(t *testing.T) {
	srv := newTestServer(t, true)
	asMember(t, srv, "owner", access.Homelab())
	id := apiWidget(t, srv, "owner", map[string]any{"widgetId": "service", "service": "adguard", "url": "http://192.0.2.7:3000",
		"values": map[string]string{"rows": "10"}},
		map[string]string{"credentials": "admin:pa:ss"}, "http://192.0.2.7:3000")

	for range 2 {
		if _, err := api.MigrateWidgetSecrets(srv.DB); err != nil {
			t.Fatal(err)
		}
		got := widgetRow(t, srv.DB, id)
		if len(got.secrets) != 1 || got.secrets["password"] != [2]string{"pa:ss", "http://192.0.2.7:3000"} {
			t.Fatalf("secrets %v", got.secrets)
		}
		if v, _ := got.content["values"].(map[string]any); v["username"] != "admin" || v["rows"] != "10" {
			t.Fatalf("values %v", got.content["values"])
		}
	}
}

// With no colon there is no telling a username from a password: it stays secret.
func TestASavedLoginWithNoColonStaysSecret(t *testing.T) {
	srv := newTestServer(t, true)
	asMember(t, srv, "owner", access.Homelab())
	id := apiWidget(t, srv, "owner", map[string]any{"widgetId": "service", "service": "adguard", "url": "http://192.0.2.7:3000"},
		map[string]string{"credentials": "only-a-token"}, "http://192.0.2.7:3000")
	if _, err := api.MigrateWidgetSecrets(srv.DB); err != nil {
		t.Fatal(err)
	}
	got := widgetRow(t, srv.DB, id)
	if len(got.secrets) != 1 || got.secrets["password"][0] != "only-a-token" {
		t.Fatalf("secrets %v", got.secrets)
	}
	if v, _ := got.content["values"].(map[string]any); v["username"] != nil {
		t.Fatalf("the secret reached the content: %v", got.content["values"])
	}
}
