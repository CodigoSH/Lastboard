package myspeed

import (
	"context"
	"errors"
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

type seen struct {
	method, path, query, password, body string
}

// fake answers as MySpeed 1.0.9 did (germannewsmaker/myspeed:1.0.9): each
// GET path with its captured reply. config, status and tests pick those
// captures ("" for no tests); deny, when set, is what every request gets;
// refuse is what an action gets.
type fake struct {
	mu       sync.Mutex
	got      []seen
	config   string
	status   string
	tests    string
	deny     int
	refuse   int
	noVer    bool
	notFound bool
}

func (f *fake) requests() []seen {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]seen(nil), f.got...)
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.got = append(f.got, seen{r.Method, r.URL.Path, r.URL.RawQuery, r.Header.Get("password"), string(body)})
	cf, st, tests, deny, refuse, noVer, notFound := f.config, f.status, f.tests, f.deny, f.refuse, f.noVer, f.notFound
	f.mu.Unlock()
	if deny != 0 {
		w.WriteHeader(deny)
		w.Write([]byte(`{"message":"Please provide the correct password in the header"}`))
		return
	}
	if notFound {
		w.Write([]byte("<html><body>Welcome to nginx!</body></html>"))
		return
	}
	captures := map[string]string{
		"/api/config":            cf,
		"/api/speedtests/status": st,
		"/api/speedtests":        tests,
		"/api/info/version":      "version.json",
	}
	if noVer {
		delete(captures, "/api/info/version")
	}
	if r.Method == http.MethodGet {
		name, ok := captures[r.URL.Path]
		if !ok {
			http.Error(w, `{"message":"Route not found"}`, http.StatusNotFound)
			return
		}
		b := []byte("[]")
		if name != "" {
			var err error
			if b, err = os.ReadFile(filepath.Join("testdata", name)); err != nil {
				http.Error(w, err.Error(), 500)
				return
			}
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write(b)
		return
	}
	if refuse != 0 {
		http.Error(w, `{"message":"No provider selected"}`, refuse)
		return
	}
	w.Write([]byte(`{"message":"ok"}`))
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	f := &fake{config: "config.json", status: "status.json", tests: "speedtests.json"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func config(url string, show map[string]bool) services.Config {
	return services.Config{URL: url, Show: show, Secrets: map[string]string{"password": "s3cret"}}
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

func near(a, b float64) bool { return math.Abs(a-b) < 0.001 }

func TestAReadingIsWhatMySpeedSaid(t *testing.T) {
	f, url := newFake(t)
	v := read(t, config(url, nil))

	// The last test that did not fail, as MySpeed gave it, in Mb/s and ms.
	want := []struct {
		key, unit string
		value     float64
	}{{"down", "Mb/s", 918.1}, {"up", "Mb/s", 231.33}, {"ping", "ms", 18}}
	if len(v.KPIs) != len(want) {
		t.Fatalf("figures %+v; 1.0.9 measures no jitter, so it has no place", v.KPIs)
	}
	for i, w := range want {
		k := v.KPIs[i]
		if k.Key != w.key || k.Value == nil || !near(*k.Value, w.value) || k.Unit != w.unit || k.Decimals != 0 {
			t.Errorf("figure %d = %+v, want %+v", i, k, w)
		}
	}
	if v.KPIs[0].Arrow != "down" || v.KPIs[1].Arrow != "up" {
		t.Errorf("arrows: %q %q", v.KPIs[0].Arrow, v.KPIs[1].Arrow)
	}

	if len(v.Charts) != 1 {
		t.Fatalf("charts %+v", v.Charts)
	}
	ch := v.Charts[0]
	if ch.Kind != "lines" || ch.Title != k("days_7") || len(ch.Times) != 50 || len(ch.Series) != 2 {
		t.Fatalf("chart %s %s, %d times, %d series", ch.Kind, ch.Title, len(ch.Times), len(ch.Series))
	}
	oldest, _ := time.Parse(time.RFC3339, "2026-12-03T03:00:00.000Z")
	newest, _ := time.Parse(time.RFC3339, "2026-12-09T06:00:00.000Z")
	if ch.Times[0] != oldest.UnixMilli() || ch.Times[49] != newest.UnixMilli() {
		t.Errorf("the chart runs from the oldest test to the newest: %d … %d", ch.Times[0], ch.Times[49])
	}
	if ch.Series[0].Tone != "ok" || ch.Series[1].Tone != "accent" {
		t.Errorf("download is green and upload the accent: %q %q", ch.Series[0].Tone, ch.Series[1].Tone)
	}
	if ch.Series[0].Points[46] != nil || ch.Series[0].Points[49] == nil || !near(*ch.Series[0].Points[49], 918.1) {
		t.Errorf("the failed test is a gap and the last one is where it was")
	}

	rows := v.Table.Rows
	spreads := [][3]float64{{520.1, 717.1106, 918.1}, {183, 244.3292, 307.42}, {8, 20.3673, 30}}
	for i, s := range spreads {
		for j := range s {
			if got := rows[i].Values[j]; got == nil || math.Abs(*got-s[j]) > 0.001 {
				t.Errorf("row %s column %d = %v, want %v (the failed test, all zeros, left out)", rows[i].Label, j, got, s[j])
			}
		}
	}
	if rows[0].Label != "↓" || rows[1].Label != "↑" || rows[2].Label != k("ping") {
		t.Errorf("row labels: %q %q %q", rows[0].Label, rows[1].Label, rows[2].Label)
	}

	r := v.Runs
	if r.Total != 50 || r.Failed != 1 || len(r.Marks) != marks || r.Marks[44] || !r.Marks[45] {
		t.Errorf("runs %d/%d, %d marks; the failure is the 45th of the last 48", r.Total, r.Failed, len(r.Marks))
	}

	if v.Status.Tone != "ok" || v.Status.Text != "" || v.Status.At != newest.UnixMilli() {
		t.Errorf("status %+v: running, said by when the last test was", v.Status)
	}
	if len(v.Actions) != 2 || v.Actions[0] != "run" || v.Actions[1] != "pause" {
		t.Errorf("actions %v", v.Actions)
	}
	if v.Note != "v1.0.9" || v.Link != url {
		t.Errorf("note %q link %q", v.Note, v.Link)
	}

	for _, s := range f.requests() {
		if s.password != "s3cret" {
			t.Errorf("%s went without the password", s.path)
		}
		if s.path == "/api/speedtests" && s.query != "hours=168&limit=2000" {
			t.Errorf("the tests of seven days, every one: %q", s.query)
		}
	}
}

func TestASlowLineKeepsItsTenths(t *testing.T) {
	if k := speed("x", "down", services.Num(5.4)); k.Decimals != 1 {
		t.Errorf("5.4 Mb/s drawn with %d decimals", k.Decimals)
	}
	if k := speed("x", "down", services.Num(54.3)); k.Decimals != 1 {
		t.Errorf("54.3 Mb/s drawn with %d decimals", k.Decimals)
	}
	if k := speed("x", "down", services.Num(100)); k.Decimals != 0 {
		t.Errorf("100 Mb/s drawn with %d decimals", k.Decimals)
	}
}

func TestThePeriodIsTheOneChosen(t *testing.T) {
	for period, want := range map[string]string{"1d": "hours=24&limit=2000", "30d": "hours=720&limit=2000", "nonsense": "hours=168&limit=2000"} {
		f, url := newFake(t)
		c := config(url, nil)
		c.Values = map[string]string{"period": period}
		v := read(t, c)
		var q string
		for _, s := range f.requests() {
			if s.path == "/api/speedtests" {
				q = s.query
			}
		}
		if q != want {
			t.Errorf("%s asked %q, want %q", period, q, want)
		}
		if period == "1d" && v.Charts[0].Title != k("last_24h") {
			t.Errorf("1d chart title %q", v.Charts[0].Title)
		}
	}
}

func TestPausedRunningAndLookingOnly(t *testing.T) {
	f, url := newFake(t)

	f.status = "status_paused.json"
	v := read(t, config(url, nil))
	if v.Status.Tone != "warn" || v.Status.Text != k("paused") || v.Status.At != 0 || len(v.Actions) != 1 || v.Actions[0] != "resume" {
		t.Errorf("paused: %+v %v", v.Status, v.Actions)
	}

	f.status = "status_running.json"
	v = read(t, config(url, nil))
	if v.Status.Tone != "busy" || v.Status.Text != k("testing") || v.Status.At != 0 || len(v.Actions) != 0 {
		t.Errorf("a test running: %+v %v", v.Status, v.Actions)
	}

	// No password where anybody may look: the figures, and no buttons.
	f.status, f.config = "status.json", "view_config.json"
	c := config(url, nil)
	c.Secrets = nil
	v = read(t, c)
	if len(v.KPIs) == 0 || len(v.Actions) != 0 {
		t.Errorf("looking only: %d figures, actions %v", len(v.KPIs), v.Actions)
	}
}

func TestWhatItsOwnerTurnsOffIsNotAskedFor(t *testing.T) {
	f, url := newFake(t)
	off := map[string]bool{"down": false, "up": false, "chart": false, "table": false, "runs": false,
		"when": false, "status": false, "version": false, "link": false}
	f.status = "status_paused.json"
	v := read(t, config(url, off))
	if len(v.KPIs) != 1 || v.Charts != nil || v.Table != nil || v.Runs != nil || v.Note != "" || v.Link != "" {
		t.Errorf("only ping should be left: %+v", v)
	}
	if v.Status.Text != "" || v.Status.At != 0 || v.Status.Tone != "warn" {
		t.Errorf("the status line said nothing, but its dot stays: %+v", v.Status)
	}
	for _, s := range f.requests() {
		if s.path == "/api/info/version" {
			t.Error("the version was asked for with it off")
		}
	}

	v = read(t, config(url, map[string]bool{"chart_ping": true}))
	if len(v.Charts[0].Series) != 3 || v.Charts[0].Series[2].Label != k("ping") {
		t.Errorf("ping on the chart: %+v", v.Charts[0].Series)
	}
	// The units a value pointed at on the chart is written with.
	if u := []string{v.Charts[0].Series[0].Unit, v.Charts[0].Series[1].Unit, v.Charts[0].Series[2].Unit}; u[0] != "Mb/s" || u[1] != "Mb/s" || u[2] != "ms" {
		t.Errorf("chart units %q", u)
	}
}

func TestNoTestsYet(t *testing.T) {
	f, url := newFake(t)
	f.tests = ""
	v := read(t, config(url, nil))
	if len(v.KPIs) != 4 || v.KPIs[0].Value != nil || v.KPIs[3].Key != "jitter" {
		t.Errorf("with no test every figure is unknown, jitter included: %+v", v.KPIs)
	}
	if v.Charts != nil || v.Table.Rows[0].Values[1] != nil || v.Runs.Total != 0 || v.Status.At != 0 {
		t.Errorf("no tests: %+v", v)
	}
}

func TestWhyAReadFails(t *testing.T) {
	f, url := newFake(t)

	f.deny = http.StatusUnauthorized
	c := config(url, nil)
	c.Secrets = nil
	if _, err := (adapter{}).Read(context.Background(), c); !errors.Is(err, services.ErrAuthRequired) {
		t.Errorf("no password where one is needed: %v", err)
	}
	if _, err := (adapter{}).Read(context.Background(), config(url, nil)); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong password: %v", err)
	}

	// Where anybody may look, a wrong password is answered as a look: it is still wrong.
	f.deny, f.config = 0, "view_config.json"
	if _, err := (adapter{}).Read(context.Background(), config(url, nil)); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong password let through as a look: %v", err)
	}

	// JSON, but not MySpeed's settings: nothing says whether the password counts.
	f.config = "version.json"
	if _, err := (adapter{}).Read(context.Background(), config(url, nil)); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("settings without viewMode: %v", err)
	}

	f.config, f.notFound = "config.json", true
	if _, err := (adapter{}).Read(context.Background(), config(url, nil)); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("not MySpeed: %v", err)
	}

	// An older MySpeed with no version route still reads.
	f.notFound, f.noVer = false, true
	if v := read(t, config(url, nil)); v.Note != "" || len(v.KPIs) == 0 {
		t.Errorf("no version: %+v", v)
	}
}

func TestEachActionIsTheCallMySpeedTakes(t *testing.T) {
	for action, want := range map[string]seen{
		"run":    {"POST", "/api/speedtests/run", "", "s3cret", ""},
		"pause":  {"POST", "/api/speedtests/pause", "", "s3cret", `{"resumeIn":-1}`},
		"resume": {"POST", "/api/speedtests/continue", "", "s3cret", ""},
	} {
		f, url := newFake(t)
		if err := (adapter{}).Act(context.Background(), config(url, nil), action, ""); err != nil {
			t.Fatalf("%s: %v", action, err)
		}
		got := f.requests()
		if len(got) != 1 || got[0] != want {
			t.Errorf("%s sent %+v, want %+v", action, got, want)
		}
	}
	_, url := newFake(t)
	if err := (adapter{}).Act(context.Background(), config(url, nil), "reboot", ""); err == nil {
		t.Error("an action it does not have was taken")
	}
}

func TestARefusedActionSaysSo(t *testing.T) {
	f, url := newFake(t)
	f.refuse = http.StatusGone
	if err := (adapter{}).Act(context.Background(), config(url, nil), "run", ""); !errors.Is(err, services.ErrRefused) {
		t.Errorf("paused or no provider: %v", err)
	}
	f.refuse, f.deny = 0, http.StatusUnauthorized
	if err := (adapter{}).Act(context.Background(), config(url, nil), "pause", ""); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a password that only looks: %v", err)
	}
}

func TestEveryTextHasItsTranslations(t *testing.T) {
	f, url := newFake(t)
	views := []services.View{read(t, config(url, map[string]bool{"chart_ping": true}))}
	for _, st := range []string{"status_paused.json", "status_running.json"} {
		f.status = st
		views = append(views, read(t, config(url, nil)))
	}
	f.tests = ""
	views = append(views, read(t, config(url, nil)))
	servicetest.CheckLocales(t, "../../../../web/public/locales", servicetest.Keys(adapter{}.Schema(), views...))
}

func TestItIsRegistered(t *testing.T) {
	if _, ok := services.Get("myspeed"); !ok {
		t.Fatal("myspeed is not registered")
	}
}

// A reply made of nothing but tests is not a period of speed tests.
func TestMoreTestsThanTheLimitAskedForAreRefused(t *testing.T) {
	f, _ := newFake(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/speedtests" {
			one := `{"created":"2026-01-01T00:00:00Z"}`
			w.Write([]byte("[" + strings.Repeat(one+",", services.MaxPoints) + one + "]"))
			return
		}
		f.ServeHTTP(w, r)
	}))
	defer srv.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := (adapter{}).Read(ctx, config(srv.URL, nil)); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("%d tests: %v, want unsupported", services.MaxPoints+1, err)
	}
}
