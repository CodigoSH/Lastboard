package web

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// echoServer stands for a service on the owner's network: it counts reads,
// remembers the password it was sent and every action it was asked to do.
type echoServer struct {
	*httptest.Server
	mu        sync.Mutex
	reads     int
	passwords []string
	acts      []string
}

func newEchoServer(t *testing.T) *echoServer {
	e := &echoServer{}
	e.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, pw, _ := r.BasicAuth()
		e.mu.Lock()
		defer e.mu.Unlock()
		e.passwords = append(e.passwords, pw)
		switch r.URL.Path {
		case "/read":
			e.reads++
			fmt.Fprintf(w, `{"hits":%d}`, e.reads)
		case "/act":
			b, _ := io.ReadAll(r.Body)
			e.acts = append(e.acts, string(b))
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(e.Close)
	return e
}

func (e *echoServer) seen() (reads int, passwords, acts []string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.reads, append([]string(nil), e.passwords...), append([]string(nil), e.acts...)
}

// serviceWidget puts an echo widget pointing at url on the board of the
// account named owner, with password stored for that address.
func serviceWidget(t *testing.T, srv *Server, owner, url, password string) int {
	t.Helper()
	content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": servicetest.ID, "url": url})
	res, err := srv.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content)
		SELECT id, 'widget', 1, 1, 3, 2, ? FROM users WHERE username = ?`, string(content), owner)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if password != "" {
		if err := api.NewWidgetSecrets(srv.DB).Apply(int(id), map[string]string{"password": password}, nil, url); err != nil {
			t.Fatal(err)
		}
	}
	return int(id)
}

func serviceReplyOf(t *testing.T, w *httptest.ResponseRecorder) (ok bool, errText string, hits float64) {
	t.Helper()
	var out struct {
		OK    bool   `json:"ok"`
		Error string `json:"error"`
		View  struct {
			KPIs []struct {
				Value float64 `json:"value"`
			} `json:"kpis"`
		} `json:"view"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
		t.Fatalf("%d %s: %v", w.Code, w.Body.String(), err)
	}
	if len(out.View.KPIs) > 0 {
		hits = out.View.KPIs[0].Value
	}
	return out.OK, out.Error, hits
}

func TestServiceWidgetRoutesNeedTheirPermissions(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	viewer := asMember(t, srv, "viewer", access.Viewer())
	// Homelab with the buttons taken away: reads, does not act.
	g := access.Homelab()
	g.ServiceControl = false
	noButtons := asMember(t, srv, "nobuttons", g)

	vid := serviceWidget(t, srv, "viewer", echo.URL, "")
	nid := serviceWidget(t, srv, "nobuttons", echo.URL, "")

	for _, c := range []struct{ method, path string }{
		{http.MethodGet, "/api/services"},
		{http.MethodGet, fmt.Sprintf("/api/widget/%d/service", vid)},
		{http.MethodPost, "/api/widget/service/test"},
		{http.MethodPost, "/api/widget/service/choices"},
		{http.MethodPost, fmt.Sprintf("/api/widget/%d/service/action", vid)},
	} {
		if w := viewer(c.method, c.path, `{}`); w.Code != http.StatusForbidden {
			t.Errorf("viewer %s %s: %d, want 403", c.method, c.path, w.Code)
		}
	}
	if w := noButtons(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", nid), ""); w.Code != http.StatusOK {
		t.Errorf("reading without the buttons: %d, want 200", w.Code)
	}
	w := noButtons(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/action", nid), `{"action":"run"}`)
	if w.Code != http.StatusForbidden {
		t.Errorf("acting without service_control: %d, want 403", w.Code)
	}
	if _, _, acts := echo.seen(); len(acts) != 0 {
		t.Errorf("the service was asked to act for an account without the permission: %v", acts)
	}
}

func TestAServiceWidgetReadsAndActsForItsOwnerOnly(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	other := asMember(t, srv, "other", access.Homelab())
	id := serviceWidget(t, srv, "owner", echo.URL, "s3cret")
	read := fmt.Sprintf("/api/widget/%d/service", id)
	act := fmt.Sprintf("/api/widget/%d/service/action", id)

	ok, e, hits := serviceReplyOf(t, owner(http.MethodGet, read, ""))
	if !ok || hits != 1 {
		t.Fatalf("owner's read: ok=%v error=%q hits=%v", ok, e, hits)
	}
	if _, pws, _ := echo.seen(); len(pws) != 1 || pws[0] != "s3cret" {
		t.Errorf("the stored password did not reach the service: %v", pws)
	}
	if strings.Contains(owner(http.MethodGet, read, "").Body.String(), "s3cret") {
		t.Error("the secret came back to the page")
	}

	// Another account's widget does not exist for it, to read or to act on.
	if w := other(http.MethodGet, read, ""); w.Code != http.StatusNotFound {
		t.Errorf("another account's read: %d, want 404", w.Code)
	}
	if w := other(http.MethodPost, act, `{"action":"run"}`); w.Code != http.StatusNotFound {
		t.Errorf("another account's action: %d, want 404", w.Code)
	}

	// Only what the service declares, with one of its choices.
	for _, body := range []string{`{"action":"reboot"}`, `{"action":"pause","value":"5"}`, `{"action":"pause"}`, `{"action":"run","value":"x"}`,
		`{"action":"filter"}`, `{"action":"filter","value":"maybe"}`,
		// One of a row says which, and no other does.
		`{"action":"lamp","value":"on"}`, `{"action":"lamp","on":"lamp-1"}`, `{"action":"filter","on":"lamp-1","value":"on"}`} {
		if w := owner(http.MethodPost, act, body); w.Code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", body, w.Code)
		}
	}
	if _, _, acts := echo.seen(); len(acts) != 0 {
		t.Fatalf("an undeclared action reached the service: %v", acts)
	}

	// The second read inside a few seconds is the kept one...
	if _, _, hits := serviceReplyOf(t, owner(http.MethodGet, read, "")); hits != 1 {
		t.Errorf("a second read straight after asked the service again (hits %v)", hits)
	}
	// ...and an action makes the next one ask again.
	if ok, e, _ := serviceReplyOf(t, owner(http.MethodPost, act, `{"action":"pause","value":"60000"}`)); !ok {
		t.Fatalf("a declared action failed: %s", e)
	}
	if _, _, acts := echo.seen(); len(acts) != 1 || !strings.Contains(acts[0], `"value":"60000"`) {
		t.Errorf("the service got %v", acts)
	}
	if _, _, hits := serviceReplyOf(t, owner(http.MethodGet, read, "")); hits != 2 {
		t.Errorf("after an action the widget showed the old reading (hits %v)", hits)
	}
	// A switch is turned on or off.
	if ok, e, _ := serviceReplyOf(t, owner(http.MethodPost, act, `{"action":"filter","value":"off"}`)); !ok {
		t.Fatalf("turning a switch off failed: %s", e)
	}
	if _, _, acts := echo.seen(); len(acts) != 2 || !strings.Contains(acts[1], `"value":"off"`) {
		t.Errorf("the service got %v", acts)
	}
	// The thing of a row reaches the service by its name, and what was read is forgotten too.
	serviceReplyOf(t, owner(http.MethodGet, read, ""))
	if ok, e, _ := serviceReplyOf(t, owner(http.MethodPost, act, `{"action":"lamp","on":"lamp-1","value":"off"}`)); !ok {
		t.Fatalf("turning the thing of a row off failed: %s", e)
	}
	if _, _, acts := echo.seen(); len(acts) != 3 || !strings.Contains(acts[2], `"on":"lamp-1"`) {
		t.Errorf("the service got %v", acts)
	}
	if _, _, hits := serviceReplyOf(t, owner(http.MethodGet, read, "")); hits != 4 {
		t.Errorf("after an action on a row the widget showed the old reading (hits %v)", hits)
	}
}

// A saved password belongs to the server it was typed for. Editing the address
// beside it, by whatever way, must not send it somewhere else.
func TestAServiceWidgetsPasswordOnlyGoesWhereItWasTypedFor(t *testing.T) {
	home := newEchoServer(t)
	elsewhere := newEchoServer(t)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := serviceWidget(t, srv, "owner", home.URL, "s3cret")
	moved, _ := json.Marshal(map[string]any{"widgetId": "service", "service": servicetest.ID, "url": elsewhere.URL})
	if _, err := srv.DB.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(moved), id); err != nil {
		t.Fatal(err)
	}

	for _, w := range []*httptest.ResponseRecorder{
		owner(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", id), ""),
		owner(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/action", id), `{"action":"run"}`),
		owner(http.MethodPost, "/api/widget/service/test",
			fmt.Sprintf(`{"id":%d,"config":{"service":%q,"url":%q}}`, id, servicetest.ID, elsewhere.URL)),
		owner(http.MethodPost, "/api/widget/service/choices",
			fmt.Sprintf(`{"id":%d,"config":{"service":%q,"url":%q}}`, id, servicetest.ID, elsewhere.URL)),
	} {
		if _, e, _ := serviceReplyOf(t, w); e != "secret_again" {
			t.Errorf("%s: error %q, want secret_again", w.Body.String(), e)
		}
	}
	if _, pws, _ := elsewhere.seen(); len(pws) != 0 {
		t.Fatalf("the other server was reached %d times", len(pws))
	}

	// A password typed now, in the form, is the one tried.
	w := owner(http.MethodPost, "/api/widget/service/test",
		fmt.Sprintf(`{"id":%d,"config":{"service":%q,"url":%q},"secrets":{"password":"typed"}}`, id, servicetest.ID, elsewhere.URL))
	if ok, e, _ := serviceReplyOf(t, w); !ok {
		t.Fatalf("a typed password was not tried: %s", e)
	}
	if _, pws, _ := elsewhere.seen(); len(pws) != 1 || pws[0] != "typed" {
		t.Errorf("the other server got %v, want only the typed password", pws)
	}
}

// An account that may only reach the internet cannot have a service widget
// reach the local network for it, to read or to act.
func TestAnInternetOnlyMembersServiceWidgetDoesNotReachTheLocalNetwork(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	g := access.Homelab()
	g.NetworkLocal = false
	member := asMember(t, srv, "internetonly", g)
	id := serviceWidget(t, srv, "internetonly", echo.URL, "")

	if ok, e, _ := serviceReplyOf(t, member(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", id), "")); ok || e != "local_network" {
		t.Errorf("read: ok=%v error=%q, want local_network", ok, e)
	}
	if ok, e, _ := serviceReplyOf(t, member(http.MethodPost, fmt.Sprintf("/api/widget/%d/service/action", id), `{"action":"run"}`)); ok || e != "local_network" {
		t.Errorf("action: ok=%v error=%q, want local_network", ok, e)
	}
	if ok, e, _ := serviceReplyOf(t, member(http.MethodPost, "/api/widget/service/choices",
		fmt.Sprintf(`{"id":%d,"config":{"service":%q,"url":%q}}`, id, servicetest.ID, echo.URL))); ok || e != "local_network" {
		t.Errorf("choices: ok=%v error=%q, want local_network", ok, e)
	}
	if reads, pws, _ := echo.seen(); reads != 0 || len(pws) != 0 {
		t.Fatalf("the local server was reached %d times for an internet-only member", len(pws))
	}
}

// Connections stay open for the next request to the same host, and the reach
// is checked only when one is opened. A member given the local network reads
// first and leaves one open; an internet-only member's widget on the same
// service must not ride on it.
func TestAnInternetOnlyMembersServiceWidgetDoesNotRideAnOpenConnection(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	homelab := asMember(t, srv, "homelab", access.Homelab())
	g := access.Homelab()
	g.NetworkLocal = false
	member := asMember(t, srv, "internetonly", g)
	hid := serviceWidget(t, srv, "homelab", echo.URL, "")
	mid := serviceWidget(t, srv, "internetonly", echo.URL, "")

	if ok, e, _ := serviceReplyOf(t, homelab(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", hid), "")); !ok {
		t.Fatalf("member with the local network: %s", e)
	}
	before, _, _ := echo.seen()
	if ok, e, _ := serviceReplyOf(t, member(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", mid), "")); ok || e != "local_network" {
		t.Errorf("internet-only member after an open connection: ok=%v error=%q, want local_network", ok, e)
	}
	if after, _, _ := echo.seen(); after != before {
		t.Fatalf("the internet-only member's read reached the local server over an open connection")
	}
}

// What is tried in the form is for the one who tried it: the widget's next
// reading asks the service itself.
func TestATriedConfigurationIsNotWhatTheWidgetShowsNext(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := serviceWidget(t, srv, "owner", echo.URL, "")

	w := owner(http.MethodPost, "/api/widget/service/test", fmt.Sprintf(`{"config":{"service":%q,"url":%q}}`, servicetest.ID, echo.URL))
	if ok, e, hits := serviceReplyOf(t, w); !ok || hits != 1 {
		t.Fatalf("the test: ok=%v error=%q hits=%v", ok, e, hits)
	}
	if _, _, hits := serviceReplyOf(t, owner(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", id), "")); hits != 2 {
		t.Errorf("the widget was shown what the form's test brought (hits %v)", hits)
	}
}

// A button its owner chose not to show is not pressed by hand either.
func TestAHiddenButtonIsNotPressedByHand(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := serviceWidget(t, srv, "owner", echo.URL, "")
	act := fmt.Sprintf("/api/widget/%d/service/action", id)

	if ok, e, _ := serviceReplyOf(t, owner(http.MethodPost, act, `{"action":"run"}`)); !ok {
		t.Fatalf("a shown button: %s", e)
	}
	hidden, _ := json.Marshal(map[string]any{"widgetId": "service", "service": servicetest.ID, "url": echo.URL, "show": map[string]bool{"act_run": false}})
	if _, err := srv.DB.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(hidden), id); err != nil {
		t.Fatal(err)
	}
	if ok, e, _ := serviceReplyOf(t, owner(http.MethodPost, act, `{"action":"run"}`)); ok || e != "refused" {
		t.Errorf("a hidden button: ok=%v error=%q, want refused", ok, e)
	}
	if _, _, acts := echo.seen(); len(acts) != 1 {
		t.Errorf("the service was asked %d times, want 1", len(acts))
	}
}

// A speed test lasts up to a minute and a half: a second request for it, from
// a script or a second tab, is refused while the first is still running.
func TestAWidgetDoesOneActionAtATime(t *testing.T) {
	started := make(chan struct{}, 4)
	release := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/act" {
			started <- struct{}{}
			<-release
		}
	}))
	t.Cleanup(slow.Close)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := serviceWidget(t, srv, "owner", slow.URL, "")
	act := fmt.Sprintf("/api/widget/%d/service/action", id)

	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- owner(http.MethodPost, act, `{"action":"run"}`) }()
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("the first action never reached the service")
	}
	second := make(chan *httptest.ResponseRecorder, 1)
	go func() { second <- owner(http.MethodPost, act, `{"action":"run"}`) }()
	select {
	case w := <-second:
		if ok, e, _ := serviceReplyOf(t, w); ok || e != "refused" {
			t.Errorf("a second action while the first runs: ok=%v error=%q, want refused", ok, e)
		}
	case <-time.After(3 * time.Second):
		t.Error("a second action while the first runs was let through to the service")
	}
	close(release)
	if ok, e, _ := serviceReplyOf(t, <-first); !ok {
		t.Fatalf("the first action: %s", e)
	}
	// Free again once it is done.
	if ok, e, _ := serviceReplyOf(t, owner(http.MethodPost, act, `{"action":"run"}`)); !ok {
		t.Errorf("an action after the first finished: %s", e)
	}
}

// Only a widget of the service kind is one: another kind of widget that carries
// the same word in its content is not found.
func TestAWidgetOfAnotherKindIsNotAServiceWidget(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	id := serviceWidget(t, srv, "owner", echo.URL, "")
	other, _ := json.Marshal(map[string]any{"widgetId": "api", "service": servicetest.ID, "url": echo.URL})
	if _, err := srv.DB.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(other), id); err != nil {
		t.Fatal(err)
	}
	if w := owner(http.MethodGet, fmt.Sprintf("/api/widget/%d/service", id), ""); w.Code != http.StatusNotFound {
		t.Errorf("an API widget read as a service: %d, want 404", w.Code)
	}
}

// The settings are told what the service has with the password that is saved,
// which is its owner's: another account that names the widget has none.
func TestTheChoicesOfAServiceAreForTheOwnerOfItsPassword(t *testing.T) {
	echo := newEchoServer(t)
	srv := newTestServer(t, true)
	owner := asMember(t, srv, "owner", access.Homelab())
	other := asMember(t, srv, "other", access.Homelab())
	id := serviceWidget(t, srv, "owner", echo.URL, "s3cret")
	body := fmt.Sprintf(`{"id":%d,"config":{"service":%q,"url":%q}}`, id, servicetest.ID, echo.URL)

	w := owner(http.MethodPost, "/api/widget/service/choices", body)
	var out struct {
		OK      bool                           `json:"ok"`
		Choices map[string][]map[string]string `json:"choices"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || !out.OK || len(out.Choices["thing"]) != 1 {
		t.Fatalf("%d %s: %v", w.Code, w.Body.String(), err)
	}
	other(http.MethodPost, "/api/widget/service/choices", body)
	if _, pws, _ := echo.seen(); len(pws) != 2 || pws[0] != "s3cret" || pws[1] != "" {
		t.Errorf("the service was sent %q: the owner's password, and none for the other", pws)
	}
}

// The list of widgets to add has a card for each service: without a category
// the page has a name for, or a word on what it shows, it would be a stray one.
func TestEveryServiceHasItsPlaceInTheListOfWidgets(t *testing.T) {
	page, err := os.ReadFile("../../web/src/widgets/catalogue.ts")
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range services.Categories {
		if !strings.Contains(string(page), "\n    "+string(c)+": '") {
			t.Errorf("the page has no name for the category %q", c)
		}
	}
	for _, s := range services.Schemas() {
		if s.ID == "echo" { // the made-up one of these tests
			continue
		}
		if !slices.Contains(services.Categories, s.Category) || s.About == "" || s.Icon == "" {
			t.Errorf("%s: category %q, about %q, icon %q", s.ID, s.Category, s.About, s.Icon)
		}
	}
}
