package web

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// Who is at home and whether it is locked are not for the guests of a board,
// even when its owner put them on the tile, unless that is what they want.
func TestAGuestIsNotToldWhoIsHome(t *testing.T) {
	r := newSharedRig(t)
	home := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("Authorization") != "Bearer house-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch q.URL.Path {
		case "/api/config":
			io.WriteString(w, `{"version":"2026.12.3","state":"RUNNING","time_zone":"UTC"}`)
		case "/api/states":
			io.WriteString(w, `[{"entity_id":"light.hall","state":"on","attributes":{"friendly_name":"Hall light"}},
				{"entity_id":"person.ana","state":"home","attributes":{"friendly_name":"Someone"}},
				{"entity_id":"lock.front","state":"unlocked","attributes":{"friendly_name":"Front lock"}},
				{"entity_id":"alarm_control_panel.house","state":"disarmed","attributes":{"friendly_name":"House alarm"}}]`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer home.Close()
	private := []string{"Someone", "Front lock", "House alarm", "person.ana", "lock.front"}
	chosen := `{"order":["light.hall","person.ana","lock.front","alarm_control_panel.house"]}`
	save := func(view string, show map[string]bool) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "homeassistant", "url": home.URL, "show": show,
			"values": map[string]string{"view": view, "entities": chosen}})
		r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	}
	save("entities", nil)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"key": "house-token"}, nil, home.URL); err != nil {
		t.Fatal(err)
	}
	r.share(r.anaID, true, map[int]bool{itService: true})

	for _, view := range []string{"entities", "home", "rooms", "alerts"} {
		save(view, nil)
		// Its owner looks first: what is kept of their reading is not the guest's.
		owner := r.get(r.admin, fmt.Sprintf("/api/widget/%d/service", itService))
		if view != "alerts" && !strings.Contains(owner, "Front lock") {
			t.Fatalf("%s, its owner: %s", view, owner)
		}
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || (view != "alerts" && !strings.Contains(body, "Hall light")) {
			t.Fatalf("%s, a guest: %d %s", view, code, body)
		}
		without(t, body, append(private, home.URL, "house-token")...)
	}
	save("entities", map[string]bool{"guests": true})
	if _, body := r.widget(r.ana, itService, `{}`); !strings.Contains(body, "Front lock") || !strings.Contains(body, "Someone") {
		t.Errorf("its owner wants them told: %s", body)
	}
}

// The photos of a house, its albums and the names of who lives there are not for
// the guests of a board unless its owner says so; and then they come without the
// key, or a word of where they are.
func TestAGuestIsNotShownThePhotos(t *testing.T) {
	r := newSharedRig(t)
	photos := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("X-Api-Key") != "photo-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch q.URL.Path {
		case "/api/server/version":
			io.WriteString(w, `{"major":4,"minor":0,"patch":1}`)
		case "/api/api-keys/me":
			io.WriteString(w, `{"permissions":["asset.read","asset.view","album.read"]}`)
		case "/api/search/metadata":
			io.WriteString(w, `{"assets":{"items":[{"id":"p1","originalFileName":"Ana at home.jpg","thumbhash":"x","visibility":"timeline","localDateTime":"2026-12-28T10:00:00.000Z"}]}}`)
		case "/api/albums":
			io.WriteString(w, `[{"id":"a1","albumName":"Our wedding","assetCount":3,"albumThumbnailAssetId":"p1"}]`)
		case "/api/assets/p1/thumbnail":
			io.WriteString(w, "RIFF\x00\x00\x00\x00WEBPVP8 ")
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer photos.Close()
	save := func(view string, show map[string]bool) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "immich", "url": photos.URL, "show": show, "values": map[string]string{"view": view}})
		r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	}
	save("photos", nil)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"key": "photo-key"}, nil, photos.URL); err != nil {
		t.Fatal(err)
	}
	r.share(r.anaID, true, map[int]bool{itService: true})
	for view, name := range map[string]string{"photos": "Ana at home", "albums": "Our wedding"} {
		save(view, nil)
		// Its owner looks first: what is kept of their reading is not the guest's.
		if owner := r.get(r.admin, fmt.Sprintf("/api/widget/%d/service", itService)); !strings.Contains(owner, name) {
			t.Fatalf("%s, its owner: %s", view, owner)
		}
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || !strings.Contains(body, "widget.service.immich.guest") {
			t.Fatalf("%s, a guest: %d %s", view, code, body)
		}
		without(t, body, name, "/api/service/picture/", photos.URL, "photo-key")

		save(view, map[string]bool{"guests": true})
		_, body = r.widget(r.ana, itService, `{}`)
		without(t, body, photos.URL, "photo-key", "p1")
		at := strings.Index(body, "/api/service/picture/")
		if at < 0 || !strings.Contains(body, name) {
			t.Fatalf("%s, a guest who may: %s", view, body)
		}
		if w := r.ana("GET", body[at:at+strings.IndexByte(body[at:], '"')], ""); w.Code != 200 || w.Header().Get("Content-Type") != "image/webp" {
			t.Errorf("%s, a guest's photo: %d %v", view, w.Code, w.Header())
		}
	}
}

// What is visited from a house and by which device is not for the guests of a
// board unless its owner says so; the figures are.
func TestAGuestIsNotToldWhatIsVisited(t *testing.T) {
	r := newSharedRig(t)
	hole := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.URL.Path != "/api/auth" && q.Header.Get("X-FTL-SID") != "a-session" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		io.WriteString(w, map[string]string{
			"/api/auth":              `{"session":{"valid":true,"sid":"a-session"}}`,
			"/api/dns/blocking":      `{"blocking":"enabled","timer":null}`,
			"/api/stats/summary":     `{"queries":{"total":4321},"gravity":{"domains_being_blocked":98765}}`,
			"/api/stats/top_domains": `{"domains":[{"domain":"private.example","count":3}],"total_queries":9}`,
			"/api/stats/top_clients": `{"clients":[{"name":"anas-phone","ip":"192.168.1.44","count":3}],"total_queries":9}`,
			"/api/lists":             `{"lists":[{"address":"https://lists.example/a.txt","comment":"For the kids","enabled":true,"type":"block","number":3,"status":1}]}`,
			"/api/info/messages":     `{"messages":[{"type":"RATE_LIMIT","plain":"Rate-limiting anas-phone for at least 5 seconds","timestamp":1798400000}]}`,
		}[q.URL.Path])
		if q.URL.Path == "/api/history" || strings.HasPrefix(q.URL.Path, "/api/info/v") || q.URL.Path == "/api/info/system" {
			io.WriteString(w, `{}`)
		}
	}))
	defer hole.Close()
	save := func(view string, show map[string]bool) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "pihole", "url": hole.URL, "show": show, "values": map[string]string{"view": view}})
		r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	}
	save("summary", nil)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"password": "dns-password"}, nil, hole.URL); err != nil {
		t.Fatal(err)
	}
	r.share(r.anaID, true, map[int]bool{itService: true})
	private := map[string][]string{"summary": {"private.example", "anas-phone"}, "server": {"For the kids", "anas-phone"}}
	for view, names := range private {
		save(view, nil)
		owner := r.get(r.admin, fmt.Sprintf("/api/widget/%d/service", itService))
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || !strings.Contains(body, "98765") {
			t.Fatalf("%s, a guest: %d %s", view, code, body)
		}
		without(t, body, append(names, hole.URL, "dns-password", "a-session", `"actions":["`)...)
		save(view, map[string]bool{"guests": true})
		_, body = r.widget(r.ana, itService, `{}`)
		without(t, body, hole.URL, "dns-password", "a-session")
		for _, name := range names {
			if !strings.Contains(owner, name) || !strings.Contains(body, name) {
				t.Errorf("%s: %q is for its owner, and for a guest who may: %s %s", view, name, owner, body)
			}
		}
	}
}

// What is downloaded in a house and what it lacks is not for the guests of a
// board unless its owner says so; what is coming is.
func TestAGuestIsNotToldWhatIsDownloaded(t *testing.T) {
	r := newSharedRig(t)
	today := time.Now().UTC().Format("2006-01-02T15:04:05Z")
	arr := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("X-Api-Key") != "the-key" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		series := func(name string) string { return `"series":{"id":1,"title":"` + name + `"}` }
		io.WriteString(w, map[string]string{
			"/api/v3/system/status":  `{"appName":"Sonarr","version":"4.0.20"}`,
			"/api/v3/queue":          `{"records":[{"id":1,"title":"x","status":"downloading",` + series("Private Series") + `}]}`,
			"/api/v3/health":         `[{"source":"x","type":"error","message":"Private warning"}]`,
			"/api/v3/calendar":       `[{"id":2,"title":"One","hasFile":true,"airDateUtc":"` + today + `",` + series("Coming Series") + `}]`,
			"/api/v3/wanted/missing": `{"totalRecords":4321,"records":[{"id":3,"title":"Two",` + series("Private Lack") + `}]}`,
			"/api/v3/history":        `{"records":[{"date":"` + today + `",` + series("Private Import") + `}]}`,
			"/api/v3/series":         `[]`,
			"/api/v3/rootfolder":     `[]`,
		}[strings.TrimSuffix(q.URL.Path, "/")])
	}))
	defer arr.Close()
	save := func(view string, show map[string]bool) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "sonarr", "url": arr.URL, "show": show, "values": map[string]string{"view": view, "covers": "recent"}})
		r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	}
	save("summary", nil)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"key": "the-key"}, nil, arr.URL); err != nil {
		t.Fatal(err)
	}
	r.share(r.anaID, true, map[int]bool{itService: true})
	for view, x := range map[string]struct{ public, private string }{
		"summary": {"Coming Series", "Private Series"}, "next": {"Coming Series", "arr.downloaded"},
		"queue": {`"notice"`, "Private Series"}, "missing": {`"notice"`, "Private Lack"}, "covers": {`"notice"`, "Private Import"},
	} {
		save(view, nil)
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || !strings.Contains(body, x.public) {
			t.Fatalf("%s, a guest: %d %s", view, code, body)
		}
		without(t, body, "Private", "arr.downloaded", arr.URL, "the-key", `"act"`, `"actions":["`)
		save(view, map[string]bool{"guests": true})
		_, body = r.widget(r.ana, itService, `{}`)
		without(t, body, arr.URL, "the-key", `"act"`, `"actions":["`)
		if !strings.Contains(body, x.private) {
			t.Errorf("%s: %q is for a guest who may: %s", view, x.private, body)
		}
	}
}

// A guest has nothing to press, whatever a service offers in its rows; its owner
// still has it after the guest looked.
func TestAGuestHasNoButtonsInTheRows(t *testing.T) {
	r := newSharedRig(t)
	echo := newEchoServer(t)
	content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": servicetest.ID, "url": echo.URL})
	r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	r.share(r.anaID, true, map[int]bool{itService: true})
	for range 2 {
		if own := r.get(r.admin, fmt.Sprintf("/api/widget/%d/service", itService)); !strings.Contains(own, "lamp-1") {
			t.Fatalf("its owner: %s", own)
		}
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || !strings.Contains(body, "Lamp") {
			t.Fatalf("a guest: %d %s", code, body)
		}
		without(t, body, "lamp-1", `"act"`)
	}
}

// Nor are the names of what somebody downloads and shares.
func TestAGuestIsNotToldWhichTorrents(t *testing.T) {
	r := newSharedRig(t)
	qb := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("Authorization") != "Bearer the-key" {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		io.WriteString(w, map[string]string{
			"/api/v2/app/version": "v5.3.2",
			"/api/v2/log/main":    `[{"message":"Torrent: \"Private Loss\". Reason: \"x error: Private reason\""}]`,
			"/api/v2/sync/maindata": `{"categories":{"Private category":{}},"server_state":{"dl_info_speed":44040192,"connection_status":"connected","session_state":false},"torrents":{
				"a":{"name":"Private Loss","state":"error"},
				"b":{"name":"Private Download","state":"downloading","dlspeed":44040192,"eta":60},
				"c":{"name":"Private Share","state":"uploading","progress":1,"upspeed":2097152}}}`,
		}[q.URL.Path])
	}))
	defer qb.Close()
	save := func(view string, show map[string]bool) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "qbittorrent", "url": qb.URL, "show": show, "values": map[string]string{"view": view}})
		r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	}
	save("summary", nil)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"key": "the-key"}, nil, qb.URL); err != nil {
		t.Fatal(err)
	}
	r.share(r.anaID, true, map[int]bool{itService: true})
	for view, x := range map[string]struct{ public, private string }{
		"summary": {`"value":42`, "Private Loss"}, "downloads": {`"notice"`, "Private reason"}, "sharing": {`"notice"`, "Private Share"},
	} {
		save(view, nil)
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || !strings.Contains(body, x.public) {
			t.Fatalf("%s, a guest: %d %s", view, code, body)
		}
		without(t, body, "Private", qb.URL, "the-key", `"act"`, `"actions":["`, `"facts"`, `"tone":"warn"`)
		save(view, map[string]bool{"guests": true})
		_, body = r.widget(r.ana, itService, `{}`)
		without(t, body, "Private category", qb.URL, "the-key", `"act"`, `"actions":["`)
		if !strings.Contains(body, x.private) {
			t.Errorf("%s: %q is for a guest who may: %s", view, x.private, body)
		}
	}
}
