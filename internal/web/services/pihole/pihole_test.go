package pihole

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// noon is when these tests are.
var noon = time.Date(2026, 12, 28, 12, 20, 0, 0, time.UTC)

type m = map[string]any

// fake is an invented Pi-hole that answers as 6.7 does: a session for the right
// password, as many as it has room for, 401 to any other, and lists without
// names when its privacy level says so.
type fake struct {
	mu       sync.Mutex
	password string // "" when it has none
	code     bool   // it asks for a code besides
	seats    int
	open     map[string]bool
	logins   int
	status   int    // what every request gets, when set
	page     string // what every request gets, when it is not a Pi-hole
	blocking string
	timer    any
	total    float64
	stopped  float64
	gravity  m
	hides    []string // the paths whose names it keeps to itself
	lists    []m
	messages []m
	version  m
	cpu      float64
	heat     m
	slow     time.Duration // how long an update takes
	refuse   int           // what an action gets, when set
	bodies   []string
	names    map[string][]m // a ranking of its own, by its path and what it is of
	history  []m            // and an activity
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	was := clock
	clock = func() time.Time { return noon }
	t.Cleanup(func() { clock = was })
	f := &fake{password: "good", seats: 16, open: map[string]bool{}, blocking: "enabled", total: 50000, stopped: 11500, cpu: 7.2,
		gravity: m{"domains_being_blocked": 312480, "last_update": noon.Add(-31 * time.Hour).Unix()}}
	f.lists = []m{
		{"address": "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts", "comment": "Added during install", "enabled": true, "type": "block", "number": 171204, "status": 2},
		{"address": "https://lists.example/kids.txt", "comment": "Kids", "enabled": false, "type": "block", "number": 90, "status": 1},
		{"address": "https://lists.example/tv/smart.txt", "comment": nil, "enabled": true, "type": "block", "number": 0, "status": 4},
		{"address": "https://lists.example/new.txt", "comment": "New", "enabled": true, "type": "block", "number": 0, "status": 0},
		{"address": "https://lists.example/old.txt", "comment": "Phishing", "enabled": true, "type": "block", "number": 44966, "status": 3},
		{"address": "https://lists.example/shop.txt", "comment": "Shops", "enabled": true, "type": "allow", "number": 12, "status": 4},
	}
	f.messages = []m{
		{"timestamp": noon.Add(-50 * time.Hour).Unix(), "type": "LIST", "plain": "List with ID 3 was inaccessible during last gravity run"},
		{"timestamp": float64(noon.Add(-50*time.Hour).Unix()) + .5, "type": "RATE_LIMIT", "plain": "Rate-limiting door-camera for at least 5 seconds"},
		{"timestamp": noon.Add(-3 * time.Hour).Unix(), "type": "DISK", "plain": "Disk shortage ahead: 93% is used"},
		{"timestamp": noon.Add(-9 * time.Hour).Unix(), "type": "SUBNET", "plain": "Something of its own"},
	}
	component := func(now string, next any) m { return m{"local": m{"version": now}, "remote": m{"version": next}} }
	f.version = m{"core": component("v6.7", nil), "web": component("v6.6.2", "v6.6.2"), "ftl": component("v6.9.1", "v6.10"), "docker": m{"local": "null", "remote": "null"}}
	f.heat = m{"cpu_temp": 48.5, "unit": "C"}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	defer f.mu.Unlock()
	path := strings.TrimPrefix(r.URL.Path, "/api")
	send := func(status int, v any) {
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(v)
	}
	fail := func(status int, key, message string) {
		send(status, m{"error": m{"key": key, "message": message, "hint": nil}, "took": 0.1})
	}
	switch {
	case f.page != "":
		w.WriteHeader(cmp.Or(f.status, 200))
		io.WriteString(w, f.page)
		return
	case f.status != 0:
		fail(f.status, "x", "no")
		return
	case path == "/auth":
		session := func(status int, valid bool, sid any) {
			send(status, m{"session": m{"valid": valid, "totp": f.code, "sid": sid, "validity": 1800}})
		}
		if r.Method == http.MethodGet {
			session(map[bool]int{true: 200, false: 401}[f.password == ""], f.password == "", nil)
			return
		}
		f.logins++
		var in struct{ Password string }
		_ = json.Unmarshal(body, &in)
		switch {
		case f.password == "":
			session(200, true, nil)
		case in.Password != f.password:
			session(401, false, nil)
		case f.code:
			fail(400, "bad_request", "No 2FA token found in JSON payload")
		case len(f.open) >= f.seats:
			fail(429, "api_seats_exceeded", "API seats exceeded")
		default:
			sid := fmt.Sprint("sid", f.logins)
			f.open[sid] = true
			session(200, true, sid)
		}
		return
	case f.password != "" && !f.open[r.Header.Get("X-FTL-SID")]:
		fail(401, "unauthorized", "Unauthorized")
		return
	case r.Method == http.MethodPost:
		f.bodies = append(f.bodies, path+" "+string(body))
		if f.refuse != 0 {
			fail(f.refuse, "x", "no")
			return
		}
		if path == "/action/gravity" {
			w.WriteHeader(200)
			w.(http.Flusher).Flush()
			time.Sleep(f.slow)
		}
		io.WriteString(w, "[i] done")
		return
	}
	top := func(kind string) m {
		if slices.Contains(f.hides, path) {
			return m{kind: []m{}, "total_queries": -1, "blocked_queries": -1}
		}
		blocked, n := r.URL.Query().Get("blocked"), 0
		if own := f.names[path+blocked]; own != nil {
			return m{kind: own, "total_queries": 9, "blocked_queries": 9}
		}
		fmt.Sscan(r.URL.Query().Get("count"), &n)
		list := []m{}
		for i := range n {
			x := m{"count": 1000 - 10*i}
			if kind == "domains" {
				x["domain"] = fmt.Sprintf("d%d-%s.example", i, blocked)
			} else {
				x["name"], x["ip"] = fmt.Sprintf("c%d-%s", i, blocked), fmt.Sprint("192.168.1.", i)
				if i == 1 {
					x["name"] = ""
				}
			}
			list = append(list, x)
		}
		return m{kind: list, "total_queries": 9, "blocked_queries": 9}
	}
	switch path {
	case "/dns/blocking":
		send(200, m{"blocking": f.blocking, "timer": f.timer})
	case "/stats/summary":
		send(200, m{"queries": m{"total": f.total, "blocked": f.stopped, "percent_blocked": 100 * f.stopped / max(f.total, 1), "cached": f.total * .38}, "clients": m{"active": 17, "total": 20}, "gravity": f.gravity})
	case "/history":
		if f.history != nil {
			send(200, m{"history": f.history})
			return
		}
		list := []m{}
		// 145 of them, the last one under way: a quarter of the first hour is of the one before.
		for i := range 145 {
			at := noon.Truncate(10*time.Minute).Unix() - int64(144-i)*600
			list = append(list, m{"timestamp": at, "total": 10 + i/6, "blocked": 2, "cached": 1})
		}
		send(200, m{"history": list})
	case "/stats/top_domains":
		send(200, top("domains"))
	case "/stats/top_clients":
		send(200, top("clients"))
	case "/stats/upstreams":
		if f.names[path] != nil {
			send(200, top("upstreams"))
			return
		}
		send(200, m{"upstreams": []m{{"ip": "blocklist", "name": "blocklist", "count": 900}, {"ip": "cache", "name": "cache", "count": 800}, {"ip": "9.9.9.9", "name": "dns9.example", "count": 700}, {"ip": "1.1.1.1", "name": "", "count": 60}}, "total_queries": 9})
	case "/lists":
		send(200, m{"lists": f.lists})
	case "/info/messages":
		send(200, m{"messages": f.messages})
	case "/info/version":
		send(200, m{"version": f.version})
	case "/info/system":
		send(200, m{"system": m{"memory": m{"ram": m{"%used": 41.3}, "swap": m{"%used": 99}}, "cpu": m{"%cpu": f.cpu}}})
	case "/info/sensors":
		send(200, m{"sensors": f.heat})
	default:
		fail(404, "not_found", "Not found")
	}
}

func (f *fake) set(do func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	do()
}

func conf(url string, values map[string]string, show map[string]bool) services.Config {
	return services.Config{URL: url, Values: values, Show: show, Secrets: map[string]string{"password": "good"}}
}

func read(t *testing.T, c services.Config) services.View {
	t.Helper()
	v, err := adapter{}.Read(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("%s:\n got %v\nwant %v", what, got, want)
	}
}

func short(key string) string {
	for _, p := range []string{"widget.service.pihole.", "widget.service.adguard.", "server_info."} {
		key = strings.TrimPrefix(key, p)
	}
	return key
}

func figures(v services.View) string {
	var out []string
	for _, f := range v.KPIs {
		n := "nil"
		if f.Value != nil {
			n = fmt.Sprintf("%.0f", *f.Value)
		}
		out = append(out, f.Key+"="+n+f.Unit)
	}
	return strings.Join(out, " ")
}

func rows(v services.View) string {
	var out []string
	for _, r := range v.Rows {
		x := r.Values[0]
		said := short(x.Text)
		if x.Value != nil && x.Kind == services.KindSince {
			said = fmt.Sprint("-", noon.Sub(time.UnixMilli(int64(*x.Value))).Round(time.Hour).Hours(), "h")
		} else if x.Value != nil {
			said = fmt.Sprint(*x.Value)
		}
		out = append(out, short(r.Group)+"/"+short(r.Label)+r.Name+"("+r.After+"):"+r.Tone+":"+said)
	}
	return strings.Join(out, "\n")
}

func TestSummary(t *testing.T) {
	_, url := newFake(t)
	v := read(t, conf(url, nil, nil))
	is(t, "figures", figures(v), "queries=50000 blocked=11500 share=23% domains=312480 clients=17 cached=38%")
	is(t, "foot", fmt.Sprint(v.Status, v.Note, v.Link, v.Actions), fmt.Sprint(services.Status{Tone: "ok", Text: dns("on")}, "v6.7", url+"/admin/", []string{"pause"}))
	if len(v.Lists) != 2 || v.Lists[0].Key != "top_blocked" || v.Lists[1].Key != "top_clients" || len(v.Lists[0].Items) != 5 {
		t.Fatalf("the rankings: %+v", v.Lists)
	}
	is(t, "the most blocked", v.Lists[0].Items[0], services.ListItem{Label: "d0-true.example", Value: 1000})
	is(t, "one without a name", v.Lists[1].Items[1].Label, "192.168.1.1")
	is(t, "the busiest", v.Lists[1].Items[0].Label, "c0-false")

	c := v.Charts[0]
	n := len(c.Times)
	is(t, "bars", fmt.Sprint(n, len(c.Series[0].Points), len(c.Series[1].Points)), "24 24 24")
	is(t, "the last bar is of the hour under way", time.UnixMilli(c.Times[n-1]).UTC().Format(time.DateTime), "2026-12-28 12:00:00")
	// 12:00, 12:10 and 12:20, then a whole hour of six.
	is(t, "the last two", fmt.Sprint(*c.Series[0].Points[n-1], *c.Series[1].Points[n-1], *c.Series[1].Points[n-2]), "100 6 12")

	v = read(t, conf(url, map[string]string{"rows": "10"}, map[string]bool{"top_blocked": false, "top_clients": false, "blocked_clients": true, "top_queried": true, "upstreams": true, "chart": false,
		"version": false, "link": false, "status": false, "act_pause": false, "cached": false}))
	var got []string
	for _, l := range v.Lists {
		got = append(got, fmt.Sprint(l.Key, len(l.Items), l.Items[0].Label))
	}
	is(t, "the other rankings", got, "[blocked_clients10c0-true top_queried10d0-false.example upstreams2dns9.example]")
	is(t, "turned off", fmt.Sprint(len(v.Charts), v.Note, v.Link, v.Actions, v.Status), fmt.Sprint(0, "", "", []string(nil), services.Status{Tone: "ok"}))
	is(t, "figures but one", strings.Contains(figures(v), "cached"), false)
}

func TestWhatIsNotAFigureIsNotSaid(t *testing.T) {
	f, url := newFake(t)
	f.set(func() {
		f.total, f.stopped, f.gravity, f.cpu = 0, 0, m{"domains_being_blocked": -2, "last_update": 0}, 76062
	})
	is(t, "nothing yet", figures(read(t, conf(url, nil, nil))), "queries=0 blocked=0 share=nil% domains=nil clients=17 cached=nil%")
	is(t, "the server", figures(read(t, conf(url, map[string]string{"view": viewServer}, nil))), "domains=nil updated=nil cpu=nil% memory=41%")
}

func TestThePrivacyOfPihole(t *testing.T) {
	f, url := newFake(t)
	f.set(func() { f.hides = []string{"/stats/top_domains"} })
	v := read(t, conf(url, nil, nil))
	is(t, "the domains", fmt.Sprint(len(v.Lists), v.Lists[0].Key, v.Status.Tone, v.Status.Text), "1top_clients"+"ok"+k("hidden"))
	f.set(func() { f.blocking = "disabled" })
	is(t, "that it is paused comes first", read(t, conf(url, nil, nil)).Status.Text, dns("paused"))
}

func TestTheFoot(t *testing.T) {
	f, url := newFake(t)
	for _, x := range []struct {
		blocking string
		timer    any
		want     services.Status
		actions  []string
	}{
		{"disabled", nil, services.Status{Tone: "warn", Text: dns("paused")}, []string{"resume"}},
		{"disabled", 540.0, services.Status{Tone: "warn", Text: dns("paused"), Until: noon.Add(9 * time.Minute).UnixMilli()}, []string{"resume"}},
		{"failed", nil, services.Status{Tone: "warn", Text: dns("stopped")}, nil},
		{"unknown", nil, services.Status{Tone: "warn", Text: k("unknown")}, nil},
	} {
		f.set(func() { f.blocking, f.timer = x.blocking, x.timer })
		v := read(t, conf(url, nil, nil))
		is(t, x.blocking, fmt.Sprint(v.Status, v.Actions), fmt.Sprint(x.want, x.actions))
	}
}

func TestServer(t *testing.T) {
	f, url := newFake(t)
	server := map[string]string{"view": viewServer}
	v := read(t, conf(url, server, map[string]bool{"temp": true}))
	is(t, "figures", figures(v), "domains=312480 updated=1798348800000 cpu=7% memory=41% temp=48°C")
	is(t, "rows", rows(v), `messages/new_versionPi-hole FTL():warn:v6.10
messages/m_disk():warn:-3h
messages/Something of its own():warn:-9h
messages/m_ratedoor-camera():warn:-50h
adlists/lists.example · smart():warn:failed
adlists/Phishing():warn:failed
adlists/StevenBlack · hosts():ok:171204
adlists/Kids():off:off
adlists/New():off:waiting
allowlists/Shops():warn:failed`)
	is(t, "buttons", v.Actions, []string{"pause", "update"})
	is(t, "a list without its row is said by the warning", strings.Contains(rows(read(t, conf(url, server, map[string]bool{"adlists": false}))), "inaccessible"), true)
	is(t, "without warnings", strings.Contains(rows(read(t, conf(url, server, map[string]bool{"messages": false}))), "messages/"), false)
	is(t, "without the button", read(t, conf(url, server, map[string]bool{"act_update": false})).Actions, []string{"pause"})
	if v = read(t, conf(url, server, map[string]bool{"messages": false, "adlists": false})); v.Rows != nil {
		t.Errorf("no rows were asked for: %+v", v.Rows)
	}

	f.set(func() { f.heat = m{"cpu_temp": 118.4, "unit": "F"} })
	is(t, "in its own unit", strings.HasSuffix(figures(read(t, conf(url, server, map[string]bool{"temp": true}))), "temp=118°F"), true)
	f.set(func() { f.heat = m{"cpu_temp": nil, "unit": "K"} })
	is(t, "without a sensor", strings.HasSuffix(figures(read(t, conf(url, server, map[string]bool{"temp": true}))), "temp=nilK"), true)
}

func TestNewVersion(t *testing.T) {
	f, url := newFake(t)
	both := func(now, next any) m { return m{"local": m{"version": now}, "remote": m{"version": next}} }
	for _, x := range []struct {
		name, now, next string
		image           m
		want            string
	}{
		{"the same", "v6.7", "v6.7", nil, ""}, {"an older one", "v6.10", "v6.9", nil, ""}, {"a newer one", "v6.9", "v6.10", nil, "Pi-hole Core v6.10"}, {"one more number", "v6.7", "v6.7.1", nil, "Pi-hole Core v6.7.1"},
		{"under development", "vDev", "v6.9", nil, ""}, {"not known", "v6.9", "null", nil, ""},
		{"in a container it is the image's", "v6.7", "v6.8", m{"local": "2026.12.0", "remote": "2026.12.0"}, ""},
		{"a newer image", "v6.7", "v6.8", m{"local": "2026.12.0", "remote": "2027.01.0"}, "Pi-hole 2027.01.0"},
	} {
		if x.image == nil {
			x.image = m{"local": nil, "remote": nil}
		}
		f.set(func() {
			f.version = m{"core": both(x.now, x.next), "web": both("v6.6.2", nil), "ftl": both("v6.9.1", nil), "docker": x.image}
			f.messages, f.lists = nil, nil
		})
		got := ""
		for _, r := range read(t, conf(url, map[string]string{"view": viewServer}, nil)).Rows {
			got += r.Name + " " + r.Values[0].Text
		}
		is(t, x.name, got, x.want)
	}
}

func TestAGuest(t *testing.T) {
	_, url := newFake(t)
	for _, view := range []string{viewSummary, viewServer} {
		c := conf(url, map[string]string{"view": view}, map[string]bool{"blocked_clients": true, "top_queried": true, "upstreams": true})
		c.Guest = true
		b, _ := json.Marshal(read(t, c))
		for _, name := range []string{"example", "192.168", "c0-", "door-camera", "Kids", "StevenBlack", "Something"} {
			if strings.Contains(string(b), name) {
				t.Errorf("%s: a guest is told %q: %s", view, name, b)
			}
		}
		if !strings.Contains(string(b), "312480") {
			t.Errorf("%s: a guest is not told the figures: %s", view, b)
		}
		c.Show["guests"] = true
		if b, _ = json.Marshal(read(t, c)); !strings.Contains(string(b), map[string]string{viewSummary: "c0-true", viewServer: "door-camera"}[view]) {
			t.Errorf("%s: its owner wants them told: %s", view, b)
		}
	}
}

// Pi-hole has room for so many sessions: every widget and every reading is one.
func TestOneSessionForEverything(t *testing.T) {
	f, url := newFake(t)
	ctx := context.Background()
	var wg sync.WaitGroup
	for i := range 20 {
		wg.Go(func() {
			c := conf(url, map[string]string{"view": []string{viewSummary, viewServer}[i%2]}, nil)
			if i%3 == 0 {
				c.URL += "/admin" // the address of its pages is the same Pi-hole
			}
			if _, err := (adapter{}).Read(ctx, c); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	is(t, "sessions", f.logins, 1)
	// It forgets them when its settings change or it starts again.
	f.set(func() { f.open = map[string]bool{} })
	read(t, conf(url, nil, nil))
	is(t, "sessions once it forgot them", f.logins, 2)
	f.set(func() { f.open = map[string]bool{} })
	if err := (adapter{}).Act(ctx, conf(url, nil, nil), "resume", ""); err != nil {
		t.Error("a button when it forgot them:", err)
	}
	is(t, "and it is done once", f.bodies, `[/dns/blocking {"blocking":true}]`)
}

func TestSigningIn(t *testing.T) {
	f, url := newFake(t)
	ctx := context.Background()
	try := func(password string) (services.View, error) {
		return adapter{}.Read(ctx, services.Config{URL: url, Secrets: map[string]string{"password": password}})
	}
	if _, err := try("bad"); !errors.Is(err, services.ErrAuthRejected) {
		t.Error("another password:", err)
	}
	if _, err := try(""); !errors.Is(err, services.ErrAuthRequired) {
		t.Error("no password:", err)
	}
	f.set(func() { f.code = true })
	if v, err := try("good"); err != nil || v.Notice == nil || v.Notice.Title != k("two_factor") || v.Actions != nil {
		t.Errorf("with a code besides: %+v %v", v, err)
	}
	f.set(func() { f.code, f.seats = false, 0 })
	if v, err := try("good"); err != nil || v.Notice == nil || v.Notice.Title != k("seats") {
		t.Errorf("no session left: %+v %v", v, err)
	}
	if err := (adapter{}).Act(ctx, conf(url, nil, nil), "resume", ""); !errors.Is(err, services.ErrAuthRejected) {
		t.Error("a button with no session left:", err)
	}
	f.set(func() { f.password = "" })
	for _, password := range []string{"", "anything"} {
		if v, err := try(password); err != nil || len(v.KPIs) == 0 {
			t.Errorf("a Pi-hole with no password, given %q: %v", password, err)
		}
	}
}

func TestWhatGoesWrong(t *testing.T) {
	f, url := newFake(t)
	for _, x := range []struct {
		name   string
		status int
		page   string
		want   error
	}{
		{"too many tries", 429, "", services.ErrUnreachable}, {"broken", 500, "", services.ErrUnreachable}, {"another version", 404, "", services.ErrUnsupported},
		{"its door is closed", 403, "", services.ErrAuthRejected}, {"a page", 200, "<html>", services.ErrUnsupported}, {"a page of a proxy", 502, "<html>", services.ErrUnreachable},
	} {
		// Signing in, and once in.
		f.set(func() { f.status, f.page = x.status, x.page })
		c := conf(url, nil, nil)
		c.Secrets["password"] = x.name
		if _, err := (adapter{}).Read(context.Background(), c); !errors.Is(err, x.want) {
			t.Errorf("%s, signing in: %v, want %v", x.name, err, x.want)
		}
		f.set(func() { f.status, f.page = 0, "" })
		read(t, conf(url, nil, nil))
		f.set(func() { f.status, f.page = x.status, x.page })
		if _, err := (adapter{}).Read(context.Background(), conf(url, nil, nil)); !errors.Is(err, x.want) && x.page == "" {
			t.Errorf("%s: %v, want %v", x.name, err, x.want)
		}
		f.set(func() { f.status, f.page = 0, "" })
	}
}

func TestActing(t *testing.T) {
	f, url := newFake(t)
	do := func(action, value string) error {
		return adapter{}.Act(context.Background(), conf(url, nil, nil), action, value)
	}
	for _, x := range [][3]string{
		{"pause", "30000", `/dns/blocking {"blocking":false,"timer":30}`}, {"pause", "0", `/dns/blocking {"blocking":false}`},
		{"resume", "", `/dns/blocking {"blocking":true}`}, {"update", "", "/action/gravity "},
	} {
		f.set(func() { f.bodies = nil })
		if err := do(x[0], x[1]); err != nil {
			t.Error(x, err)
		}
		is(t, x[0]+x[1], f.bodies, []string{x[2]})
	}
	if do("restart", "") == nil {
		t.Error("an action it does not have")
	}
	for status, want := range map[int]error{403: services.ErrReadOnly, 409: services.ErrRefused, 400: services.ErrRefused, 500: services.ErrUnreachable} {
		f.set(func() { f.refuse = status })
		if err := do("update", ""); !errors.Is(err, want) {
			t.Errorf("%d: %v, want %v", status, err, want)
		}
	}
	f.set(func() { f.refuse = 0 })

	// Lists that take longer than anybody waits go on by themselves.
	was := updateWait
	defer func() { updateWait = was }()
	updateWait = 50 * time.Millisecond
	f.set(func() { f.slow = 200 * time.Millisecond })
	if err := do("update", ""); err != nil {
		t.Error("a long update:", err)
	}
	// One that did not begin is not one that takes long.
	c := conf("http://127.0.0.1:1", nil, nil)
	if err := (adapter{}).Act(context.Background(), c, "update", ""); !errors.Is(err, services.ErrUnreachable) {
		t.Error("nobody there:", err)
	}
}

// The password goes to sign in and nowhere else, and neither it nor the session is in what the page gets.
func TestThePasswordStaysHere(t *testing.T) {
	_, url := newFake(t)
	for _, view := range []string{viewSummary, viewServer} {
		b, _ := json.Marshal(read(t, conf(url, map[string]string{"view": view}, nil)))
		if strings.Contains(string(b), "good") || strings.Contains(string(b), "sid") {
			t.Errorf("%s: %s", view, b)
		}
	}
}
