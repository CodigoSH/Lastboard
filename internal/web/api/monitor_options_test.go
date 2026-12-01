package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

func TestAcceptedCodesAreReadAsCodesAndRanges(t *testing.T) {
	ranges, ok := parseCodes(" 200-299, 401 ,503")
	if !ok {
		t.Fatal("a normal list was refused")
	}
	o := checkOptions{accept: ranges}
	for code, want := range map[int]bool{200: true, 250: true, 299: true, 300: false, 401: true, 404: false, 503: true} {
		if o.accepts(code) != want {
			t.Errorf("accepts(%d) = %v, want %v", code, !want, want)
		}
	}
	if r, ok := parseCodes("  "); !ok || r != nil {
		t.Errorf("empty = %v, %v; want no list", r, ok)
	}
	for _, bad := range []string{"abc", "99", "600", "300-200", "200-", "200,,401", "200;401", strings.Repeat("200,", 21) + "200"} {
		if _, ok := parseCodes(bad); ok {
			t.Errorf("%q was accepted", bad)
		}
	}
}

// With nothing chosen a check is what it was.
func TestWithoutOptionsAnythingBelow500IsAccepted(t *testing.T) {
	var o checkOptions
	if !o.accepts(404) || o.accepts(500) {
		t.Error("the default changed")
	}
}

func answering(t *testing.T, head, get int) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.WriteHeader(head)
			return
		}
		w.WriteHeader(get)
	}))
	t.Cleanup(srv.Close)
	return srv
}

// goneURL is an address with nothing listening on it. Ask for it once every
// other server of the test is up: its port is free again, and a server started
// afterwards can be given the same one and answer for it.
func goneURL() string {
	srv := httptest.NewServer(http.NotFoundHandler())
	srv.Close()
	return srv.URL
}

func options(t *testing.T, kind, codes string) checkOptions {
	t.Helper()
	o, ok := checkOptionsOf(kind, codes)
	if !ok {
		t.Fatalf("options %q %q refused", kind, codes)
	}
	return o
}

func TestEachKindOfCheckDecidesItsOwnWay(t *testing.T) {
	hangsUp := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { panic(http.ErrAbortHandler) }))
	defer hangsUp.Close()

	type check struct {
		url, kind, codes string
		up               bool
		code             int
	}
	cases := map[string]check{
		"port only: an open port is up, whatever it would answer":  {answering(t, 503, 503).URL, "tcp", "", true, 0},
		"http only: the port does not stand in for an answer":      {hangsUp.URL, "http", "", false, 0},
		"http only: a 500 is down":                                 {answering(t, 500, 500).URL, "http", "", false, 500},
		"http only: HEAD refused, GET answers":                     {answering(t, 500, 200).URL, "http", "", true, 200},
		"automatic still falls back to the port":                   {hangsUp.URL, "", "", true, 0},
		"codes: one that is listed is up":                          {answering(t, 401, 401).URL, "", "200,401", true, 401},
		"codes: one that is not is down, without the port":         {answering(t, 404, 404).URL, "", "200-299", false, 404},
		"codes: GET is asked before giving up on HEAD":             {answering(t, 405, 200).URL, "", "200", true, 200},
		"codes: a listed gateway code is what was asked for":       {answering(t, 503, 503).URL, "", "503", true, 503},
		"codes: with no answer, automatic still looks at the port": {hangsUp.URL, "", "200", true, 0},
	}
	cases["port only: a closed port is down"] = check{goneURL(), "tcp", "", false, 0}
	for name, tc := range cases {
		up, latency, code, _ := probeCheck(context.Background(), tc.url, options(t, tc.kind, tc.codes), nil)
		if up != tc.up || code != tc.code {
			t.Errorf("%s: up=%v code=%d, want up=%v code=%d", name, up, code, tc.up, tc.code)
		}
		if up != (latency != nil) {
			t.Errorf("%s: latency %v does not go with up=%v", name, latency, up)
		}
	}
}

func TestPortOnlySaysWhyWhenDownAndNothingWhenUp(t *testing.T) {
	open := answering(t, 200, 200)
	if _, _, _, reason := probeCheck(context.Background(), open.URL, options(t, "tcp", ""), nil); reason != "" {
		t.Errorf("an open port asked for as a port check carries the reason %q", reason)
	}
	closed := httptest.NewServer(http.NotFoundHandler())
	url := closed.URL
	closed.Close()
	if _, _, _, reason := probeCheck(context.Background(), url, options(t, "tcp", ""), nil); reason != "refused" {
		t.Errorf("reason = %q, want refused", reason)
	}
}

func TestABookmarkWithOptionsNobodyCanReadIsRefused(t *testing.T) {
	for content, ok := range map[string]bool{
		`{"label":"a","url":"http://a","checkType":"tcp"}`:                  true,
		`{"label":"a","url":"http://a","checkType":"","okCodes":"200-204"}`: true,
		`{"label":"a","url":"http://a","checkType":"ping"}`:                 false,
		`{"label":"a","url":"http://a","okCodes":"all"}`:                    false,
	} {
		if err := validateContent("bookmark", content); (err == nil) != ok {
			t.Errorf("%s: err = %v, want accepted=%v", content, err, ok)
		}
	}
}

// A board with one address on two bookmarks, each checked its own way, asks
// once for each way and says how: the answer follows what was asked, not the
// bookmark that happens to be read last. An older tab, which says nothing, is
// answered from the bookmarks.
func TestAQuestionThatSaysHowToCheckIsAnsweredThatWay(t *testing.T) {
	srv := answering(t, 404, 404)
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	userID := ownerOf(t, store, id)
	content, _ := json.Marshal(map[string]any{"label": "a", "url": srv.URL, "statusCheck": true, "okCodes": "200"})
	if _, err := db.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), id); err != nil {
		t.Fatal(err)
	}
	secret := []byte("a test secret of thirty-two bytes")
	var generation int
	if err := db.QueryRow(`SELECT password_version FROM users WHERE id = ?`, userID).Scan(&generation); err != nil {
		t.Fatal(err)
	}
	token, _, err := middleware.CreateSession(context.Background(), db, secret, httptest.NewRequest("GET", "/", nil),
		middleware.NewSession{UserID: userID, Generation: generation, Expiry: time.Now().Add(time.Hour)})
	if err != nil {
		t.Fatal(err)
	}
	handler := &DashboardHandler{DB: db}
	signedIn := middleware.AuthRequired(db, secret)(http.HandlerFunc(handler.CheckHealthBatch))
	post := func(body string) (int, string) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/dashboard/health/batch", strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: "session_token", Value: token})
		r.AddCookie(&http.Cookie{Name: "csrf_token", Value: "t"})
		r.Header.Set("X-CSRF-Token", "t")
		w := httptest.NewRecorder()
		signedIn.ServeHTTP(w, r)
		return w.Code, strings.TrimSpace(w.Body.String())
	}
	ask := func(check string) string {
		t.Helper()
		code, body := post(fmt.Sprintf(`{"urls":[%q]%s}`, srv.URL, check))
		if check == "" { // an older tab: the answer by address, as it always was
			var out map[string]string
			if err := json.Unmarshal([]byte(body), &out); err != nil {
				t.Fatalf("answered %d %s", code, body)
			}
			return out[srv.URL]
		}
		var out []string
		if err := json.Unmarshal([]byte(body), &out); err != nil || len(out) != 1 {
			t.Fatalf("answered %d %s, want a list of one", code, body)
		}
		return out[0]
	}
	for check, want := range map[string]string{
		"":                                   "down", // the bookmark's own: only 200
		`,"checks":[{"type":"","codes":""}]`: "up",   // automatic: a 404 answers
		`,"checks":[{"type":"http","codes":"404"}]`: "up",
		`,"checks":[{"type":"http","codes":"500"}]`: "down",
		`,"checks":[{"type":"ping","codes":"x"}]`:   "up", // unreadable is automatic, as in the monitor
	} {
		if got := ask(check); got != want {
			t.Errorf("asked with %q: %s, want %s", check, got, want)
		}
	}

	// Each address is checked as its own place in the list says, and a list
	// that does not match the addresses is refused.
	other := answering(t, 404, 404)
	both := fmt.Sprintf(`{"urls":[%q,%q],"checks":[{"type":"http","codes":"404"},{"type":"http","codes":"500"}]}`, srv.URL, other.URL)
	if code, out := post(both); code != http.StatusOK || out != `["up","down"]` {
		t.Errorf("two addresses, each its own way = %d %s", code, out)
	}
	// One address twice, checked two ways, in one request.
	twice := fmt.Sprintf(`{"urls":[%q,%q],"checks":[{"type":"http","codes":"500"},{"type":"http","codes":"404"}]}`, srv.URL, srv.URL)
	if code, out := post(twice); code != http.StatusOK || out != `["down","up"]` {
		t.Errorf("one address, two ways = %d %s", code, out)
	}
	for _, short := range []string{
		fmt.Sprintf(`{"urls":[%q,%q],"checks":[{"type":"","codes":""}]}`, srv.URL, other.URL),
		fmt.Sprintf(`{"urls":[%q],"checks":[]}`, srv.URL),
	} {
		if code, out := post(short); code != http.StatusBadRequest {
			t.Errorf("%s = %d %s, want it refused", short, code, out)
		}
	}
}

// The monitor and the status dots read the same options, from the account's own
// bookmarks.
func TestTheMonitorAndTheStatusDotsReadTheSameOptions(t *testing.T) {
	srv := answering(t, 404, 404)
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	store := NewMonitorStore(db)
	id := seedItem(t, store)
	userID := ownerOf(t, store, id)
	content, _ := json.Marshal(map[string]any{"label": "a", "url": srv.URL, "statusCheck": true, "okCodes": "200"})
	if _, err := db.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), id); err != nil {
		t.Fatal(err)
	}

	items, err := store.MonitoredItemsForUser(userID)
	if err != nil || len(items) != 1 || items[0].Check.accepts(404) || !items[0].Check.accepts(200) {
		t.Fatalf("monitored items: %+v, %v", items, err)
	}

	handler := &DashboardHandler{DB: db}
	if got := handler.statuses(context.Background(), userID, []string{srv.URL}); got[srv.URL] != "down" {
		t.Errorf("the owner's dot = %v, want down: 404 is not among the accepted codes", got)
	}
	if got := handler.statuses(context.Background(), userID+1000, []string{srv.URL}); got[srv.URL] != "up" {
		t.Errorf("another account's dot = %v: it took options that are not its own", got)
	}
}
