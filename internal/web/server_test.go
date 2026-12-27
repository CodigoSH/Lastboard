package web

import (
	"context"
	htmltemplate "html/template"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
	_ "modernc.org/sqlite"
)

// These loops used to be launched with a bare `go` and never waited for, so a
// restart could land in the middle of one — the icon migration and the monitor
// scheduler both write to the database. Shutdown now waits for them, which is
// only worth anything if every one of them actually stops when asked.
//
// A loop that ignores the cancellation makes this test time out rather than
// fail quietly at three in the morning on somebody's docker restart.
func TestBackgroundTasksStopWhenTheContextIsCancelled(t *testing.T) {
	file, err := os.CreateTemp(t.TempDir(), "shutdown_*.db")
	if err != nil {
		t.Fatal(err)
	}
	file.Close()

	db, err := database.InitDB(file.Name())
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	defer db.Close()

	ctx, cancel := context.WithCancel(context.Background())
	server := NewServer(db.DB)

	var background sync.WaitGroup
	server.StartBackground(ctx, &background)

	// Let them reach their waiting points before pulling the rug.
	time.Sleep(50 * time.Millisecond)
	cancel()

	stopped := make(chan struct{})
	go func() {
		background.Wait()
		close(stopped)
	}()

	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("a background task did not return within 5s of cancellation; " +
			"shutdown would hang on it, or give up and cut it off mid-write")
	}
}

func TestDirectionOf(t *testing.T) {
	cases := map[string]string{
		"ar": "rtl", "fa": "rtl", "ur": "rtl", "he": "rtl",
		"en": "ltr", "es": "ltr", "ja": "ltr", "": "ltr",
		// Region subtags and case must not change the answer.
		"ar-EG": "rtl", "AR": "rtl", "en-GB": "ltr",
	}
	for language, want := range cases {
		if got := directionOf(language); got != want {
			t.Errorf("directionOf(%q) = %q, want %q", language, got, want)
		}
	}
}

// The server decides the direction for the first paint and the frontend decides
// it again whenever the language changes. Two lists, and a language added to
// one and forgotten in the other would show up as a page that loads
// right-to-left and then flips, or the reverse — the kind of thing nobody
// notices until an Arabic-speaking user reports it.
func TestBothDirectionListsAgree(t *testing.T) {
	source, err := os.ReadFile("../../web/src/services/i18n.helpers.ts")
	if err != nil {
		t.Skipf("frontend sources not available: %v", err)
	}

	match := regexp.MustCompile(`rightToLeft = new Set\(\[([^\]]*)\]\)`).FindSubmatch(source)
	if match == nil {
		t.Fatal("could not find the rightToLeft set in i18n.helpers.ts; if it was renamed, this test needs updating")
	}

	frontend := map[string]bool{}
	for _, quoted := range regexp.MustCompile(`'([a-z-]+)'`).FindAllSubmatch(match[1], -1) {
		frontend[string(quoted[1])] = true
	}
	if len(frontend) == 0 {
		t.Fatal("parsed no languages out of the frontend list")
	}

	for language := range frontend {
		if directionOf(language) != "rtl" {
			t.Errorf("the frontend treats %q as right-to-left and the server does not", language)
		}
	}
	for _, language := range []string{"ar", "fa", "ur", "he"} {
		if !frontend[language] {
			t.Errorf("the server treats %q as right-to-left and the frontend does not", language)
		}
	}
}

// newTestServer returns a server on an empty database. Pass withUser when the
// page under test is one that only exists once somebody has an account: /login
// redirects to /setup on a fresh install, and /setup redirects to /login once
// it is done, so a test that ignores this asserts against a redirect body.
func newTestServer(t *testing.T, withUser bool) *Server {
	t.Helper()

	file, err := os.CreateTemp(t.TempDir(), "server_*.db")
	if err != nil {
		t.Fatal(err)
	}
	file.Close()

	db, err := database.InitDB(file.Name())
	if err != nil {
		t.Fatalf("init db: %v", err)
	}
	t.Cleanup(func() { db.Close() })

	if withUser {
		if _, err := db.DB.Exec(
			"INSERT INTO users (username, password, role) VALUES (?, ?, 'admin')",
			"probe", "not-a-real-hash",
		); err != nil {
			t.Fatalf("seed user: %v", err)
		}
	}

	return NewServer(db.DB)
}

// The demo page is the one index.html render nobody is logged in for, so it is
// also the one no manual pass ever opens. When index.html grew `lang` and `dir`
// the dashboard handler was updated and the demo one was not, and because a
// missing field is a template *execution* error the page died mid-tag: 28 bytes
// of HTML, status 200 already on the wire, and a blank screen. Shipped in two
// releases before anyone hit it.
//
// Rendering it end to end is what catches that class of mistake — the error
// only exists at execution, so nothing short of executing it will do.
func TestDemoPageRendersCompletely(t *testing.T) {
	t.Setenv("DEMO_ONLY", "true")

	server := newTestServer(t, false)

	rec := httptest.NewRecorder()
	server.Router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/demo", nil))

	if rec.Code != http.StatusOK {
		t.Fatalf("GET /demo = %d, want 200", rec.Code)
	}

	body := rec.Body.String()
	for _, want := range []string{`lang="en"`, `dir="ltr"`, "<app-topbar", "</html>"} {
		if !strings.Contains(body, want) {
			t.Errorf("demo page is missing %q — it stopped at %d bytes:\n%s",
				want, len(body), body)
		}
	}
}

// A demo has no account, and whoever asks for the first one becomes the
// administrator of the server it runs on. So it serves its page and nothing else.
func TestADemoCannotBeSetUpNorItsAPICalled(t *testing.T) {
	t.Setenv("DEMO_ONLY", "true")
	server := newTestServer(t, false)
	call := func(method, path, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, req)
		return rec
	}

	for _, route := range []string{"POST /api/setup", "POST /api/login", "GET /api/users", "GET /api/dashboard",
		"POST /api/system/restore", "GET /api/auth/methods", "GET /api/no-such-thing"} {
		method, path, _ := strings.Cut(route, " ")
		if rec := call(method, path, `{"username":"mallory","password":"a-long-password"}`); rec.Code != http.StatusNotFound {
			t.Errorf("%s in a demo = %d, want 404", route, rec.Code)
		}
	}
	for _, page := range []string{"/", "/setup", "/login"} {
		if rec := call(http.MethodGet, page, ""); rec.Code != http.StatusFound || rec.Header().Get("Location") != "/demo" {
			t.Errorf("GET %s in a demo = %d to %q, want it sent to /demo", page, rec.Code, rec.Header().Get("Location"))
		}
	}
	for _, path := range []string{"/demo", "/api/health", "/manifest.json"} {
		if rec := call(http.MethodGet, path, ""); rec.Code != http.StatusOK {
			t.Errorf("GET %s in a demo = %d, want 200", path, rec.Code)
		}
	}
	var accounts int
	if err := server.DB.QueryRow("SELECT COUNT(*) FROM users").Scan(&accounts); err != nil || accounts != 0 {
		t.Errorf("the demo has %d accounts (%v), want none", accounts, err)
	}
}

// Every field index.html asks for has to exist on the value it is rendered
// with, in both of its shapes. Adding a `{{.Whatever}}` to the template without
// a field to match it takes the page down at request time and at no other
// moment: it compiles, it parses, and it only fails once someone loads it.
func TestIndexTemplateRendersWithBothPageShapes(t *testing.T) {
	server := newTestServer(t, false)

	tmpl, err := htmltemplate.ParseFS(server.assets, "index.html")
	if err != nil {
		t.Fatalf("parse index.html: %v", err)
	}

	cases := map[string]indexPageData{
		"dashboard": newIndexPageData("Lastboard", "dark-mode", "es", false, "test-nonce"),
		"demo":      newIndexPageData("Lastboard", "dark-mode", "", true, "test-nonce"),
		"rtl":       newIndexPageData("Lastboard", "", "ar", false, "test-nonce"),
	}

	for name, data := range cases {
		t.Run(name, func(t *testing.T) {
			var out strings.Builder
			if err := tmpl.Execute(&out, data); err != nil {
				t.Fatalf("index.html does not render for the %s page: %v", name, err)
			}
			if !strings.Contains(out.String(), "</html>") {
				t.Errorf("%s page stopped early, at %d bytes", name, out.Len())
			}
		})
	}
}

// The login and setup pages are painted before anyone has logged in, so the
// stored language the frontend reads is not available to the server: without
// this, every visitor was served a page claiming to be in English, and Arabic,
// Persian and Urdu got a left-to-right first paint before the bundle flipped it.
func TestPreferredLanguage(t *testing.T) {
	available := []string{"ar", "de", "en", "es", "fr", "ja"}

	cases := map[string]string{
		"":                        "en",
		"es":                      "es",
		"es-ES":                   "es", // a region matches on its base
		"ES-es":                   "es", // and case does not matter
		"ar-EG,ar;q=0.9":          "ar", // right-to-left resolves too
		"pt-BR,pt;q=0.9,en;q=0.8": "en", // first shipped one down the list
		"nl,fi":                   "en", // nothing shipped: English
		"en;q=0.4,de;q=0.9":       "de", // quality wins over order
		"de;q=0,es":               "es", // q=0 means "not acceptable"
		"*":                       "en", // a wildcard names no language
		"fr;q=nonsense,ja":        "ja", // an unparseable q is skipped
		"  es-ES , en ":           "es", // whitespace around the tags
	}

	for header, want := range cases {
		if got := preferredLanguage(header, available); got != want {
			t.Errorf("preferredLanguage(%q) = %q, want %q", header, got, want)
		}
	}
}

// The list of shipped languages is read from the locale files rather than
// written out again, so it cannot drift from what actually ships.
func TestShippedLocalesMatchTheLocaleFiles(t *testing.T) {
	server := newTestServer(t, false)

	if len(server.locales) < 20 {
		t.Errorf("only %d locales found (%v); twenty ship with the app",
			len(server.locales), server.locales)
	}
	for _, want := range []string{"en", "es", "ar", "fa", "ur", "zh"} {
		if !slices.Contains(server.locales, want) {
			t.Errorf("%q is missing from the shipped locales: %v", want, server.locales)
		}
	}
	// Every right-to-left language the server knows about has to be one it ships,
	// or the direction list is describing something that is not there.
	for _, code := range server.locales {
		if directionOf(code) == "rtl" && !slices.Contains([]string{"ar", "fa", "ur", "he"}, code) {
			t.Errorf("%q reports rtl but is not in the direction list", code)
		}
	}
}

// Both pre-auth pages render, and they say what language they are in. They have
// their own handlers and their own data, so neither is covered by the tests for
// the dashboard: this is the same shape of mistake that blanked the demo page.
func TestPreAuthPagesDeclareTheirLanguage(t *testing.T) {
	// /login only renders once an account exists; /setup only before that.
	for page, withUser := range map[string]bool{"/login": true, "/setup": false} {
		t.Run(page, func(t *testing.T) {
			server := newTestServer(t, withUser)

			request := httptest.NewRequest(http.MethodGet, page, nil)
			request.Header.Set("Accept-Language", "ar-EG,ar;q=0.9,en;q=0.5")
			rec := httptest.NewRecorder()
			server.Router.ServeHTTP(rec, request)

			if rec.Code != http.StatusOK {
				t.Fatalf("GET %s = %d, want 200", page, rec.Code)
			}
			body := rec.Body.String()
			for _, want := range []string{`lang="ar"`, `dir="rtl"`, "</html>"} {
				if !strings.Contains(body, want) {
					t.Errorf("%s is missing %q (%d bytes)", page, want, len(body))
				}
			}
		})
	}
}

// An installed app that opens without a session lands on the login page, so the
// status bar takes its colour from there. There is no account row to read yet,
// but the visitor's own cookie says which theme they last used.
func TestPreAuthPagesDeclareTheThemeColour(t *testing.T) {
	for _, tc := range []struct {
		cookie string
		want   string
	}{
		{"dark", panelDark},
		{"light", panelLight},
		{"", panelDark},         // first visit: the default everywhere else
		{"nonsense", panelDark}, // anything unrecognised is not light
	} {
		name := tc.cookie
		if name == "" {
			name = "(no cookie)"
		}
		t.Run(name, func(t *testing.T) {
			for page, withUser := range map[string]bool{"/login": true, "/setup": false} {
				server := newTestServer(t, withUser)
				request := httptest.NewRequest(http.MethodGet, page, nil)
				if tc.cookie != "" {
					request.AddCookie(&http.Cookie{Name: "lastboard_theme", Value: tc.cookie})
				}
				rec := httptest.NewRecorder()
				server.Router.ServeHTTP(rec, request)

				if rec.Code != http.StatusOK {
					t.Fatalf("GET %s = %d, want 200", page, rec.Code)
				}
				want := `content="` + tc.want + `"`
				if !strings.Contains(rec.Body.String(), want) {
					t.Errorf("%s with theme cookie %q does not declare %s", page, tc.cookie, want)
				}
			}
		})
	}
}

// A passkey button that nobody can use is a dead end, so the sign-in page has it
// only once some account has a passkey, and loses it with the last one.
func TestLoginPageOffersPasskeysOnlyWhenThereIsOne(t *testing.T) {
	server := newTestServer(t, true)
	offered := func() bool {
		t.Helper()
		rec := httptest.NewRecorder()
		server.Router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/login", nil))
		body := rec.Body.String()
		if rec.Code != http.StatusOK || !strings.Contains(body, `id="submitBtn"`) || !strings.Contains(body, "</html>") {
			t.Fatalf("GET /login = %d, %d bytes: not the whole page", rec.Code, len(body))
		}
		if strings.Contains(body, `id="otherWays"`) != strings.Contains(body, `id="passkeyBtn"`) {
			t.Fatal("the line and the button do not go together")
		}
		return strings.Contains(body, `id="passkeyBtn"`)
	}

	if offered() {
		t.Error("offered with no passkey in the installation")
	}
	if _, err := server.DB.Exec(`INSERT INTO user_passkeys (user_id, credential_id, public_key, alg, created_at)
		SELECT id, 'cred', x'00', -7, 1 FROM users LIMIT 1`); err != nil {
		t.Fatal(err)
	}
	if !offered() {
		t.Error("not offered although an account has a passkey")
	}
	if _, err := server.DB.Exec(`DELETE FROM user_passkeys`); err != nil {
		t.Fatal(err)
	}
	if offered() {
		t.Error("still offered after the last passkey was removed")
	}
}

// The login page is where someone installs Lastboard from on a phone, because
// that is the page they land on with no session. Without the manifest linked
// there, the browser has nothing to install and falls back to a bookmark.
func TestLoginPageLinksTheManifest(t *testing.T) {
	server := newTestServer(t, true)

	rec := httptest.NewRecorder()
	server.Router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/login", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /login = %d, want 200", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), `rel="manifest"`) {
		t.Error("the login page does not link the web app manifest")
	}
}

// The colour the status bar wears is written down in three places: these Go
// constants, the PANEL record in ThemeService.ts, and --panel in theme.css.
// Three hand-written copies of one fact drift, and the failure is quiet — an
// installed app with a strip above its top bar in a colour that bar stopped
// using. This holds all three to each other.
func TestPanelColoursMatchTheStylesheetAndTheFrontend(t *testing.T) {
	stylesheet, err := os.ReadFile("../../web/styles/theme.css")
	if err != nil {
		t.Skipf("frontend sources not available: %v", err)
	}

	// The first --panel inside each block. `[^}]` keeps the match from running
	// past the end of its rule; these blocks are plain declarations.
	panelIn := func(selector string) string {
		re := regexp.MustCompile(`(?s)` + selector + `\s*\{[^}]*?--panel:\s*(#[0-9a-fA-F]{3,8})`)
		m := re.FindSubmatch(stylesheet)
		if m == nil {
			t.Fatalf("could not find --panel under %s in theme.css; if it was renamed, this test needs updating", selector)
		}
		return strings.ToLower(string(m[1]))
	}

	if got := panelIn(`\.dark-mode`); got != panelDark {
		t.Errorf("the dark theme paints its panel %s, the server declares %s", got, panelDark)
	}
	if got := panelIn(`:root`); got != panelLight {
		t.Errorf("the light theme paints its panel %s, the server declares %s", got, panelLight)
	}

	service, err := os.ReadFile("../../web/src/services/ThemeService.ts")
	if err != nil {
		t.Skipf("frontend sources not available: %v", err)
	}
	for theme, want := range map[string]string{"dark": panelDark, "light": panelLight} {
		re := regexp.MustCompile(theme + `:\s*'(#[0-9a-fA-F]{3,8})'`)
		m := re.FindSubmatch(service)
		if m == nil {
			t.Errorf("ThemeService.ts declares no panel colour for the %s theme", theme)
			continue
		}
		if got := strings.ToLower(string(m[1])); got != want {
			t.Errorf("ThemeService.ts uses %s for the %s theme, the server declares %s", got, theme, want)
		}
	}
}

// The theme travels as a choice, and three things have to follow from it at
// once: the class the page is served with, the colour the status bar takes, and
// whether the page needs the scrap of script that asks the device. They are
// built in one place so none can be set without the others.
func TestThemeChoiceDecidesClassColourAndWhoAsksTheDevice(t *testing.T) {
	for theme, want := range map[string]struct {
		class         string
		colour        string
		followsSystem bool
	}{
		"dark":  {"dark-mode", panelDark, false},
		"light": {"", panelLight, false},
		// Served dark because that is the default everywhere; a device that
		// disagrees is corrected before the stylesheet is parsed.
		"system": {"dark-mode", panelDark, true},
		// A row from before any of this existed, or one written by hand.
		"":         {"dark-mode", panelDark, false},
		"nonsense": {"dark-mode", panelDark, false},
	} {
		name := theme
		if name == "" {
			name = "(empty)"
		}
		t.Run(name, func(t *testing.T) {
			data := newIndexPageData("Lastboard", theme, "en", false, "n")
			if data.ThemeClass != want.class {
				t.Errorf("class %q, want %q", data.ThemeClass, want.class)
			}
			if data.ThemeColor != want.colour {
				t.Errorf("colour %q, want %q", data.ThemeColor, want.colour)
			}
			if data.FollowsSystem != want.followsSystem {
				t.Errorf("FollowsSystem %v, want %v", data.FollowsSystem, want.followsSystem)
			}
		})
	}
}

// Only the page that asked for it carries the script, and it has to come before
// the stylesheet or it corrects a page that has already painted — which is the
// flash the server-side stamping exists to avoid.
func TestTheSystemThemeScriptShipsOnlyWhenNeededAndEarlyEnough(t *testing.T) {
	server := newTestServer(t, false)

	page, err := htmltemplate.ParseFS(server.assets, "index.html")
	if err != nil {
		t.Fatalf("parse index.html: %v", err)
	}

	render := func(theme string) string {
		var out strings.Builder
		if err := page.Execute(&out, newIndexPageData("Lastboard", theme, "en", false, "n")); err != nil {
			t.Fatalf("render %s: %v", theme, err)
		}
		return out.String()
	}

	for _, theme := range []string{"dark", "light"} {
		if strings.Contains(render(theme), "prefers-color-scheme") {
			t.Errorf("the %s page asks the device about a theme it was told outright", theme)
		}
	}

	system := render("system")
	script := strings.Index(system, "prefers-color-scheme")
	if script < 0 {
		t.Fatal("the system page does not ask the device anything")
	}
	stylesheet := strings.Index(system, `rel="stylesheet"`)
	if stylesheet < 0 {
		t.Fatal("no stylesheet in index.html; this test is reading the wrong thing")
	}
	if script > stylesheet {
		t.Error("the theme is settled after the stylesheet is linked, so the page paints once in the wrong one first")
	}
}

// Per-account data must never be kept by a cache between the server and the
// person. The API said nothing about caching at all, which leaves a proxy or a
// CDN in front free to decide for itself how long a copy of /api/dashboard is
// good for — and a note edited on another device then arrives late.
func TestNothingUnderAPIMayBeCached(t *testing.T) {
	server := newTestServer(t, true)
	for _, path := range []string{"/api/dashboard", "/api/dashboards", "/api/me", "/api/monitor/overview", "/api/monitor/checks?item_id=1", "/api/docker/containers"} {
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if cc := rec.Header().Get("Cache-Control"); cc != "no-store" {
			t.Errorf("%s answered %d with Cache-Control %q, want no-store", path, rec.Code, cc)
		}
	}
}

// A session from before a password change is perfectly signed and is refused by
// the app. The login page used to judge by the signature alone, so it sent that
// person to the app, which sent them back to the login page, which sent them on
// again — a loop the browser gave up on, with the only way out being to clear
// the cookies by hand. The login page has to ask what the app asks.
func TestLoginPageDoesNotSendOnASessionTheAppRefuses(t *testing.T) {
	srv := newTestServer(t, true)
	var id int
	if err := srv.DB.QueryRow("SELECT id FROM users WHERE username = 'probe'").Scan(&id); err != nil {
		t.Fatal(err)
	}
	cookie := func(version int) *http.Cookie {
		token := util.SignToken(util.AccountSessionPayload(id, version), srv.sessionSecret, time.Now().Add(time.Hour))
		return &http.Cookie{Name: "session_token", Value: token}
	}
	get := func(path string, c *http.Cookie) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		req.AddCookie(c)
		w := httptest.NewRecorder()
		srv.ServeHTTP(w, req)
		return w
	}

	// A live session is sent on, from both pages that do so.
	for _, path := range []string{"/login", "/setup"} {
		w := get(path, cookie(0))
		if w.Code != http.StatusSeeOther || w.Header().Get("Location") != "/" {
			t.Errorf("%s with a live session: %d -> %q, want 303 -> /", path, w.Code, w.Header().Get("Location"))
		}
	}

	// The password changes elsewhere: the same cookie is now a generation behind.
	if _, err := srv.DB.Exec("UPDATE users SET password_version = 1 WHERE id = ?", id); err != nil {
		t.Fatal(err)
	}
	stale := cookie(0)

	// The app refuses it...
	if w := get("/", stale); w.Code != http.StatusFound || w.Header().Get("Location") != "/login" {
		t.Fatalf("app with a stale session: %d -> %q, want 302 -> /login", w.Code, w.Header().Get("Location"))
	}
	// ...and the login page must show the form, not send it back to the app.
	if w := get("/login", stale); w.Code != http.StatusOK {
		t.Errorf("/login with a stale session: %d -> %q, want the login page (200): that is the loop", w.Code, w.Header().Get("Location"))
	}
	// /setup, with an account already there, sends to /login, never to the app.
	if w := get("/setup", stale); w.Header().Get("Location") != "/login" {
		t.Errorf("/setup with a stale session: -> %q, want /login", w.Header().Get("Location"))
	}
}

// An instance is not something to find by searching. Whatever a crawler reaches — the sign-in page, the setup page of an
// instance with no account yet, the redirect from the root, a file, an API answer — says not to list it, with and without
// the demo switch. It is said in a header and not by forbidding crawling in robots.txt, because a crawler that may not
// fetch a page cannot read that it must not list it; so there is no robots.txt rule to keep that way either.
func TestNothingAnInstanceServesCanBeListedBySearchEngines(t *testing.T) {
	for _, demo := range []bool{false, true} {
		for _, tc := range []struct {
			path     string
			withUser bool
		}{
			{"/login", true}, {"/setup", false}, {"/", true}, {"/api/health", true}, {"/manifest.json", true},
			{"/images/default-avatar.svg", true}, {"/robots.txt", true}, {"/no-such-page", true},
		} {
			name := tc.path
			if demo {
				name += " (demo)"
			}
			t.Run(name, func(t *testing.T) {
				if demo {
					t.Setenv("DEMO_ONLY", "true")
				}
				server := newTestServer(t, tc.withUser)
				rec := httptest.NewRecorder()
				// Through the server itself: the headers are put on by it, ahead of the router.
				server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
				if got := rec.Header().Get("X-Robots-Tag"); got != "noindex, nofollow" {
					t.Errorf("GET %s (status %d): X-Robots-Tag = %q, want \"noindex, nofollow\"", tc.path, rec.Code, got)
				}
			})
		}
	}
}

// The two pages that open without a session also say it in the page, for a crawler that reads it behind something that
// drops headers.
func TestThePagesOpenedWithoutASessionSayNoindexInThePageToo(t *testing.T) {
	for page, withUser := range map[string]bool{"/login": true, "/setup": false} {
		t.Run(page, func(t *testing.T) {
			server := newTestServer(t, withUser)
			rec := httptest.NewRecorder()
			server.Router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, page, nil))
			if !strings.Contains(rec.Body.String(), `<meta name="robots" content="noindex, nofollow">`) {
				t.Errorf("%s has no robots meta tag", page)
			}
		})
	}
}

// default-src does not cover where a form may be sent, so without this directive markup that got into a page
// could carry off whatever was typed into a form of its own. Nor does it cover
// where a <base> may point the addresses of the page.
func TestAFormCanOnlyBeSentToTheInstanceItself(t *testing.T) {
	for _, tc := range []struct {
		path     string
		withUser bool
	}{{"/", true}, {"/login", true}, {"/setup", false}, {"/api/health", true}, {"/no-such-page", true}} {
		t.Run(tc.path, func(t *testing.T) {
			server := newTestServer(t, tc.withUser)
			rec := httptest.NewRecorder()
			// Through the server itself: the headers are put on by it, ahead of the router.
			server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, tc.path, nil))
			policy := rec.Header().Get("Content-Security-Policy")
			for _, name := range []string{"form-action", "base-uri"} {
				var found []string
				for _, directive := range strings.Split(policy, ";") {
					if fields := strings.Fields(directive); len(fields) > 0 && fields[0] == name {
						found = append(found, strings.Join(fields[1:], " "))
					}
				}
				if !slices.Equal(found, []string{"'self'"}) {
					t.Errorf("GET %s: %s = %q, want only 'self'; policy: %s", tc.path, name, found, policy)
				}
			}
		})
	}
}

// An address under /api that no route claims used to fall through to the
// dashboard's page and answer 200 with HTML, so a mistyped call looked as if it
// had worked. It is a missing endpoint, whether or not anybody is signed in.
func TestUnknownAPIAddressIsNotFound(t *testing.T) {
	server := newTestServer(t, true)

	for _, path := range []string{"/api/no-such-endpoint", "/api/dashboards/1/nothing/here", "/api/"} {
		rec := httptest.NewRecorder()
		server.Router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusNotFound {
			t.Errorf("GET %s = %d, want 404", path, rec.Code)
		}
		if strings.Contains(rec.Body.String(), "<html") {
			t.Errorf("GET %s answered with a page", path)
		}
	}
}

// With no account yet there is nobody to sign in: every page leads to the one that makes the first.
func TestAnInstanceWithoutAnAccountLeadsToTheSetup(t *testing.T) {
	for withUser, want := range map[bool]string{false: "/setup", true: ""} {
		s := newTestServer(t, withUser)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest("GET", "/login", nil))
		if got := w.Header().Get("Location"); got != want {
			t.Errorf("with an account %v, /login answers %d -> %q, want %q", withUser, w.Code, got, want)
		}
	}
}
