package qbittorrent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

type m = map[string]any

const goodKey = "qbt_good"

// fake is an invented qBittorrent that answers as 5.3.2 does, or as one before 5.
type fake struct {
	mu         sync.Mutex
	old        bool // stops and starts by their former names, and signs in as it did
	open       bool // asks nobody to sign in
	host       bool // does not take the address
	page       string
	status     int
	user, pass string
	wrong      int
	session    string
	sessions   int
	torrents   m
	categories m
	state      m
	log        []m
	stuck      bool // says yes and does nothing
	asked      []string
}

func hash(n int) string { return fmt.Sprintf("%040x", n) }

func newFake(t *testing.T) (*fake, services.Config) {
	t.Helper()
	was, every := tries, look
	tries, look = 3, time.Millisecond
	t.Cleanup(func() { tries, look = was, every })
	f := &fake{user: "admin", pass: "good", categories: m{"tv": m{}, "Movies": m{}, "empty": m{}},
		state: m{"connection_status": "firewalled", "dl_info_speed": 18.7 * mb, "up_info_speed": 3.6 * mb, "dl_info_data": 5e9, "up_info_data": 2e9,
			"free_space_on_disk": 633e9, "global_ratio": "1.62", "use_alt_speed_limits": false, "session_state": false},
		torrents: m{
			hash(1):  tor("Paper Satellites", "error", 0.4, m{"category": "tv"}),
			hash(2):  tor("Low Country", "missingFiles", 0, nil),
			hash(3):  tor("Fedora", "downloading", 0.82, m{"dlspeed": 11.4 * mb, "eta": 41, "size": 2.6e9, "num_seeds": 4}),
			hash(4):  tor("Tidewater", "forcedDL", 0.09, m{"dlspeed": 50 * 1024, "eta": 39900, "size": 48.2e9, "num_seeds": 1, "category": "Movies"}),
			hash(5):  tor("Nobody has it", "stalledDL", 0.12, nil),
			hash(6):  tor("They do not give it", "stalledDL", 0.12, m{"num_seeds": 2}),
			hash(7):  tor("Third in line", "queuedDL", 0, m{"priority": 3, "dlspeed": 200, "eta": 60}),
			hash(8):  tor("Second in line", "queuedDL", 0, m{"priority": 2}),
			hash(9):  tor("Slow Thunder", "stoppedDL", 0.54, nil),
			hash(10): tor("Only a magnet", "metaDL", 0, nil),
			hash(20): tor("Debian", "uploading", 1, m{"upspeed": 2.3 * mb, "ratio": 3.42, "uploaded": 2.7e9, "last_activity": 10}),
			hash(21): tor("Kitsune Days", "forcedUP", 1, m{"upspeed": 0.9 * mb, "ratio": 1.18, "uploaded": 14.1e9, "category": "tv"}),
			hash(22): tor("Long ago", "stalledUP", 1, m{"last_activity": 5, "ratio": 2.05}),
			hash(23): tor("Just now", "queuedUP", 1, m{"last_activity": 9}),
			hash(24): tor("Done with", "stoppedUP", 1, nil),
		},
		log: []m{
			{"type": 4, "message": `File error alert. Torrent: "Paper Satellites". File: "/downloads/x". Reason: "a1 file_open (/downloads/x) error: Is a directory"`},
			{"type": 4, "message": `File error alert. Torrent: "Paper Satellites". File: "/downloads/x". Reason: "a1 file_open (/downloads/x) error: Permission denied"`},
			{"type": 4, "message": `File error alert. Torrent: "Another". File: "/y". Reason: "a1 file_open (/y) error: No space left on device"`},
		}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, services.Config{URL: srv.URL, Values: map[string]string{}, Show: map[string]bool{}, Secrets: map[string]string{"key": goodKey}}
}

const mb = 1 << 20

func tor(name, state string, progress float64, more m) m {
	out := m{"name": name, "state": state, "progress": progress, "category": "", "eta": 8640000, "dlspeed": 0, "upspeed": 0, "size": 1e9, "num_seeds": 0, "ratio": 0, "uploaded": 0, "priority": 0, "last_activity": 0}
	for k, v := range more {
		out[k] = v
	}
	return out
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	body, _ := io.ReadAll(r.Body)
	path := strings.TrimPrefix(r.URL.Path, "/api/v2")
	f.asked = append(f.asked, strings.TrimSpace(r.Method+" "+path+" "+string(body)))
	say := func(status int, text string) { w.WriteHeader(status); io.WriteString(w, text) }
	form, _ := url.ParseQuery(string(body))
	if r.Method == http.MethodPost && r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
		say(400, "not a form")
		return
	}
	switch {
	case f.page != "":
		say(200, f.page)
		return
	case f.status != 0:
		say(f.status, "")
		return
	case f.host:
		say(401, "Unauthorized")
		return
	case path == "/auth/login":
		switch {
		case f.wrong >= 5:
			say(403, "Your IP address has been banned after too many failed authentication attempts.")
		case form.Get("username") != f.user || form.Get("password") != f.pass:
			f.wrong++
			if f.old {
				say(200, "Fails.")
			} else {
				say(401, "Unauthorized")
			}
		default:
			f.sessions++
			f.session = fmt.Sprint("s", f.sessions)
			if f.old {
				w.Header().Set("Set-Cookie", "SID="+f.session+"; HttpOnly; path=/")
				say(200, "Ok.")
			} else {
				w.Header().Set("Set-Cookie", "QBT_SID_8080="+f.session+"; HttpOnly; SameSite=Lax; path=/")
				say(204, "")
			}
		}
		return
	}
	name := "QBT_SID_8080"
	if f.old {
		name = "SID"
	}
	cookie, _ := r.Cookie(name)
	if !f.open && r.Header.Get("Authorization") != "Bearer "+goodKey && (cookie == nil || f.session == "" || cookie.Value != f.session) {
		say(403, "Forbidden")
		return
	}
	turn := func(state string) {
		if t, ok := f.torrents[form.Get("hashes")].(m); ok && !f.stuck {
			t["state"] = state
		}
		say(200, "")
	}
	send := func(v any) { json.NewEncoder(w).Encode(v) }
	switch path {
	case "/app/version":
		say(200, "v5.3.2")
	case "/sync/maindata":
		send(m{"rid": 1, "full_update": true, "torrents": f.torrents, "categories": f.categories, "server_state": f.state})
	case "/torrents/info":
		if t, ok := f.torrents[r.URL.Query().Get("hashes")]; ok {
			send([]any{t})
		} else {
			send([]any{})
		}
	case "/log/main":
		send(f.log)
	case "/transfer/pauseSession", "/transfer/resumeSession":
		f.state["session_state"] = path == "/transfer/pauseSession"
		say(204, "")
	case "/transfer/setSpeedLimitsMode":
		f.state["use_alt_speed_limits"] = form.Get("mode") == "1"
		say(200, "")
	case "/torrents/stop", "/torrents/start", "/torrents/pause", "/torrents/resume":
		if f.old != (path == "/torrents/pause" || path == "/torrents/resume") {
			say(404, "Endpoint does not exist")
			return
		}
		turn(map[string]string{"/torrents/stop": "stoppedDL", "/torrents/pause": "pausedDL"}[path])
	default:
		say(404, "Endpoint does not exist")
	}
}

func (f *fake) times(what string) (n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, a := range f.asked {
		if strings.HasPrefix(a, what) {
			n++
		}
	}
	return
}

func read(t *testing.T, c services.Config) services.View {
	t.Helper()
	v, err := adapter{}.Read(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func seeing(c services.Config, view string, show map[string]bool) services.Config {
	c.Values = map[string]string{"view": view, "username": c.Values["username"], "categories": c.Values["categories"]}
	c.Show = show
	return c
}

func short(s string) string {
	return strings.TrimPrefix(strings.TrimPrefix(s, "widget.service."), "qbittorrent.")
}

// said is a row in a line: its group, name, what is said beside it, tone, and values.
func said(r services.Row) string {
	out := []string{short(r.Group), r.Name, r.After, r.Tone}
	for _, v := range r.Values {
		s := short(v.Text)
		if v.Value != nil {
			s = strings.TrimSpace(fmt.Sprintf("%s %.*f %s", v.Kind, v.Decimals, *v.Value, v.Unit))
		}
		out = append(out, s)
	}
	if r.Act != nil {
		out = append(out, "→"+r.Act.ID)
	}
	return strings.Join(out, "|")
}

func same(t *testing.T, rows []services.Row, want ...string) {
	t.Helper()
	got := []string{}
	for _, r := range rows {
		got = append(got, said(r))
	}
	if !slices.Equal(got, want) {
		t.Errorf("got\n\t%s\nwant\n\t%s", strings.Join(got, "\n\t"), strings.Join(want, "\n\t"))
	}
}

func figures(v services.View) string {
	var out []string
	for _, k := range v.KPIs {
		s := k.Key + " none"
		if k.Value != nil {
			s = fmt.Sprintf("%s %.*f", k.Key, k.Decimals, *k.Value)
		}
		if k.Of != nil {
			s += fmt.Sprintf("/%.0f", *k.Of)
		}
		out = append(out, strings.TrimSpace(s+" "+k.Unit))
	}
	return strings.Join(out, ", ")
}

func TestTheSummary(t *testing.T) {
	_, c := newFake(t)
	c.Show = map[string]bool{"ratio": true, "session": true}
	v := read(t, c)
	if got := figures(v); got != "down 18.7 MB/s, up 3.6 MB/s, downloading 2/8, sharing 2/4, free 633000000000, ratio 1.62, session 5000000000, session 2000000000" {
		t.Error(got)
	}
	same(t, v.Rows,
		"arr.attention|Paper Satellites||bad|homeassistant.error",
		"arr.attention|Low Country||warn|missing_files",
		"arr.downloading|Fedora||ok|span 41",
		"arr.downloading|Tidewater||ok|span 39900",
		"arr.downloading|Nobody has it||off|no_sources",
		"arr.downloading|Only a magnet||off|metadata",
		"arr.downloading|They do not give it||off|arr.stuck",
		"sharing|Debian||ok|2.3 MB/s",
		"sharing|Kitsune Days||ok|0.9 MB/s")
	if p := v.Rows[2].Progress; p == nil || *p != 82 {
		t.Error("progress", p)
	}
	if v.Status.Tone != "warn" || len(v.Status.Facts) != 1 || v.Status.Facts[0].Value != 2 || v.Note != "v5.3.2" || v.Link != c.URL ||
		!slices.Equal(v.Actions, []string{actPause, actLimits}) || v.Toggles[actLimits] {
		t.Errorf("%+v", v)
	}
}

func TestTheDownloads(t *testing.T) {
	f, c := newFake(t)
	v := read(t, seeing(c, viewDownloads, map[string]bool{"weight": true}))
	same(t, v.Rows,
		"|Paper Satellites|Permission denied|bad|homeassistant.error|→start",
		"|Low Country||warn|missing_files",
		"|Fedora||ok|span 41|11.4 MB/s|bytes 2600000000|→stop",
		"|Tidewater||ok|span 39900|50 KB/s|bytes 48200000000|→stop",
		"|Nobody has it||off|no_sources|bytes 1000000000|→stop",
		"|Only a magnet||off|metadata|bytes 1000000000|→stop",
		"|They do not give it||off|arr.stuck|bytes 1000000000|→stop",
		"|Second in line||off|arr.queued|bytes 1000000000|→stop",
		"|Third in line||off|arr.queued|bytes 1000000000|→stop",
		"|Slow Thunder||off|homeassistant.paused|bytes 1000000000|→start")
	if v.Rows[2].Act.On != hash(3) || figures(v) != "fast 18.7 MB/s, count 2" || !v.KPIs[0].Mini || !v.KPIs[1].Mini {
		t.Errorf("%+v %s", v.Rows[2].Act, figures(v))
	}
	v = read(t, seeing(c, viewDownloads, map[string]bool{"speed": false, "act_one": false, "act_all": false, "act_limits": false, "status": false, "version": false, "link": false}))
	if len(v.Rows[2].Values) != 1 || v.Rows[2].Act != nil || v.Actions != nil || v.Toggles != nil || v.Note != "" || v.Link != "" || v.Status.Facts != nil || v.Status.Tone != "warn" {
		t.Errorf("%+v", v)
	}
	// Nothing went wrong: there is nothing to look for in the log.
	delete(f.torrents, hash(1))
	n := f.times("GET /log/main")
	read(t, seeing(c, viewDownloads, nil))
	if n != 2 || f.times("GET /log/main") != n {
		t.Error("the log was read", n, f.times("GET /log/main"))
	}
}

func TestWhatIsShared(t *testing.T) {
	_, c := newFake(t)
	v := read(t, seeing(c, viewSharing, nil))
	same(t, v.Rows,
		"|Debian||ok|3.42|2.3 MB/s|bytes 2700000000",
		"|Kitsune Days||ok|1.18|0.9 MB/s|bytes 14100000000",
		"|Just now||off|0.00|0.0 MB/s|bytes 0",
		"|Long ago||off|2.05|0.0 MB/s|bytes 0")
	if figures(v) != "fast 3.6 MB/s" || v.Actions != nil || v.Status.Tone != "ok" || len(v.Status.Facts) != 1 || v.Status.Facts[0].Value != 4 {
		t.Errorf("%+v", v)
	}
	v = read(t, seeing(c, viewSharing, map[string]bool{"still": false, "speed": false, "sent": false}))
	same(t, v.Rows, "|Debian||ok|3.42", "|Kitsune Days||ok|1.18")
}

func TestEverythingPaused(t *testing.T) {
	f, c := newFake(t)
	f.state["session_state"] = true
	// The list goes on saying what each was doing.
	v := read(t, c)
	if v.Status.Tone != "warn" || v.Status.Text != k("all_paused") || !slices.Equal(v.Actions, []string{actResume, actLimits}) || !strings.HasPrefix(figures(v), "down 0.0 MB/s, up 0.0 MB/s, downloading 0/8, sharing 0/4") {
		t.Errorf("%s %+v", figures(v), v.Status)
	}
	for _, r := range v.Rows {
		if r.Group == k("sharing") || (r.Group == labelDownloading && r.Values[0].Text != labelPaused) {
			t.Error(said(r))
		}
	}
	v = read(t, seeing(c, viewDownloads, nil))
	if got := said(v.Rows[2]); got != "|Fedora||off|homeassistant.paused" || v.Rows[0].Act != nil {
		t.Error(got)
	}
	v = read(t, seeing(c, viewSharing, nil))
	if v.Rows[0].Tone != "off" || v.Status.Text != k("all_paused") {
		t.Errorf("%+v", v)
	}
	// With nothing in the lists there is still the button that brings it back.
	f.torrents = m{}
	if v = read(t, seeing(c, viewDownloads, nil)); v.Notice != nil || v.Rows == nil || !slices.Contains(v.Actions, actResume) {
		t.Errorf("%+v", v)
	}
	if v = read(t, seeing(c, viewSharing, nil)); v.Notice != nil || v.Status.Text != k("all_paused") {
		t.Errorf("%+v", v)
	}
}

func TestNothingToShow(t *testing.T) {
	f, c := newFake(t)
	f.torrents = m{}
	if v := read(t, seeing(c, viewDownloads, nil)); v.Notice == nil || v.Notice.Title != "widget.service.arr.no_downloads" {
		t.Errorf("%+v", v)
	}
	if v := read(t, seeing(c, viewSharing, nil)); v.Notice == nil || v.Notice.Title != k("nothing_shared") {
		t.Errorf("%+v", v)
	}
	if v := read(t, c); v.Rows != nil || v.Status.Text != "attention.all_good" || !strings.Contains(figures(v), "downloading 0/0") {
		t.Errorf("%+v", v)
	}
	delete(f.state, "free_space_on_disk")
	f.state["global_ratio"] = ""
	c.Show = map[string]bool{"ratio": true}
	if got := figures(read(t, c)); !strings.Contains(got, "free none, ratio none") {
		t.Error("what it does not say is not a nought:", got)
	}
}

func TestTheFoot(t *testing.T) {
	f, c := newFake(t)
	f.state["use_alt_speed_limits"] = true
	if v := read(t, c); v.Status.Text != k("limited") || v.Status.Tone != "warn" || !v.Toggles[actLimits] {
		t.Errorf("limited, with something wrong: %+v", v.Status)
	}
	delete(f.torrents, hash(1))
	delete(f.torrents, hash(2))
	if v := read(t, c); v.Status.Text != k("limited") || v.Status.Tone != "ok" {
		t.Errorf("limited: %+v", v.Status)
	}
	f.state["connection_status"] = "disconnected"
	if v := read(t, c); v.Status.Text != k("offline") || v.Status.Tone != "warn" {
		t.Errorf("offline: %+v", v.Status)
	}
	// One that cannot pause everything does not offer to.
	delete(f.state, "session_state")
	if v := read(t, c); !slices.Equal(v.Actions, []string{actLimits}) {
		t.Error(v.Actions)
	}
}

func TestWhatWentWrongIsAmongTheDownloadsWhenItHasNoPlaceOfItsOwn(t *testing.T) {
	_, c := newFake(t)
	c.Show = map[string]bool{"attention": false, "shared": false}
	if v := read(t, c); len(v.Rows) != 7 || v.Rows[0].Group != labelDownloading || v.Rows[0].Tone != "bad" {
		t.Errorf("%+v", v.Rows)
	}
	c.Show["queue"] = false
	if v := read(t, c); v.Rows != nil {
		t.Errorf("%+v", v.Rows)
	}
}

func TestWhereEachStateGoes(t *testing.T) {
	for _, x := range []struct {
		state    string
		progress float64
		kind     kind
		word     string
		offers   string
	}{
		{"pausedDL", 0.5, loading, labelPaused, actStart}, {"pausedUP", 1, other, "", actStart}, {"stoppedUP", 1, other, "", actStart},
		{"checkingDL", 0.5, loading, k("checking"), actStop}, {"checkingUP", 1, giving, "", actStop},
		{"checkingResumeData", 0.5, loading, k("checking"), actStop}, {"checkingResumeData", 1, giving, "", actStop},
		{"moving", 0.5, loading, k("moving"), actStop}, {"moving", 1, giving, "", actStop},
		{"forcedMetaDL", 0, loading, k("metadata"), actStop}, {"allocating", 0, loading, k("no_sources"), actStop},
		{"error", 1, troubled, "", actStart}, {"missingFiles", 1, troubled, "", ""},
	} {
		tt := torrent{State: x.state, Progress: x.progress}
		if tt.kind() != x.kind || tt.offers() != x.offers {
			t.Errorf("%s at %v: kind %d, offers %q", x.state, x.progress, tt.kind(), tt.offers())
		}
		if x.kind == loading {
			if word, going := tt.does(); word != x.word || going {
				t.Errorf("%s: %q %v", x.state, word, going)
			}
		}
	}
	// It comes in, and does not know until when.
	for _, eta := range []float64{0, forever} {
		if word, going := (torrent{State: "downloading", DlSpeed: 9, Eta: eta}).does(); !going || word != "widget.service.arr.coming_in" {
			t.Error(eta, word, going)
		}
	}
}

func TestAGuestIsToldLess(t *testing.T) {
	f, c := newFake(t)
	c.Guest = true
	names := func(v services.View) bool {
		b, _ := json.Marshal(v)
		return slices.ContainsFunc([]string{"Paper", "Fedora", "Debian", "Permission", "Low Country"}, func(s string) bool { return strings.Contains(string(b), s) })
	}
	v := read(t, c)
	if names(v) || v.Rows != nil || !strings.Contains(figures(v), "downloading 2/8") || v.Status.Text != "widget.service.arr.connected" || v.Status.Tone != "ok" {
		t.Errorf("the summary: %+v", v)
	}
	for _, view := range []string{viewDownloads, viewSharing} {
		if v := read(t, seeing(c, view, nil)); names(v) || v.Notice == nil || v.KPIs != nil || v.Notice.Title != "widget.service.arr.private" {
			t.Errorf("%s: %+v", view, v)
		}
		if v := read(t, seeing(c, view, map[string]bool{"guests": true})); !names(v) {
			t.Errorf("%s, and its owner wants them to: %+v", view, v)
		}
	}
	if f.times("GET /log/main") != 1 {
		t.Error("the log was read for whom may not know")
	}
}

func TestTheCategories(t *testing.T) {
	_, c := newFake(t)
	c.Values["categories"] = `{"hidden":["tv","/"]}`
	all, err := adapter{}.Choices(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, x := range all["categories"] {
		got = append(got, x.Value+" "+x.Label+" "+x.Note)
	}
	// Every one is to choose from, the hidden ones too.
	if want := []string{"empty empty 0", "Movies Movies 1", "tv tv 2", "/ " + k("no_category") + " 12"}; !slices.Equal(got, want) {
		t.Errorf("%q", got)
	}
	// Of what is hidden nothing is counted, shown or done.
	v := read(t, c)
	same(t, v.Rows, "arr.downloading|Tidewater||ok|span 39900")
	if !strings.Contains(figures(v), "downloading 1/1, sharing 0/0") || v.Status.Text != "attention.all_good" {
		t.Error(figures(v), v.Status)
	}
	if err := (adapter{}).ActOn(context.Background(), c, actStop, hash(3), ""); !errors.Is(err, services.ErrRefused) {
		t.Error("one that is hidden was stopped:", err)
	}
	f, c := newFake(t)
	f.categories = m{}
	if all, err := (adapter{}).Choices(context.Background(), c); err != nil || len(all["categories"]) != 0 {
		t.Error("there is nothing to choose between", all, err)
	}
}

func withPassword(c services.Config, user, pass string) services.Config {
	c.Secrets = map[string]string{"password": pass}
	c.Values = map[string]string{"username": user}
	return c
}

func TestSigningInOnce(t *testing.T) {
	for _, old := range []bool{false, true} {
		f, c := newFake(t)
		f.old = old
		c = withPassword(c, "", "good") // the user it comes with
		for range 3 {
			read(t, c)
		}
		if f.sessions != 1 {
			t.Errorf("old %v: %d sessions", old, f.sessions)
		}
		f.mu.Lock()
		f.session = "it forgot"
		f.mu.Unlock()
		read(t, c)
		if f.sessions != 2 {
			t.Errorf("old %v: %d sessions after it forgot the first", old, f.sessions)
		}
	}
	// The key goes first, and needs no session.
	f, c := newFake(t)
	c.Secrets["password"] = "good"
	read(t, c)
	if f.sessions != 0 {
		t.Error("it signed in with a key at hand")
	}
	// Nor is one needed where nobody is asked who they are.
	f.open = true
	c.Secrets = nil
	read(t, c)
}

func TestAWrongPasswordIsNotInsistedOn(t *testing.T) {
	for _, old := range []bool{false, true} {
		f, c := newFake(t)
		f.old = old
		c = withPassword(c, "admin", "wrong")
		for range 20 {
			if _, err := (adapter{}).Read(context.Background(), c); !errors.Is(err, services.ErrAuthRejected) {
				t.Fatal(old, err)
			}
		}
		if f.wrong != 1 {
			t.Errorf("old %v: tried %d times", old, f.wrong)
		}
		// Five shut out the whole address for an hour.
		if sessions.Patience < 5*time.Minute {
			t.Error("tried again after", sessions.Patience)
		}
		// The one put right goes in at once.
		read(t, withPassword(c, "admin", "good"))
	}
}

func TestWhyItCannotBeRead(t *testing.T) {
	for name, x := range map[string]struct {
		set    func(f *fake)
		pass   string
		secret map[string]string
		want   error
		notice string
	}{
		"no credential":            {secret: map[string]string{}, want: services.ErrAuthRequired},
		"a wrong key":              {secret: map[string]string{"key": "qbt_no"}, want: services.ErrAuthRejected},
		"shut out":                 {set: func(f *fake) { f.wrong = 5 }, pass: "good", notice: "banned"},
		"an address, password":     {set: func(f *fake) { f.host = true }, pass: "good", notice: "host"},
		"an address, key":          {set: func(f *fake) { f.host = true }, notice: "host"},
		"it is failing":            {set: func(f *fake) { f.status = 502 }, want: services.ErrUnreachable},
		"it is failing, password":  {set: func(f *fake) { f.status = 502 }, pass: "good", want: services.ErrUnreachable},
		"another program":          {set: func(f *fake) { f.page = "<html>" }, want: services.ErrUnsupported},
		"another, password":        {set: func(f *fake) { f.page = "<html>" }, pass: "good", want: services.ErrUnsupported},
		"another that knows JSON":  {set: func(f *fake) { f.page = "{}" }, want: services.ErrUnsupported},
		"something without an API": {set: func(f *fake) { f.status = 404 }, want: services.ErrUnsupported},
	} {
		f, c := newFake(t)
		if x.set != nil {
			x.set(f)
		}
		if x.secret != nil {
			c.Secrets = x.secret
		}
		if x.pass != "" {
			c = withPassword(c, "admin", x.pass)
		}
		v, err := adapter{}.Read(context.Background(), c)
		if x.notice != "" {
			if err != nil || v.Notice == nil || v.Notice.Title != k(x.notice) || v.Notice.Text != k(x.notice+"_text") {
				t.Errorf("%s: %+v %v", name, v, err)
			}
			if err := (adapter{}).Act(context.Background(), c, actPause, ""); !errors.Is(err, services.ErrAuthRejected) {
				t.Errorf("%s, a button: %v", name, err)
			}
			if _, err := (adapter{}).Choices(context.Background(), c); !errors.Is(err, services.ErrAuthRejected) {
				t.Errorf("%s, the categories: %v", name, err)
			}
			continue
		}
		if !errors.Is(err, x.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestPausingAndSlowingEverything(t *testing.T) {
	f, c := newFake(t)
	do := func(action, value, want string) {
		t.Helper()
		if err := (adapter{}).Act(context.Background(), c, action, value); err != nil || f.asked[len(f.asked)-1] != want {
			t.Errorf("%s %s: %v %q", action, value, err, f.asked[len(f.asked)-1])
		}
	}
	do(actPause, "", "POST /transfer/pauseSession")
	do(actResume, "", "POST /transfer/resumeSession")
	do(actLimits, "on", "POST /transfer/setSpeedLimitsMode mode=1")
	do(actLimits, "off", "POST /transfer/setSpeedLimitsMode mode=0")
	if err := (adapter{}).Act(context.Background(), c, actLimits, "x"); !errors.Is(err, services.ErrRefused) {
		t.Error(err)
	}
	if err := (adapter{}).Act(context.Background(), c, "delete", ""); err == nil {
		t.Error("an action nobody declared")
	}
	f.status = 409
	if err := (adapter{}).Act(context.Background(), c, actPause, ""); !errors.Is(err, services.ErrRefused) {
		t.Error("it said no:", err)
	}
}

func TestPausingOne(t *testing.T) {
	for _, old := range []bool{false, true} {
		f, c := newFake(t)
		f.old = old
		do := func(action, on string) error {
			return adapter{}.ActOn(context.Background(), c, action, on, "")
		}
		if err := do(actStop, hash(3)); err != nil {
			t.Error(old, err)
		}
		if err := do(actStart, hash(3)); err != nil {
			t.Error(old, err)
		}
		// Only what its row offers, and only of the torrents there are.
		n := f.times("POST /torrents")
		for _, x := range [][2]string{{actStart, hash(4)}, {actStop, hash(9)}, {actStart, hash(2)}, {actStop, "all"}, {actStop, hash(3) + "|" + hash(4)}, {actStop, ""}, {"delete", hash(4)}, {"", hash(2)}} {
			if err := do(x[0], x[1]); !errors.Is(err, services.ErrRefused) {
				t.Errorf("old %v, %v: %v", old, x, err)
			}
		}
		if f.times("POST /torrents") != n {
			t.Error("something was asked for")
		}
		// It says yes whatever comes of it.
		f.stuck = true
		if err := do(actStop, hash(4)); !errors.Is(err, services.ErrNoChange) {
			t.Error(old, err)
		}
	}
}

func TestHowMuchIsShown(t *testing.T) {
	f, c := newFake(t)
	for n := range 300 {
		f.torrents[hash(1000+n)] = tor(fmt.Sprint("More ", n), "stoppedDL", 0.1, nil)
		f.torrents[hash(2000+n)] = tor(fmt.Sprint("Given ", n), "stalledUP", 1, nil)
	}
	for _, view := range []string{viewDownloads, viewSharing} {
		v := read(t, seeing(c, view, nil))
		if len(v.Rows) != maxRows || !strings.Contains(v.Rows[0].Name, map[string]string{viewDownloads: "Paper", viewSharing: "Debian"}[view]) {
			t.Error(view, len(v.Rows), v.Rows[0].Name)
		}
	}
	for n := range 300 {
		f.torrents[hash(3000+n)] = tor(fmt.Sprint("Lost ", n), "missingFiles", 0.1, nil)
	}
	if v := read(t, seeing(c, viewDownloads, nil)); len(v.Rows) != maxRows || v.Status.Facts[0].Value != 302 {
		t.Error(len(v.Rows), v.Status)
	}
	for n := range 300 {
		delete(f.torrents, hash(3000+n))
	}
	if v := read(t, c); len(v.Rows) != 2+few+2 || !strings.Contains(figures(v), "downloading 2/308, sharing 2/304") {
		t.Error(len(v.Rows), figures(v))
	}
}

func TestALibraryOfMegabytesIsRead(t *testing.T) {
	f, c := newFake(t)
	for n := range 5000 {
		x := tor(fmt.Sprint("More ", n), "stalledUP", 1, nil)
		x["magnet_uri"] = strings.Repeat("x", 700)
		f.torrents[hash(1000+n)] = x
	}
	if got := figures(read(t, c)); !strings.Contains(got, "sharing 2/5004") {
		t.Error(got)
	}
}

func TestWhyATorrentFailed(t *testing.T) {
	for line, want := range map[string]string{
		`Alerte. Torrent : "x". Raison : "a1 file_open (/a) error: Permission denied"`:   "Permission denied",
		`Reason: "e07f7e file_open (/downloads/My error: a file) error: No space left".`: "No space left",
		`Reason: "it does not say"`:           "",
		`Reason: "a error: /home/ana/secret"`: "",
		"":                                    "",
		`Reason: "a error: ` + strings.Repeat("ñ", 200) + `"`: strings.Repeat("ñ", 79) + "…",
	} {
		if got := reason(line); got != want {
			t.Errorf("%q: %q", line, got)
		}
	}
	// A log that cannot be read is not a reading that fails.
	f, c := newFake(t)
	f.log = nil
	if v := read(t, seeing(c, viewDownloads, nil)); v.Rows[0].After != "" || v.Rows[0].Tone != "bad" {
		t.Error(said(v.Rows[0]))
	}
}

func TestRates(t *testing.T) {
	for v, want := range map[float64]string{0: "0.0 MB/s", 1024: "1 KB/s", 0.09 * mb: "92 KB/s", 0.1 * mb: "0.1 MB/s", 1.26 * mb: "1.3 MB/s"} {
		value, unit, decimals := rate(v)
		if got := fmt.Sprintf("%.*f %s", decimals, *value, unit); got != want {
			t.Errorf("%v: %s, want %s", v, got, want)
		}
	}
}
