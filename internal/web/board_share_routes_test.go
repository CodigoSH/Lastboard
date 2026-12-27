package web

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
)

type caller = func(method, path, body string) *httptest.ResponseRecorder

// sharedRig is an administrator's board with one of each thing on it, and two
// members who may do next to nothing by themselves.
type sharedRig struct {
	*testing.T
	srv             *Server
	admin, ana, eve caller
	anaID, eveID    int
	lan             *httptest.Server

	mu         sync.Mutex
	containers []string
	machines   []int
}

const (
	itBookmark = 100 + iota
	itSecret
	itSection
	itInside
	itNote
	itDocker
	itProxmox
	itAPI
	itMonitor
	itHealth
	itService
)

func newSharedRig(t *testing.T) *sharedRig {
	r := &sharedRig{T: t, srv: newTestServer(t, true), containers: []string{"web", "hidden-box"}, machines: []int{101, 102}}
	r.admin = adminOf(t, r.srv)
	g := access.Viewer()
	// Free to change their own board, and still not this one.
	g.WatchStatus, g.BoardEdit = false, true
	r.ana, r.eve = asMember(t, r.srv, "ana", g), asMember(t, r.srv, "eve", g)
	r.anaID, r.eveID = idOf(t, r.srv, "ana"), idOf(t, r.srv, "eve")

	r.lan = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		r.mu.Lock()
		defer r.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		switch p := q.URL.Path; {
		case p == "/containers/json":
			list := []map[string]any{}
			for _, n := range r.containers {
				list = append(list, map[string]any{"Id": "id" + n + "0000000000", "Names": []string{"/" + n}, "Image": "registry.lan/" + n,
					"State": "running", "Status": "Up 2 hours", "Labels": map[string]string{"homepage.href": "http://label.lan"}})
			}
			json.NewEncoder(w).Encode(list)
		case strings.HasSuffix(p, "/stats"):
			io.WriteString(w, `{"cpu_stats":{"cpu_usage":{"total_usage":200},"system_cpu_usage":2000,"online_cpus":1},
				"precpu_stats":{"cpu_usage":{"total_usage":100},"system_cpu_usage":1000},"memory_stats":{"usage":5,"limit":10}}`)
		case p == "/info":
			io.WriteString(w, `{"NCPU":4,"MemTotal":1000}`)
		case p == "/api2/json/cluster/resources":
			list := []map[string]any{{"type": "node", "node": "pve", "status": "online"}, {"type": "storage", "node": "pve", "storage": "store-secret"}}
			for _, id := range r.machines {
				list = append(list, map[string]any{"type": "lxc", "node": "pve", "vmid": id, "name": fmt.Sprintf("ct%d", id), "status": "running"})
			}
			json.NewEncoder(w).Encode(map[string]any{"data": list})
		case strings.HasPrefix(p, "/api2/json/"):
			io.WriteString(w, `{"data":null}`)
		case p == "/figures":
			io.WriteString(w, `{"shown":7,"other":"not on the tile"}`)
		default:
			io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(r.lan.Close)

	r.exec(`INSERT INTO dashboards (id, user_id, name, position) SELECT 50, id, 'Family', 5 FROM users WHERE role = 'admin'`)
	put := func(id int, kind string, parent any, content map[string]any) {
		text, _ := json.Marshal(content)
		r.exec(`INSERT INTO items (id, user_id, dashboard_id, parent_id, type, x, y, w, h, content)
			SELECT ?, id, 50, ?, ?, 1, 1, 1, 1, ? FROM users WHERE role = 'admin'`, id, parent, kind, string(text))
	}
	put(itBookmark, "bookmark", nil, map[string]any{"label": "Photos", "url": r.lan.URL, "statusCheck": true, "okCodes": "200",
		"docker": map[string]any{"host": "h1", "name": "web"}, "icon": "/api/icons/photos"})
	put(itSecret, "bookmark", nil, map[string]any{"label": "Router", "url": "http://router.lan", "statusCheck": true})
	put(itSection, "section", nil, map[string]any{"title": "Media"})
	put(itInside, "bookmark", itSection, map[string]any{"label": "Films", "url": "http://films.lan"})
	put(itNote, "widget", nil, map[string]any{"widgetId": "notepad", "text": "hello"})
	put(itDocker, "widget", nil, map[string]any{"widgetId": "docker", "title": "Boxes",
		"containerConfig": map[string]any{"h1/hidden-box": map[string]any{"hidden": true, "label": "my secret name"}},
		"containerOrder":  map[string]any{"h1": []string{"hidden-box", "web"}}})
	put(itProxmox, "widget", nil, map[string]any{"widgetId": "proxmox", "guestConfig": map[string]any{"p1/102": map[string]any{"hidden": true}}})
	put(itAPI, "widget", nil, map[string]any{"widgetId": "api", "url": r.lan.URL + "/figures?key=in-the-address", "headers": map[string]any{"X-Key": "in-a-header"},
		"secret_headers": []string{"X-Token"}, "viewMode": "metrics", "mappings": []any{map[string]any{"label": "Shown", "path": "shown"}}})
	put(itMonitor, "widget", nil, map[string]any{"widgetId": "monitor", "items": []int{itBookmark, itSecret}, "itemOrder": []int{itSecret, itBookmark}})
	put(itHealth, "widget", nil, map[string]any{"widgetId": "telemetry", "metrics": []string{"ram"}})
	put(itService, "widget", nil, map[string]any{"widgetId": "service", "service": "adguard", "url": r.lan.URL, "values": map[string]any{"username": "service-user"}})
	r.setting("docker_hosts", []map[string]any{{"id": "h1", "name": "Home", "type": "tcp", "url": strings.Replace(r.lan.URL, "http://", "tcp://", 1), "enabled": true}})
	r.setting("proxmox_hosts", []map[string]any{{"id": "p1", "name": "PVE", "url": r.lan.URL, "token_id": "me@pam!x", "secret": "proxmox-secret", "enabled": true}})
	return r
}

func (r *sharedRig) exec(query string, args ...any) {
	r.Helper()
	if _, err := r.srv.DB.Exec(query, args...); err != nil {
		r.Fatal(err)
	}
}

func (r *sharedRig) setting(key string, v any) {
	text, _ := json.Marshal(v)
	r.exec(`INSERT INTO user_settings (user_id, key, value) SELECT id, ?, ? FROM users WHERE role = 'admin'`, key, string(text))
}

// share leaves the board shared with a person, with what is decided for them.
func (r *sharedRig) share(id int, active bool, items map[int]bool) {
	r.Helper()
	body, _ := json.Marshal(map[string]any{"people": []any{map[string]any{"id": id, "active": active, "items": items}}})
	if w := r.admin("PUT", "/api/dashboards/50/shares", string(body)); w.Code != 200 {
		r.Fatalf("sharing: %d %s", w.Code, w.Body)
	}
}

func (r *sharedRig) get(as caller, path string) string {
	r.Helper()
	w := as("GET", path, "")
	if w.Code != 200 {
		r.Fatalf("GET %s: %d %s", path, w.Code, w.Body)
	}
	return w.Body.String()
}

func (r *sharedRig) seen(as caller) []int {
	r.Helper()
	var items []struct{ ID int }
	if err := json.Unmarshal([]byte(r.get(as, "/api/dashboard?dashboard_id=50")), &items); err != nil {
		r.Fatal(err)
	}
	ids := []int{}
	for _, i := range items {
		ids = append(ids, i.ID)
	}
	slices.Sort(ids)
	return ids
}

func (r *sharedRig) widget(as caller, id int, body string) (int, string) {
	w := as("POST", fmt.Sprintf("/api/widget/%d/shared", id), body)
	return w.Code, w.Body.String()
}

func without(t *testing.T, text string, words ...string) {
	t.Helper()
	for _, word := range words {
		if strings.Contains(text, word) {
			t.Errorf("%q left the server: %s", word, text)
		}
	}
}

func TestASharedBoardIsWhatWasChosenAndNothingElse(t *testing.T) {
	r := newSharedRig(t)
	if w := r.ana("GET", "/api/dashboard?dashboard_id=50", ""); w.Code != 404 {
		t.Errorf("a board that is not shared: %d", w.Code)
	}
	// Nothing decided: what reads the owner's services is not there.
	r.share(r.anaID, true, nil)
	if got, want := r.seen(r.ana), []int{itBookmark, itSecret, itSection, itInside, itNote}; !slices.Equal(got, want) {
		t.Errorf("by default: %v, want %v", got, want)
	}
	if w := r.eve("GET", "/api/dashboard?dashboard_id=50", ""); w.Code != 404 {
		t.Errorf("somebody it is not shared with: %d", w.Code)
	}

	r.share(r.anaID, true, map[int]bool{itSecret: false, itInside: false, itAPI: true, itDocker: true, itMonitor: true, itService: true})
	// The section had one bookmark, and it is hidden: so is the section.
	if got, want := r.seen(r.ana), []int{itBookmark, itNote, itDocker, itAPI, itMonitor, itService}; !slices.Equal(got, want) {
		t.Errorf("chosen: %v, want %v", got, want)
	}
	without(t, r.get(r.ana, "/api/dashboard?dashboard_id=50"), "Router", "Films", "in-the-address", "in-a-header", "X-Token",
		"my secret name", "hidden-box", "okCodes", `docker\":{`, "service-user", fmt.Sprint(itSecret))

	// A hidden section hides what is in it, whatever was said of that.
	r.share(r.anaID, true, map[int]bool{itSection: false, itInside: true})
	if got := r.seen(r.ana); slices.Contains(got, itInside) || slices.Contains(got, itSection) {
		t.Errorf("inside a hidden section: %v", got)
	}
}

func TestTheListOfBoardsHasTheSharedOnes(t *testing.T) {
	r := newSharedRig(t)
	r.share(r.anaID, true, nil)
	type entry struct {
		ID         int
		IsDefault  bool     `json:"is_default"`
		SharedBy   string   `json:"shared_by"`
		SharedWith []string `json:"shared_with"`
		Columns    int
		CreatedAt  time.Time `json:"created_at"`
	}
	list := func(as caller) (out []entry) {
		if err := json.Unmarshal([]byte(r.get(as, "/api/dashboards")), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	boards := list(r.ana)
	if len(boards) != 2 || boards[1].ID != 50 || boards[1].SharedBy == "" || boards[1].Columns == 0 || boards[1].IsDefault ||
		boards[1].CreatedAt.IsZero() || !boards[0].IsDefault {
		t.Fatalf("the list: %+v", boards)
	}
	own := boards[0].ID
	for _, b := range list(r.admin) {
		if b.ID == 50 && !slices.Equal(b.SharedWith, []string{"ana"}) {
			t.Errorf("shared with %v", b.SharedWith)
		}
	}
	// Opened on, and put first, for that person alone.
	if w := r.ana("POST", "/api/dashboards/50/default", ""); w.Code != 200 {
		t.Fatalf("opening on it: %d", w.Code)
	}
	if w := r.ana("PUT", "/api/dashboards/reorder", fmt.Sprintf(`{"ids":[50,%d]}`, own)); w.Code != 200 {
		t.Fatalf("ordering: %d %s", w.Code, w.Body)
	}
	if boards = list(r.ana); boards[0].ID != 50 || !boards[0].IsDefault || boards[1].IsDefault {
		t.Errorf("after ordering: %+v", boards)
	}
	if w := r.eve("POST", "/api/dashboards/50/default", ""); w.Code != 404 {
		t.Errorf("opening on a board of somebody else's: %d", w.Code)
	}
	// Taken back: their own is the default again, and what was chosen is remembered.
	r.share(r.anaID, false, map[int]bool{itNote: false})
	if boards = list(r.ana); len(boards) != 1 || !boards[0].IsDefault {
		t.Errorf("after taking it back: %+v", boards)
	}
	if w := r.ana("GET", "/api/dashboard?dashboard_id=50", ""); w.Code != 404 {
		t.Errorf("reading it after: %d", w.Code)
	}
	if got := r.get(r.admin, "/api/dashboards/50/shares"); !strings.Contains(got, fmt.Sprintf(`{"%d":false}`, itNote)) {
		t.Errorf("the choices were lost: %s", got)
	}
}

func TestAGuestChangesNothing(t *testing.T) {
	r := newSharedRig(t)
	r.share(r.anaID, true, map[int]bool{itService: true, itDocker: true})
	state := func() (s string) {
		r.srv.DB.QueryRow(`SELECT (SELECT group_concat(id || content || x || user_id) FROM items WHERE dashboard_id = 50) ||
			(SELECT name FROM dashboards WHERE id = 50)`).Scan(&s)
		return s
	}
	before := state()
	note := fmt.Sprintf("/api/dashboard/item/%d", itNote)
	for _, c := range [][3]string{
		{"PATCH", note, `{"content":"{\"widgetId\":\"notepad\",\"text\":\"mine\"}"}`},
		{"PATCH", note, `{"x":4}`},
		{"DELETE", note, ""},
		{"PATCH", note + "/move", `{"dashboard_id":50,"x":1,"y":1}`},
		{"POST", "/api/dashboard/item", `{"dashboard_id":50,"type":"bookmark","x":1,"y":1,"w":1,"h":1,"content":"{\"label\":\"a\",\"url\":\"http://a.b\"}"}`},
		{"DELETE", "/api/dashboards/50", ""},
		{"PATCH", "/api/dashboards/50", `{"name":"mine"}`},
	} {
		r.ana(c[0], c[1], c[2])
		if after := state(); after != before {
			t.Fatalf("%s %s changed the board:\n%s\n%s", c[0], c[1], before, after)
		}
	}
	for _, c := range [][3]string{
		{"GET", "/api/dashboards/50/shares", ""},
		{"PUT", "/api/dashboards/50/shares", `{"people":[]}`},
		{"POST", "/api/dashboards/50/shares/preview", `{}`},
		{"POST", fmt.Sprintf("/api/widget/%d/service/action", itService), `{"action":"disable"}`},
		{"POST", "/api/docker/action", `{"host_id":"h1","id":"web","action":"stop"}`},
	} {
		if w := r.ana(c[0], c[1], c[2]); w.Code != 403 {
			t.Errorf("%s %s: %d", c[0], c[1], w.Code)
		}
	}
}

func TestASharedWidgetAnswersOnlyWithWhatItShows(t *testing.T) {
	r := newSharedRig(t)
	r.share(r.anaID, true, map[int]bool{itDocker: true, itProxmox: true, itAPI: true, itMonitor: true, itHealth: true, itService: true, itSecret: false})

	code, docker := r.widget(r.ana, itDocker, `{}`)
	if code != 200 || !strings.Contains(docker, `"Name":"web"`) || !strings.Contains(docker, "CPUPercent") || !strings.Contains(docker, "/api/icons/photos") {
		t.Errorf("docker: %d %s", code, docker)
	}
	without(t, docker, "hidden-box", "my secret name", "registry.lan", "label.lan", r.lan.URL[7:], "tcp")

	code, px := r.widget(r.ana, itProxmox, `{}`)
	if code != 200 || !strings.Contains(px, "ct101") {
		t.Errorf("proxmox: %d %s", code, px)
	}
	without(t, px, "ct102", "store-secret", "proxmox-secret", r.lan.URL[7:])

	code, read := r.widget(r.ana, itAPI, `{"paths":["other"]}`)
	if code != 200 || !strings.Contains(read, `"shown":7`) {
		t.Errorf("api: %d %s", code, read)
	}
	without(t, read, "not on the tile")

	code, services := r.widget(r.ana, itMonitor, `{}`)
	if code != 200 || !strings.Contains(services, "Photos") {
		t.Errorf("monitor: %d %s", code, services)
	}
	without(t, services, "Router", `"url"`, "Family")

	code, health := r.widget(r.ana, itHealth, `{"want":"processes,disks,net,uptime","history":true}`)
	if code != 200 || !strings.Contains(health, `"ram"`) {
		t.Errorf("health: %d %s", code, health)
	}
	without(t, health, `"cpu"`, "processes", "disks", "net_rx")

	code, service := r.widget(r.ana, itService, `{}`)
	if code != 200 || !strings.Contains(service, `"schema"`) {
		t.Errorf("service: %d %s", code, service)
	}
	without(t, service, "service-user", `"toggles"`, `"link":"`)

	// Nobody else, by saying they look as somebody who may.
	for _, id := range []int{itDocker, itAPI, itHealth} {
		if code, _ := r.widget(r.eve, id, fmt.Sprintf(`{"as":%d,"items":{"%d":true}}`, r.anaID, id)); code != 404 {
			t.Errorf("not shared with: %d", code)
		}
	}
	r.share(r.anaID, true, nil)
	draft := fmt.Sprintf(`{"as":%d,"items":{"%d":true}}`, r.anaID, itDocker)
	if code, _ := r.widget(r.ana, itDocker, draft); code != 404 {
		t.Errorf("a hidden widget: %d", code)
	}
	// Its owner may look before saving, and what is not saved changes nothing.
	if code, _ := r.widget(r.admin, itDocker, draft); code != 200 {
		t.Errorf("looking as ana: %d", code)
	}
	if code, _ := r.widget(r.admin, itDocker, fmt.Sprintf(`{"as":%d}`, r.anaID)); code != 404 {
		t.Errorf("looking as ana at what is hidden: %d", code)
	}
	// Looking as somebody is not a way round what an account may not read.
	r.exec(`INSERT INTO dashboards (id, user_id, name) VALUES (60, ?, 'Own')`, r.anaID)
	r.exec(`INSERT INTO items (id, user_id, dashboard_id, type, x, y, w, h, content)
		SELECT 200, user_id, id, 'widget', 1, 1, 1, 1, '{"widgetId":"telemetry"}' FROM dashboards WHERE id = 60`)
	if code, got := r.widget(r.ana, 200, fmt.Sprintf(`{"as":%d,"items":{"200":true}}`, r.eveID)); code != 404 {
		t.Errorf("a member's own widget, as somebody: %d %s", code, got)
	}
	if slices.Contains(r.seen(r.ana), itDocker) {
		t.Error("looking as ana showed it to her")
	}
}

func TestAContainerCreatedLaterWaitsForItsOwner(t *testing.T) {
	r := newSharedRig(t)
	r.exec(`UPDATE items SET content = '{"widgetId":"docker"}' WHERE id = ?`, itDocker)
	r.share(r.anaID, true, map[int]bool{itDocker: true, itProxmox: true})
	r.widget(r.ana, itDocker, `{}`)
	r.widget(r.ana, itProxmox, `{}`)
	r.mu.Lock()
	r.containers, r.machines = append(r.containers, "newcomer"), append(r.machines, 103)
	r.mu.Unlock()
	// Looking as somebody does not count as having seen it for them.
	r.widget(r.admin, itDocker, fmt.Sprintf(`{"as":%d}`, r.anaID))
	_, docker := r.widget(r.ana, itDocker, `{}`)
	_, px := r.widget(r.ana, itProxmox, `{}`)
	without(t, docker, "newcomer")
	without(t, px, "ct103")
	if !strings.Contains(docker, `"Name":"web"`) || !strings.Contains(px, "ct101") {
		t.Errorf("the ones there were: %s %s", docker, px)
	}

	// Its owner saves the widget, with the newcomer in front of them.
	if w := r.admin("PATCH", fmt.Sprintf("/api/dashboard/item/%d", itDocker), `{"content":"{\"widgetId\":\"docker\"}"}`); w.Code != 200 {
		t.Fatalf("saving: %d %s", w.Code, w.Body)
	}
	for end := time.Now().Add(5 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		if _, docker = r.widget(r.ana, itDocker, `{}`); strings.Contains(docker, "newcomer") {
			break
		}
		if time.Now().After(end) {
			t.Fatalf("never shown: %s", docker)
		}
	}
}

func TestAnItemMovedToAnotherBoardIsNotShownThere(t *testing.T) {
	r := newSharedRig(t)
	r.exec(`INSERT INTO dashboards (id, user_id, name, position) SELECT 51, id, 'Other', 6 FROM users WHERE role = 'admin'`)
	r.share(r.anaID, true, map[int]bool{itAPI: true, itBookmark: false})
	r.exec(`INSERT INTO board_shares (dashboard_id, user_id) VALUES (51, ?)`, r.anaID)
	for _, id := range []int{itAPI, itBookmark} {
		if w := r.admin("PATCH", fmt.Sprintf("/api/dashboard/item/%d/move", id), `{"dashboard_id":51,"x":1,"y":1}`); w.Code != 200 {
			t.Fatalf("moving: %d %s", w.Code, w.Body)
		}
	}
	if got := strings.TrimSpace(r.get(r.ana, "/api/dashboard?dashboard_id=51")); got != "[]" {
		t.Errorf("on the other board: %s", got)
	}
}

func TestTheDotsOfASharedBoard(t *testing.T) {
	r := newSharedRig(t)
	r.share(r.anaID, true, map[int]bool{itSecret: false})
	if got, want := strings.TrimSpace(r.get(r.ana, "/api/dashboards/50/statuses")), fmt.Sprintf(`{"%d":"up"}`, itBookmark); got != want {
		t.Errorf("dots: %s, want %s", got, want)
	}
	if w := r.eve("GET", "/api/dashboards/50/statuses", ""); w.Code != 404 {
		t.Errorf("not shared with: %d", w.Code)
	}
}

func TestSharingIsSavedWholeOrNotAtAll(t *testing.T) {
	r := newSharedRig(t)
	body := fmt.Sprintf(`{"people":[{"id":%d,"active":true,"items":{}},{"id":9999,"active":true,"items":{}}]}`, r.anaID)
	if w := r.admin("PUT", "/api/dashboards/50/shares", body); w.Code != 404 {
		t.Errorf("an account that does not exist: %d", w.Code)
	}
	var n int
	if r.srv.DB.QueryRow(`SELECT COUNT(*) FROM board_shares`).Scan(&n); n != 0 {
		t.Errorf("half of it was saved: %d", n)
	}
	if w := r.admin("PUT", "/api/dashboards/9999/shares", `{"people":[]}`); w.Code != 404 {
		t.Errorf("a board that does not exist: %d", w.Code)
	}
}

// What is on the board and is not its owner's is not shown to them, and so it is not given to anybody else either.
func TestASharedBoardHasOnlyWhatItsOwnerHasOnIt(t *testing.T) {
	r := newSharedRig(t)
	r.share(r.anaID, true, nil)
	before := r.seen(r.ana)
	r.exec(`INSERT INTO items (id, user_id, dashboard_id, type, x, y, w, h, content) VALUES (900, ?, 50, 'bookmark', 1, 9, 1, 1, '{"label":"stray"}')`, r.eveID)
	if after := r.seen(r.ana); !slices.Equal(before, after) {
		t.Errorf("seen %v, and %v with somebody else's item on it", before, after)
	}
}
