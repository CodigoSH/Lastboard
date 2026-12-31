package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/oidc/oidctest"
)

// panelWithoutProvider is a panel with its administrator and no OIDC_* set.
func panelWithoutProvider(t *testing.T) (string, *browser) {
	t.Helper()
	for _, name := range []string{"OIDC_ISSUER", "OIDC_CLIENT_ID", "OIDC_CLIENT_SECRET", "OIDC_NAME", "OIDC_REDIRECT_URL"} {
		t.Setenv(name, "")
	}
	panel := httptest.NewServer(newTestServer(t, false))
	t.Cleanup(panel.Close)
	status, _, body := newBrowser(t, panel.URL).do("POST", "/api/setup",
		`{"username":"ana","password":"`+oidcPassword+`","confirmPassword":"`+oidcPassword+`"}`)
	if status != http.StatusOK {
		t.Fatalf("setup: %d %s", status, body)
	}
	return panel.URL, signedInBrowser(t, panel.URL)
}

func providerForm(issuer, secret, password string) string {
	raw, _ := json.Marshal(map[string]string{
		"name": "Casa", "issuer": issuer, "client_id": oidctest.ClientID,
		"client_secret": secret, "current_password": password,
	})
	return string(raw)
}

func save(b *browser, issuer, secret string) (int, string) {
	status, _, body := b.do("PUT", "/api/oidc/provider", providerForm(issuer, secret, oidcPassword))
	return status, body
}

func shown(t *testing.T, b *browser) map[string]any {
	t.Helper()
	status, _, body := b.do("GET", "/api/oidc/provider", "")
	if status != http.StatusOK {
		t.Fatalf("read: %d %s", status, body)
	}
	if strings.Contains(body, "odd+characters") {
		t.Fatalf("the secret was sent back: %s", body)
	}
	var out map[string]any
	if err := json.Unmarshal([]byte(body), &out); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestAnAdministratorSavesTheProvider(t *testing.T) {
	p := oidctest.New(t)
	panel, admin := panelWithoutProvider(t)

	if got := shown(t, admin); got["source"] != "none" || got["redirect_url"] != panel+"/api/login/oidc/callback" {
		t.Fatalf("before: %v", got)
	}
	if status, _, _ := admin.do("PUT", "/api/oidc/provider", providerForm(p.URL, oidctest.ClientSecret, "not this one")); status != http.StatusUnauthorized {
		t.Errorf("a wrong password answered %d", status)
	}
	status, body := save(admin, p.URL+"/elsewhere", oidctest.ClientSecret)
	if status != http.StatusUnprocessableEntity || !strings.Contains(body, `"oidc.no_provider"`) || !strings.Contains(body, `"status":404`) {
		t.Errorf("an address with no provider: %d %s", status, body)
	}
	if status, body := save(admin, "not an address", oidctest.ClientSecret); status != http.StatusBadRequest {
		t.Errorf("not an address: %d %s", status, body)
	}
	if got := shown(t, admin); got["source"] != "none" {
		t.Fatalf("something was saved: %v", got)
	}

	if status, body := save(admin, p.URL, oidctest.ClientSecret); status != http.StatusNoContent {
		t.Fatalf("save: %d %s", status, body)
	}
	if got := shown(t, admin); got["source"] != "settings" || got["name"] != "Casa" || got["has_secret"] != true {
		t.Fatalf("after: %v", got)
	}
	// It works without a restart.
	if to := link(admin); !strings.HasSuffix(to, "oidc=linked") {
		t.Fatalf("joining sent to %q", to)
	}
	visitor := newBrowser(t, panel)
	if to := providerSignIn(visitor); to != "/" || !visitor.signedIn() {
		t.Fatalf("sign in: sent to %q, signed in %v", to, visitor.signedIn())
	}

	// Saving again without typing the secret keeps it, for the same provider only.
	if status, body := save(admin, p.URL, ""); status != http.StatusNoContent {
		t.Errorf("keeping the secret: %d %s", status, body)
	}
	other := oidctest.New(t)
	if status, body := save(admin, other.URL, ""); status != http.StatusBadRequest {
		t.Errorf("the secret was carried to another provider: %d %s", status, body)
	}

	// It travels in a backup, and comes back with a restore.
	code, _, backup := admin.do("POST", "/api/system/backup", `{"current_password":"`+oidcPassword+`"}`)
	if code != http.StatusOK || !strings.Contains(backup, "oidc_provider") {
		t.Fatalf("backup: %d %.200s", code, backup)
	}
	if status, _, body := admin.do("DELETE", "/api/oidc/provider", `{"current_password":"`+oidcPassword+`"}`); status != http.StatusNoContent {
		t.Fatalf("remove: %d %s", status, body)
	}
	if code, body := admin.send("/api/system/restore", map[string]string{"current_password": oidcPassword}, "backup_file", []byte(backup)); code != http.StatusOK {
		t.Fatalf("restore: %d %s", code, body)
	}
	admin = signedInBrowser(t, panel)
	if got := shown(t, admin); got["source"] != "settings" || got["has_secret"] != true {
		t.Fatalf("after restoring: %v", got)
	}

	if status, _, _ := admin.do("DELETE", "/api/oidc/provider", `{"current_password":"not this one"}`); status != http.StatusUnauthorized {
		t.Errorf("removing with a wrong password answered %d", status)
	}
	if status, _, body := admin.do("DELETE", "/api/oidc/provider", `{"current_password":"`+oidcPassword+`"}`); status != http.StatusNoContent {
		t.Fatalf("remove: %d %s", status, body)
	}
	if status, _, _ := admin.do("GET", "/api/oidc", ""); status != http.StatusNotFound {
		t.Errorf("with the provider removed, /api/oidc answered %d", status)
	}
}

func TestASignInOnItsWayIsDroppedWhenTheProviderChanges(t *testing.T) {
	p := oidctest.New(t)
	panel, admin := panelWithoutProvider(t)
	if status, body := save(admin, p.URL, oidctest.ClientSecret); status != http.StatusNoContent {
		t.Fatalf("save: %d %s", status, body)
	}
	link(admin)

	visitor := newBrowser(t, panel)
	_, _, answer := visitor.do("POST", "/api/login/oidc/begin", `{"remember_me":false}`)
	var begun struct{ URL string }
	if err := json.Unmarshal([]byte(answer), &begun); err != nil {
		t.Fatal(err)
	}
	_, callback, _ := visitor.do("GET", begun.URL, "")
	if status, body := save(admin, p.URL, ""); status != http.StatusNoContent {
		t.Fatalf("save: %d %s", status, body)
	}
	if _, to, _ := visitor.do("GET", callback, ""); to != "/login?oidc=expired" || visitor.signedIn() {
		t.Errorf("sent to %q, signed in %v", to, visitor.signedIn())
	}
}

func TestOnlyAnAdministratorReachesTheProvider(t *testing.T) {
	p := oidctest.New(t)
	panel, admin := panelWithoutProvider(t)
	if status, _, body := admin.do("POST", "/api/users", `{"username":"pepe","password":"`+oidcPassword+`","admin_password":"`+oidcPassword+`"}`); status >= 300 {
		t.Fatalf("add: %d %s", status, body)
	}
	pepe := newBrowser(t, panel)
	if status, _, body := pepe.do("POST", "/api/login", `{"username":"pepe","password":"`+oidcPassword+`"}`); status != http.StatusOK {
		t.Fatalf("login: %d %s", status, body)
	}
	for _, method := range []string{"GET", "PUT", "DELETE"} {
		if status, _, _ := pepe.do(method, "/api/oidc/provider", providerForm(p.URL, oidctest.ClientSecret, oidcPassword)); status != http.StatusForbidden {
			t.Errorf("%s answered %d", method, status)
		}
	}
}

func TestTheServerSettingsComeBeforeThePage(t *testing.T) {
	p, panel := oidcPanel(t)
	admin := signedInBrowser(t, panel)
	if got := shown(t, admin); got["source"] != "server" || got["issuer"] != p.URL {
		t.Fatalf("shown: %v", got)
	}
	if status, _ := save(admin, p.URL, oidctest.ClientSecret); status != http.StatusConflict {
		t.Errorf("saving over the server's answered %d", status)
	}
	if status, _, _ := admin.do("DELETE", "/api/oidc/provider", `{"current_password":"`+oidcPassword+`"}`); status != http.StatusConflict {
		t.Errorf("removing the server's answered %d", status)
	}
}
