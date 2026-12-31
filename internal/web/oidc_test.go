package web

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/oidc/oidctest"
)

// browser is one person's browser against the panel: cookies kept, redirects
// seen one at a time.
type browser struct {
	t     *testing.T
	panel string
	http  *http.Client
}

func newBrowser(t *testing.T, panel string) *browser {
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return &browser{t: t, panel: panel, http: &http.Client{Jar: jar,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (b *browser) do(method, address, body string) (int, string, string) {
	b.t.Helper()
	if strings.HasPrefix(address, "/") {
		address = b.panel + address
	}
	req, err := http.NewRequest(method, address, strings.NewReader(body))
	if err != nil {
		b.t.Fatal(err)
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	u, _ := url.Parse(b.panel)
	for _, c := range b.http.Jar.Cookies(u) {
		if c.Name == "csrf_token" {
			req.Header.Set("X-CSRF-Token", c.Value)
		}
	}
	res, err := b.http.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, res.Header.Get("Location"), string(raw)
}

// through takes a journey the panel has started to the provider and back, and
// returns where the panel then sends the browser.
func (b *browser) through(status int, body string) string {
	b.t.Helper()
	var begun struct {
		URL string `json:"url"`
	}
	if status != http.StatusOK || json.Unmarshal([]byte(body), &begun) != nil || begun.URL == "" {
		b.t.Fatalf("the journey did not start: %d %s", status, body)
	}
	_, callback, _ := b.do("GET", begun.URL, "")
	_, to, _ := b.do("GET", callback, "")
	return to
}

func (b *browser) signedIn() bool {
	status, _, _ := b.do("GET", "/api/me", "")
	return status == http.StatusOK
}

const oidcPassword = "correct horse battery"

func oidcPanel(t *testing.T) (*oidctest.Provider, string) {
	t.Helper()
	p := oidctest.New(t)
	t.Setenv("OIDC_ISSUER", p.URL)
	t.Setenv("OIDC_CLIENT_ID", oidctest.ClientID)
	t.Setenv("OIDC_CLIENT_SECRET", oidctest.ClientSecret)
	t.Setenv("OIDC_NAME", "Casa")
	panel := httptest.NewServer(newTestServer(t, false))
	t.Cleanup(panel.Close)
	status, _, body := newBrowser(t, panel.URL).do("POST", "/api/setup",
		`{"username":"ana","password":"`+oidcPassword+`","confirmPassword":"`+oidcPassword+`"}`)
	if status != http.StatusOK {
		t.Fatalf("setup: %d %s", status, body)
	}
	return p, panel.URL
}

func signedInBrowser(t *testing.T, panel string) *browser {
	t.Helper()
	b := newBrowser(t, panel)
	if status, _, body := b.do("POST", "/api/login", `{"username":"ana","password":"`+oidcPassword+`"}`); status != http.StatusOK {
		t.Fatalf("login: %d %s", status, body)
	}
	return b
}

func link(b *browser) string {
	status, _, body := b.do("POST", "/api/oidc/link", `{"current_password":"`+oidcPassword+`"}`)
	return b.through(status, body)
}

func providerSignIn(b *browser) string {
	status, _, body := b.do("POST", "/api/login/oidc/begin", `{"remember_me":false}`)
	return b.through(status, body)
}

func TestSigningInWithAProvider(t *testing.T) {
	p, panel := oidcPanel(t)

	// Nobody has joined yet: the provider's person is turned away.
	stranger := newBrowser(t, panel)
	if to := providerSignIn(stranger); to != "/login?oidc=unknown" || stranger.signedIn() {
		t.Fatalf("before joining: sent to %q, signed in %v", to, stranger.signedIn())
	}

	owner := signedInBrowser(t, panel)
	if status, _, body := owner.do("POST", "/api/oidc/link", `{"current_password":"not this one"}`); status == http.StatusOK {
		t.Fatalf("joined without the password: %s", body)
	}
	if to := link(owner); to != "/?view=settings&tab=account&sel=oidc&oidc=linked" {
		t.Fatalf("joining sent to %q", to)
	}
	_, _, status := owner.do("GET", "/api/oidc", "")
	for _, want := range []string{`"name":"Casa"`, `"linked":true`, `"email":"ana@casa.example"`} {
		if !strings.Contains(status, want) {
			t.Errorf("status %s does not say %s", status, want)
		}
	}

	visitor := newBrowser(t, panel)
	if to := providerSignIn(visitor); to != "/" || !visitor.signedIn() {
		t.Fatalf("after joining: sent to %q, signed in %v", to, visitor.signedIn())
	}

	// Another person at the provider is still nobody here.
	p.Subject = "subject-2"
	other := newBrowser(t, panel)
	if to := providerSignIn(other); to != "/login?oidc=unknown" || other.signedIn() {
		t.Errorf("another subject: sent to %q, signed in %v", to, other.signedIn())
	}
	p.Subject = "subject-1"

	if code, _, _ := owner.do("POST", "/api/oidc/unlink", `{"current_password":"not the password"}`); code == http.StatusNoContent {
		t.Fatal("disconnected without the password")
	}
	if code, _, body := owner.do("POST", "/api/oidc/unlink", `{"current_password":"`+oidcPassword+`"}`); code != http.StatusNoContent {
		t.Fatalf("unlink: %d %s", code, body)
	}
	gone := newBrowser(t, panel)
	if to := providerSignIn(gone); to != "/login?oidc=unknown" || gone.signedIn() {
		t.Errorf("after disconnecting: sent to %q", to)
	}
}

// A journey belongs to the browser that began it, and is taken once.
func TestAProviderJourneyIsTheBrowsersOwnAndTakenOnce(t *testing.T) {
	_, panel := oidcPanel(t)
	if to := link(signedInBrowser(t, panel)); to != "/?view=settings&tab=account&sel=oidc&oidc=linked" {
		t.Fatalf("joining sent to %q", to)
	}

	starter := newBrowser(t, panel)
	_, _, body := starter.do("POST", "/api/login/oidc/begin", `{}`)
	var begun struct{ URL string }
	if err := json.Unmarshal([]byte(body), &begun); err != nil {
		t.Fatal(err)
	}
	_, callback, _ := starter.do("GET", begun.URL, "")

	thief := newBrowser(t, panel)
	if _, to, _ := thief.do("GET", callback, ""); to != "/login?oidc=expired" || thief.signedIn() {
		t.Fatalf("another browser finished it: sent to %q", to)
	}
	u, _ := url.Parse(callback)
	stateCookie := []*http.Cookie{{Name: "oidc_state", Value: u.Query().Get("state"), Path: "/api/login/oidc/callback"}}
	if _, to, _ := starter.do("GET", callback, ""); to != "/" {
		t.Fatalf("the browser that began it was sent to %q", to)
	}
	again := newBrowser(t, panel)
	again.http.Jar.SetCookies(u, stateCookie)
	if _, to, _ := again.do("GET", callback, ""); to != "/login?oidc=expired" || again.signedIn() {
		t.Errorf("the same answer was taken twice: sent to %q", to)
	}
}

func TestJoiningNeedsTheSessionThatAsked(t *testing.T) {
	p, panel := oidcPanel(t)
	owner := signedInBrowser(t, panel)
	status, _, body := owner.do("POST", "/api/oidc/link", `{"current_password":"`+oidcPassword+`"}`)
	var begun struct{ URL string }
	if status != http.StatusOK || json.Unmarshal([]byte(body), &begun) != nil {
		t.Fatalf("link: %d %s", status, body)
	}
	_, callback, _ := owner.do("GET", begun.URL, "")
	if code, _, _ := owner.do("POST", "/logout", ""); code != http.StatusOK {
		t.Fatalf("logout: %d", code)
	}
	if _, to, _ := owner.do("GET", callback, ""); to != "/login?oidc=expired" {
		t.Errorf("joined after signing out: sent to %q", to)
	}
	p.Deny = true
	if to := providerSignIn(newBrowser(t, panel)); to != "/login?oidc=refused" {
		t.Errorf("a refusal at the provider sent to %q", to)
	}
}

func TestWithoutAProviderItsRoutesAnswerNothing(t *testing.T) {
	panel := httptest.NewServer(newTestServer(t, false))
	defer panel.Close()
	status, _, body := newBrowser(t, panel.URL).do("POST", "/api/setup",
		`{"username":"ana","password":"`+oidcPassword+`","confirmPassword":"`+oidcPassword+`"}`)
	if status != http.StatusOK {
		t.Fatalf("setup: %d %s", status, body)
	}
	b := signedInBrowser(t, panel.URL)
	for _, path := range []string{"/api/oidc", "/api/login/oidc/callback"} {
		if code, _, _ := b.do("GET", path, ""); code != http.StatusNotFound {
			t.Errorf("%s answered %d", path, code)
		}
	}
	if code, _, _ := b.do("POST", "/api/login/oidc/begin", `{"remember_me":false}`); code != http.StatusNotFound {
		t.Errorf("a sign-in with no provider answered %d", code)
	}
}

// send posts a form with a file, as the restore page does.
func (b *browser) send(path string, fields map[string]string, fileField string, file []byte) (int, string) {
	b.t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	for k, v := range fields {
		_ = form.WriteField(k, v)
	}
	part, err := form.CreateFormFile(fileField, "backup.json")
	if err != nil {
		b.t.Fatal(err)
	}
	_, _ = part.Write(file)
	_ = form.Close()
	req, err := http.NewRequest("POST", b.panel+path, &body)
	if err != nil {
		b.t.Fatal(err)
	}
	req.Header.Set("Content-Type", form.FormDataContentType())
	u, _ := url.Parse(b.panel)
	for _, c := range b.http.Jar.Cookies(u) {
		if c.Name == "csrf_token" {
			req.Header.Set("X-CSRF-Token", c.Value)
		}
	}
	res, err := b.http.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(raw)
}

// A link travels in a backup: restoring puts the accounts back under new ids,
// and each has to be joined as it was.
func TestARestoreKeepsTheProviderLinks(t *testing.T) {
	_, panel := oidcPanel(t)
	owner := signedInBrowser(t, panel)
	link(owner)
	code, _, backup := owner.do("POST", "/api/system/backup", `{"current_password":"`+oidcPassword+`"}`)
	if code != http.StatusOK || !strings.Contains(backup, `"identities"`) {
		t.Fatalf("backup: %d, links in it: %v", code, strings.Contains(backup, `"identities"`))
	}
	owner.do("POST", "/api/oidc/unlink", `{"current_password":"`+oidcPassword+`"}`)
	if code, body := owner.send("/api/system/restore", map[string]string{"current_password": oidcPassword}, "backup_file", []byte(backup)); code != http.StatusOK {
		t.Fatalf("restore: %d %s", code, body)
	}
	visitor := newBrowser(t, panel)
	if to := providerSignIn(visitor); to != "/" || !visitor.signedIn() {
		t.Errorf("after restoring: sent to %q, signed in %v", to, visitor.signedIn())
	}
}

// Whoever got into an account may have joined their own provider account to it;
// a new password given by the administrator has to end that too. Deleting the
// account ends it for certain.
func TestTheAdministratorEndsAProviderLink(t *testing.T) {
	p, panel := oidcPanel(t)
	admin := signedInBrowser(t, panel)
	code, _, body := admin.do("POST", "/api/users", `{"username":"pepe","password":"`+oidcPassword+`","admin_password":"`+oidcPassword+`"}`)
	if code >= 300 {
		t.Fatalf("create: %d %s", code, body)
	}
	pepe := newBrowser(t, panel)
	if code, _, body := pepe.do("POST", "/api/login", `{"username":"pepe","password":"`+oidcPassword+`"}`); code != http.StatusOK {
		t.Fatalf("login: %d %s", code, body)
	}
	p.Subject = "pepe-there"
	link(pepe)
	// One account at the provider joins one account here.
	if to := link(admin); to != "/?view=settings&tab=account&sel=oidc&oidc=taken" {
		t.Errorf("joining an account already taken sent to %q", to)
	}

	code, _, body = admin.do("PUT", "/api/users", `{"id":2,"username":"pepe","password":"another long one","admin_password":"`+oidcPassword+`"}`)
	if code >= 300 {
		t.Fatalf("new password: %d %s", code, body)
	}
	after := newBrowser(t, panel)
	if to := providerSignIn(after); to != "/login?oidc=unknown" || after.signedIn() {
		t.Errorf("after a new password: sent to %q, signed in %v", to, after.signedIn())
	}

	again := newBrowser(t, panel)
	again.do("POST", "/api/login", `{"username":"pepe","password":"another long one"}`)
	status, _, out := again.do("POST", "/api/oidc/link", `{"current_password":"another long one"}`)
	again.through(status, out)
	if code, _, body := admin.do("POST", "/api/users/delete", `{"id":2,"admin_password":"`+oidcPassword+`"}`); code >= 300 {
		t.Fatalf("delete: %d %s", code, body)
	}
	gone := newBrowser(t, panel)
	if to := providerSignIn(gone); to != "/login?oidc=unknown" || gone.signedIn() {
		t.Errorf("after deleting the account: sent to %q", to)
	}
}
