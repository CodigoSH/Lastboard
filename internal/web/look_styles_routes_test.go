package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
)

func TestSavedStylesAreAnAccountsOwnAndBounded(t *testing.T) {
	srv := newTestServer(t, true)
	ana := asMember(t, srv, "ana", access.Homelab())
	luis := asMember(t, srv, "luis", access.Homelab())
	viewer := asMember(t, srv, "vera", access.Viewer())
	namesOf := func(as func(method, path, body string) *httptest.ResponseRecorder) string {
		t.Helper()
		w := as(http.MethodGet, "/api/look-styles", "")
		if w.Code != http.StatusOK {
			t.Fatalf("GET = %d %s", w.Code, w.Body.String())
		}
		var out struct {
			Styles []struct{ Name string } `json:"styles"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || out.Styles == nil {
			t.Fatalf("GET answered %s (%v)", w.Body.String(), err)
		}
		names := make([]string, len(out.Styles))
		for i, s := range out.Styles {
			names[i] = s.Name
		}
		return strings.Join(names, ",")
	}

	if n := namesOf(ana); n != "" {
		t.Fatalf("a new account saved %q", n)
	}
	two := `{"styles":[{"name":"Living room","content":{"borderColor":"#4ade80","look":{"bg":"tint"}}},{"name":"Plain","content":{}}]}`
	if w := ana(http.MethodPut, "/api/look-styles", two); w.Code != http.StatusNoContent {
		t.Fatalf("saving = %d %s", w.Code, w.Body.String())
	}
	if n := namesOf(ana); n != "Living room,Plain" {
		t.Errorf("ana saved %q", n)
	}
	if n := namesOf(luis); n != "" {
		t.Errorf("one account's styles reached another: %q", n)
	}

	kinds := `{"styles":[{"name":"Living room","kind":"bookmark","content":{}},{"name":"Plain","content":{}}]}`
	if w := ana(http.MethodPut, "/api/look-styles", kinds); w.Code != http.StatusNoContent {
		t.Fatalf("saving with a kind = %d %s", w.Code, w.Body.String())
	}
	if got := ana(http.MethodGet, "/api/look-styles", "").Body.String(); !strings.Contains(got, `"kind":"bookmark"`) || strings.Count(got, `"kind"`) != 1 {
		t.Errorf("the kind of a style is not kept: %s", got)
	}

	many := `{"styles":[` + strings.TrimSuffix(strings.Repeat(`{"name":"a","content":{}},`, 51), ",") + `]}`
	for _, bad := range []string{
		`not json`, `{}`, many,
		`{"styles":[{"name":" ","content":{}}]}`,
		`{"styles":[{"name":"` + strings.Repeat("ñ", 41) + `","content":{}}]}`,
		`{"styles":[{"name":"x","content":"red"}]}`,
		`{"styles":[{"name":"x"}]}`,
		`{"styles":[{"name":"x","kind":"panel","content":{}}]}`,
		`{"styles":[{"name":"x","content":{"a":"` + strings.Repeat("a", 40*1024) + `"}}]}`,
	} {
		if w := ana(http.MethodPut, "/api/look-styles", bad); w.Code != http.StatusBadRequest {
			t.Errorf("%.50s = %d, want 400", bad, w.Code)
		}
	}
	if n := namesOf(ana); n != "Living room,Plain" {
		t.Errorf("a refused list changed what was saved: %q", n)
	}
	if w := ana(http.MethodPut, "/api/look-styles", `{"styles":[{"name":"`+strings.Repeat("ñ", 40)+`","content":{}}]}`); w.Code != http.StatusNoContent {
		t.Errorf("a name of forty letters = %d %s", w.Code, w.Body.String())
	}
	if w := ana(http.MethodPut, "/api/look-styles", `{"styles":[]}`); w.Code != http.StatusNoContent || namesOf(ana) != "" {
		t.Errorf("emptying the list = %d, left %q", w.Code, namesOf(ana))
	}
	for _, m := range []string{http.MethodGet, http.MethodPut} {
		if w := viewer(m, "/api/look-styles", two); w.Code != http.StatusForbidden {
			t.Errorf("%s without editing the board = %d, want 403", m, w.Code)
		}
	}
}
