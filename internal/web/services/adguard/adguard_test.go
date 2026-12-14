package adguard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// seen is one request the fake AdGuard Home got.
type seen struct {
	method, path, contentType, body string
	user, password                  string
	hasAuth                         bool
}

// fake answers like the AdGuard Home the testdata was captured from
// (adguard/adguardhome:v1.0.2): each GET path with its captured reply, and each
// action with "OK". status picks the status capture; deny, when set, is the
// status every request gets.
type fake struct {
	mu     sync.Mutex
	got    []seen
	status string
	// stats is the stats capture; "" for the one taken from the container.
	stats string
	deny  int
	html  bool
}

func (f *fake) requests() []seen {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]seen(nil), f.got...)
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	user, password, ok := r.BasicAuth()
	f.mu.Lock()
	f.got = append(f.got, seen{r.Method, r.URL.Path, r.Header.Get("Content-Type"), string(body), user, password, ok})
	deny, html, statusFile, statsFile := f.deny, f.html, f.status, f.stats
	f.mu.Unlock()
	if statsFile == "" {
		statsFile = "stats.json"
	}
	if deny != 0 {
		w.WriteHeader(deny)
		return
	}
	if html {
		w.Write([]byte("<html><body>Welcome to nginx!</body></html>"))
		return
	}
	captures := map[string]string{
		"/control/status":              statusFile,
		"/control/stats":               statsFile,
		"/control/filtering/status":    "filtering_status.json",
		"/control/safebrowsing/status": "safebrowsing_status.json",
		"/control/parental/status":     "parental_status.json",
		"/control/safesearch/status":   "safesearch_status.json",
	}
	if r.Method == http.MethodGet {
		name, ok := captures[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		b, err := os.ReadFile(filepath.Join("testdata", name))
		if err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(b)
		return
	}
	// As AdGuard Home does: an empty body declared as JSON is refused.
	if len(body) == 0 && strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
		http.Error(w, `empty body with content-type "application/json" not allowed`, http.StatusUnsupportedMediaType)
		return
	}
	w.Write([]byte("OK"))
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	f := &fake{status: "status.json"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func config(url string, show map[string]bool) services.Config {
	return services.Config{URL: url, Show: show, Values: map[string]string{"username": "admin"}, Secrets: map[string]string{"password": "pa:ss"}}
}

func read(t *testing.T, c services.Config) services.View {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	v, err := adapter{}.Read(ctx, c)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	return v
}

func value(t *testing.T, v services.View, key string) float64 {
	t.Helper()
	for _, k := range v.KPIs {
		if k.Key == key {
			if k.Value == nil {
				t.Fatalf("%s has no value", key)
			}
			return *k.Value
		}
	}
	t.Fatalf("no figure %q in %v", key, v.KPIs)
	return 0
}

func TestAReadingIsWhatAdGuardHomeSaid(t *testing.T) {
	f, url := newFake(t)
	v := read(t, config(url, nil))

	var keys []string
	for _, k := range v.KPIs {
		keys = append(keys, k.Key)
	}
	if got := strings.Join(keys, ","); got != "queries,blocked,share,latency,safebrowsing,parental" {
		t.Errorf("figures shown by default: %s", got)
	}
	// stats.json: 84 queries, 36 blocked, 0.002502 s on average.
	if value(t, v, "queries") != 84 || value(t, v, "blocked") != 36 {
		t.Errorf("counts: %v", v.KPIs)
	}
	if got := value(t, v, "share"); math.Abs(got-100*36.0/84) > 1e-9 {
		t.Errorf("share blocked: %v", got)
	}
	if got := value(t, v, "latency"); math.Abs(got-2.502) > 1e-9 {
		t.Errorf("response time is seconds made milliseconds: %v", got)
	}
	// What a smaller tile drops first: the share and the filters' counts.
	for _, kpi := range v.KPIs {
		if want := kpi.Key == "share" || kpi.Key == "safebrowsing" || kpi.Key == "parental"; kpi.Full != want {
			t.Errorf("%s: full only %v, want %v", kpi.Key, kpi.Full, want)
		}
	}

	if len(v.Charts) != 1 || len(v.Charts[0].Times) != 24 || len(v.Charts[0].Series) != 2 {
		t.Fatalf("one bar an hour over a day: %+v", v.Charts)
	}
	c := v.Charts[0]
	if last := c.Times[23]; last != time.Now().Truncate(time.Hour).UnixMilli() {
		t.Errorf("the last bar is the hour under way: %d", last)
	}
	if c.Times[23]-c.Times[22] != time.Hour.Milliseconds() {
		t.Error("bars are an hour apart")
	}
	if *c.Series[0].Points[23] != 84 || *c.Series[1].Points[23] != 36 {
		t.Errorf("the hour under way: %v %v", *c.Series[0].Points[23], *c.Series[1].Points[23])
	}

	if len(v.Lists) != 2 || v.Lists[0].Key != "top_blocked" || v.Lists[1].Key != "top_clients" {
		t.Fatalf("lists shown by default: %+v", v.Lists)
	}
	if v.Lists[0].Items[0].Label != "ads.example.com" || v.Lists[0].Items[0].Value != 12 || len(v.Lists[0].Items) != 3 {
		t.Errorf("most blocked, in AdGuard Home's order: %+v", v.Lists[0].Items)
	}

	// filtering_status.json: one list on with 202400 rules, one off.
	if v.Status.Tone != "ok" || v.Status.Text != k("on") || len(v.Status.Facts) != 2 ||
		v.Status.Facts[0].Value != 1 || v.Status.Facts[1].Value != 202400 {
		t.Errorf("foot: %+v", v.Status)
	}
	if got := strings.Join(v.Actions, ","); got != "pause,safebrowsing,parental,safesearch" {
		t.Errorf("actions: %s", got)
	}
	if v.Toggles["safebrowsing"] || v.Toggles["parental"] || v.Toggles["safesearch"] {
		t.Errorf("all three filters were off: %v", v.Toggles)
	}
	if v.Note != "v1.0.2" || v.Link != url {
		t.Errorf("note %q link %q", v.Note, v.Link)
	}

	for _, r := range f.requests() {
		if r.method != http.MethodGet || !r.hasAuth || r.user != "admin" || r.password != "pa:ss" {
			t.Errorf("%s %s: auth %v %q %q", r.method, r.path, r.hasAuth, r.user, r.password)
		}
	}
}

func TestAPauseSaysWhenItEnds(t *testing.T) {
	f, url := newFake(t)
	f.status = "status_paused.json" // 59914 ms left
	before := time.Now().UnixMilli()
	v := read(t, config(url, nil))
	if v.Status.Tone != "warn" || v.Status.Text != k("paused") {
		t.Fatalf("status: %+v", v.Status)
	}
	if v.Status.Until < before+59914 || v.Status.Until > time.Now().UnixMilli()+59914 {
		t.Errorf("ends at %d, want about %d", v.Status.Until, before+59914)
	}
	if len(v.Status.Facts) != 0 {
		t.Error("a paused foot has no lists and rules")
	}
	if v.Actions[0] != "resume" {
		t.Errorf("actions: %v", v.Actions)
	}
	for _, r := range f.requests() {
		if r.path == "/control/filtering/status" {
			t.Error("the lists were asked for while paused")
		}
	}
}

func TestWhatItsOwnerTurnsOffIsNotAskedFor(t *testing.T) {
	f, url := newFake(t)
	off := map[string]bool{"act_filters": false, "lists_rules": false, "chart": false, "top_blocked": false,
		"top_clients": false, "status": false, "version": false, "link": false}
	v := read(t, config(url, off))
	for _, r := range f.requests() {
		if r.path != "/control/status" && r.path != "/control/stats" {
			t.Errorf("asked for %s", r.path)
		}
	}
	if len(v.Toggles) != 0 || len(v.Charts) != 0 || len(v.Lists) != 0 || v.Status.Text != "" || v.Note != "" || v.Link != "" {
		t.Errorf("shown anyway: %+v", v)
	}
	if v.Status.Tone != "ok" || len(v.Actions) != 1 || v.Actions[0] != "pause" {
		t.Errorf("the state and its button stay: %+v %v", v.Status, v.Actions)
	}
}

func TestListsHaveTheRowsChosen(t *testing.T) {
	_, url := newFake(t)
	c := config(url, map[string]bool{"top_queried": true})
	c.Values = map[string]string{"rows": "2"}
	v := read(t, c)
	for _, l := range v.Lists {
		if len(l.Items) > 2 {
			t.Errorf("%s has %d rows", l.Key, len(l.Items))
		}
	}
	if v.Lists[2].Key != "top_queried" || len(v.Lists[2].Items) != 2 {
		t.Errorf("most queried: %+v", v.Lists)
	}
}

func TestWhyAReadFails(t *testing.T) {
	f, url := newFake(t)
	f.deny = http.StatusUnauthorized
	ctx := context.Background()
	if _, err := (adapter{}).Read(ctx, config(url, nil)); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a credential refused: %v", err)
	}
	if _, err := (adapter{}).Read(ctx, services.Config{URL: url}); !errors.Is(err, services.ErrAuthRequired) {
		t.Errorf("no credential: %v", err)
	}
	f.mu.Lock()
	f.deny, f.html = 0, true
	f.mu.Unlock()
	if _, err := (adapter{}).Read(ctx, config(url, nil)); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("something that is not AdGuard Home: %v", err)
	}
}

func act(t *testing.T, action, value string) []seen {
	t.Helper()
	f, url := newFake(t)
	if err := (adapter{}).Act(context.Background(), config(url, nil), action, value); err != nil {
		t.Fatalf("%s %s: %v", action, value, err)
	}
	return f.requests()
}

func TestEachActionIsTheCallAdGuardHomeTakes(t *testing.T) {
	cases := []struct {
		action, value, method, path, body string
	}{
		{"pause", "3600000", http.MethodPost, "/control/protection", `{"duration":3600000,"enabled":false}`},
		{"pause", "0", http.MethodPost, "/control/protection", `{"enabled":false}`},
		{"resume", "", http.MethodPost, "/control/protection", `{"enabled":true}`},
		{"safebrowsing", "on", http.MethodPost, "/control/safebrowsing/enable", ``},
		{"parental", "off", http.MethodPost, "/control/parental/disable", ``},
	}
	for _, c := range cases {
		got := act(t, c.action, c.value)
		if len(got) != 1 || got[0].method != c.method || got[0].path != c.path || got[0].body != c.body {
			t.Errorf("%s %s: %+v", c.action, c.value, got)
			continue
		}
		if c.body == "" && got[0].contentType != "" {
			t.Errorf("%s: an empty body went with Content-Type %q", c.action, got[0].contentType)
		}
		if !got[0].hasAuth || got[0].password != "pa:ss" {
			t.Errorf("%s: no credential", c.action)
		}
	}
}

func TestSafeSearchKeepsTheEnginesItsOwnerChose(t *testing.T) {
	got := act(t, "safesearch", "on")
	if len(got) != 2 || got[0].path != "/control/safesearch/status" || got[1].method != http.MethodPut || got[1].path != "/control/safesearch/settings" {
		t.Fatalf("requests: %+v", got)
	}
	var sent map[string]any
	if err := json.Unmarshal([]byte(got[1].body), &sent); err != nil {
		t.Fatal(err)
	}
	// safesearch_status.json: off, with every engine chosen.
	if sent["enabled"] != true || sent["bing"] != true || sent["youtube"] != true || len(sent) != 8 {
		t.Errorf("settings written: %v", sent)
	}
}

func TestARefusedActionSaysSo(t *testing.T) {
	f, url := newFake(t)
	f.deny = http.StatusBadRequest
	if err := (adapter{}).Act(context.Background(), config(url, nil), "resume", ""); !errors.Is(err, services.ErrRefused) {
		t.Errorf("a 400: %v", err)
	}
	f.mu.Lock()
	f.deny = http.StatusUnauthorized
	f.mu.Unlock()
	if err := (adapter{}).Act(context.Background(), config(url, nil), "resume", ""); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a 401: %v", err)
	}
}

func TestEveryTextHasItsTranslations(t *testing.T) {
	_, url := newFake(t)
	running := read(t, config(url, map[string]bool{"top_queried": true, "upstreams": true, "safesearch": true}))
	f, url := newFake(t)
	f.status = "status_paused.json"
	paused := read(t, config(url, nil))
	stopped := services.View{Status: services.Status{Text: k("stopped")}}
	days := services.View{Charts: []services.Chart{activity(stats{TimeUnits: "days", QuerySeries: []float64{1}}, time.Now())}}
	servicetest.CheckLocales(t, filepath.Join("..", "..", "..", "..", "web", "public", "locales"),
		servicetest.Keys(adapter{}.Schema(), running, paused, stopped, days))
}

func TestItIsRegistered(t *testing.T) {
	if _, ok := services.Get("adguard"); !ok {
		t.Fatal("not registered")
	}
	s := adapter{}.Schema()
	for _, a := range s.Actions {
		if a.Option == "" {
			continue
		}
		found := false
		for _, o := range s.Options {
			found = found || o.Key == a.Option
		}
		if !found {
			t.Errorf("%s is shown by option %q, which does not exist", a.ID, a.Option)
		}
	}
}

// A service that answers nothing where the settings should be is not the one
// this widget is for: the action says so, it does not write into nothing.
func TestSafeSearchOnAServiceThatAnswersNothingIsRefused(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("null"))
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := (adapter{}).Act(ctx, config(srv.URL, nil), "safesearch", "on"); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("safesearch on a reply of null: %v, want unsupported", err)
	}
}

// A reply made of nothing but readings is not a day of statistics.
func TestAnActivityOfMoreReadingsThanAChartCanUseIsRefused(t *testing.T) {
	f, url := newFake(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/control/stats" {
			n := services.MaxPoints + 1
			fmt.Fprintf(w, `{"dns_queries":[%s0],"blocked_filtering":[0],"time_units":"hours"}`, strings.Repeat("0,", n-1))
			return
		}
		f.ServeHTTP(w, r)
	}))
	defer srv.Close()
	_ = url
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := (adapter{}).Read(ctx, config(srv.URL, nil)); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("a day of %d readings: %v, want unsupported", services.MaxPoints+1, err)
	}
}
