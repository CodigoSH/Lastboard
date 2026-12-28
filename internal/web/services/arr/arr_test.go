package arr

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
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// noon is when these tests are.
var noon = time.Date(2026, 12, 28, 12, 20, 0, 0, time.UTC)

type m = map[string]any

const goodKey = "good"

// fake is an invented Sonarr or Radarr that answers as 4.0.20 and 7.1.2 do.
type fake struct {
	adapter
	mu       sync.Mutex
	status   int    // what every request gets, when set
	page     string // what every request gets, when it is another program
	appName  string
	queue    []m
	health   []m
	calendar []m
	missing  []m
	total    int // how many are missing, when they are more than it gives
	library  []m
	folders  []m
	history  []m
	clients  []m
	tried    []m           // what the trial of the clients says
	hang     time.Duration // how long that takes
	message  string        // what a command says when it is over
	ends     string        // and how it ends; "" never
	locked   bool          // the key is not good for asking how it goes
	asked    []string
	bodies   []string
	queries  map[string]string
}

func newFake(t *testing.T, a adapter) (*fake, services.Config) {
	t.Helper()
	was, wait, every, slow := clock, searchWait, look, clientsWait
	clock = func() time.Time { return noon }
	look = time.Millisecond
	t.Cleanup(func() { clock, searchWait, look, clientsWait = was, wait, every, slow })
	f := &fake{adapter: a, appName: a.name, ends: "completed", queries: map[string]string{},
		clients: []m{{"id": 1, "enable": true, "name": "SABnzbd"}, {"id": 2, "enable": false, "name": "Old one"}},
		tried:   []m{{"id": 1, "isValid": true}},
		folders: []m{{"accessible": true, "freeSpace": 633e9}, {"accessible": true, "freeSpace": 680e9}, {"accessible": false, "freeSpace": 0}}}
	if a.films {
		f.withMovies()
	} else {
		f.withSeries()
	}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, services.Config{URL: srv.URL, Values: map[string]string{}, Show: map[string]bool{}, Secrets: map[string]string{"key": goodKey}}
}

func of(id int, title string) m {
	return m{"id": id, "title": title, "images": []m{{"coverType": "banner"}, {"coverType": "poster"}}}
}

func ep(id, season, number int, series m, days int, have bool) m {
	return m{"id": id, "seasonNumber": season, "episodeNumber": number, "title": fmt.Sprint("Part ", number),
		"airDateUtc": noon.AddDate(0, 0, days).Add(8 * time.Hour).Format(time.RFC3339), "hasFile": have, "monitored": true, "series": series}
}

func (f *fake) withSeries() {
	harbour, orbit, kitsune, isle := of(1, "Harbour Lights"), of(2, "The Long Orbit"), of(8, "Kitsune Days"), of(5, "The Lighthouse")
	row := func(id int, download, status, tracked, state string, size, left float64, needs any, s, e m) m {
		out := m{"id": id, "downloadId": download, "title": "Some.Release.S01E01-GRP", "status": status,
			"trackedDownloadStatus": tracked, "trackedDownloadState": state, "size": size, "sizeleft": left}
		if needs != nil {
			out["timeleft"] = needs
		}
		if s != nil {
			out["series"], out["episode"] = s, e
		}
		return out
	}
	f.queue = []m{
		row(1, "paused", "paused", "ok", "downloading", 1000, 500, nil, harbour, ep(11, 6, 1, harbour, 1, false)),
		row(2, "pack", "downloading", "ok", "downloading", 19e9, 12e9, "1.06:12:00", orbit, ep(22, 2, 2, orbit, -9, false)),
		row(3, "pack", "downloading", "ok", "downloading", 19e9, 12e9, "1.06:12:00", orbit, ep(21, 2, 1, orbit, -9, false)),
		row(4, "pack", "downloading", "ok", "downloading", 19e9, 12e9, "1.06:12:00", orbit, ep(23, 2, 3, orbit, -9, false)),
		row(5, "one", "downloading", "ok", "downloading", 2400, 900, "00:06:12", harbour, ep(12, 3, 5, harbour, -7, false)),
		row(6, "unknown", "queued", "ok", "downloading", 800, 800, "00:18:40", nil, nil),
		row(7, "stuck", "completed", "warning", "importPending", 2100, 0, "00:00:00", kitsune, ep(81, 2, 11, kitsune, -2, false)),
		row(8, "failed", "failed", "warning", "downloading", 2100, 0, "00:00:00", isle, ep(51, 1, 6, isle, -5, false)),
	}
	f.queue[6]["statusMessages"] = []m{{"title": "x", "messages": []string{"No files found are eligible for import"}}}
	f.queue[7]["errorMessage"] = "Aborted, cannot be completed"
	f.health = []m{{"source": "IndexerStatusCheck", "type": "warning", "message": "Indexers unavailable due to failures: Shelf"},
		{"source": "UpdateCheck", "type": "notice", "message": "New update is available"}}
	f.calendar = []m{ep(13, 3, 6, harbour, 0, false), ep(24, 2, 8, orbit, 3, true), ep(14, 3, 7, harbour, 7, false), ep(15, 3, 8, harbour, -1, false)}
	f.missing = []m{ep(81, 2, 11, kitsune, -2, false), ep(12, 3, 5, harbour, -7, false)}
	f.total = 54
	f.library = []m{{"title": "a", "statistics": m{"sizeOnDisk": 3e9}}, {"title": "just added"}}
	ago := func(hours int, series m) m {
		return m{"date": noon.Add(-time.Duration(hours) * time.Hour).Format(time.RFC3339), "series": series}
	}
	f.history = []m{ago(3, kitsune), ago(4, kitsune), ago(30, orbit), ago(31, nil)}
}

func (f *fake) withMovies() {
	film := func(id int, title string, have, available, monitored bool, cinemas, digital, physical any) m {
		out := of(id, title)
		out["year"], out["hasFile"], out["isAvailable"], out["monitored"], out["sizeOnDisk"] = 2020+id, have, available, monitored, 4e9
		for key, days := range map[string]any{"inCinemas": cinemas, "digitalRelease": digital, "physicalRelease": physical} {
			if days, ok := days.(int); ok {
				out[key] = noon.Truncate(24*time.Hour).AddDate(0, 0, days).Format(time.RFC3339)
			}
		}
		return out
	}
	f.library = []m{
		film(1, "The Glass Coast", true, true, true, -400, -300, 16),
		film(2, "Seven Winters", false, false, true, -40, 9, 40),
		film(3, "Signal Hill", false, true, true, -500, -80, -60),
		film(4, "The Cartographer", false, true, true, -300, -60, nil),
		film(5, "Nobody looks for it", false, true, false, -300, -70, nil),
		film(6, "Low Tide", false, false, true, 0, nil, nil),
		film(7, "Only in cinemas", false, true, true, -20, 90, nil),
	}
	f.calendar = []m{f.library[0], f.library[1], f.library[5]}
	f.queue = []m{{"id": 1, "downloadId": "d", "title": "The.Cartographer.2026-GRP", "status": "downloading", "trackedDownloadStatus": "ok",
		"size": 1000, "sizeleft": 440, "timeleft": "00:21:30", "movie": f.library[3]}}
	f.history = []m{{"date": noon.Add(-3 * time.Hour).Format(time.RFC3339), "movie": f.library[0]}}
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	defer f.mu.Unlock()
	path, api := strings.CutPrefix(r.URL.Path, "/api/v3")
	f.asked = append(f.asked, r.Method+" "+path)
	f.queries[path] = r.URL.RawQuery
	send := func(status int, v any) {
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(v)
	}
	list := func(of []m) any { return append([]m{}, of...) }
	switch {
	case f.status != 0:
		w.WriteHeader(f.status)
	case f.page != "" || !api:
		io.WriteString(w, cmp.Or(f.page, "<html>"))
	case r.Header.Get("X-Api-Key") != goodKey:
		w.WriteHeader(http.StatusUnauthorized)
	case path == "/system/status":
		send(200, m{"appName": f.appName, "version": "4.0.20.3014", "instanceName": "Mine"})
	case path == "/queue":
		send(200, m{"totalRecords": len(f.queue), "records": list(f.queue)})
	case path == "/health":
		send(200, list(f.health))
	case path == "/calendar":
		send(200, list(f.calendar))
	case path == "/wanted/missing":
		send(200, m{"totalRecords": f.total, "records": list(f.missing)})
	case path == "/series" && !f.films, path == "/movie" && f.films:
		send(200, list(f.library))
	case path == "/rootfolder":
		send(200, list(f.folders))
	case path == "/history":
		send(200, m{"records": list(f.history)})
	case path == "/downloadclient":
		send(200, list(f.clients))
	case path == "/downloadclient/testall" && r.Method == http.MethodPost:
		time.Sleep(f.hang)
		status := 200
		if slices.ContainsFunc(f.tried, func(x m) bool { return x["isValid"] != true }) {
			status = 400
		}
		send(status, list(f.tried))
	case path == "/command" && r.Method == http.MethodPost:
		f.bodies = append(f.bodies, string(body))
		send(201, m{"id": 9, "status": "queued"})
	case path == "/command/9" && f.locked:
		w.WriteHeader(http.StatusUnauthorized)
	case path == "/command/9":
		send(200, m{"id": 9, "status": cmp.Or(f.ends, "started"), "message": f.message})
	case strings.HasPrefix(path, "/episode/"), strings.HasPrefix(path, "/movie/"):
		all := f.missing
		if f.films {
			all = f.library
		}
		for _, x := range all {
			if strings.HasSuffix(path, fmt.Sprint("/", x["id"])) {
				send(200, x)
				return
			}
		}
		send(404, m{"message": "NotFound"})
	default:
		send(404, m{"message": "NotFound"})
	}
}

func (f *fake) set(do func()) {
	f.mu.Lock()
	defer f.mu.Unlock()
	do()
}

func (f *fake) times(what string) (n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, a := range f.asked {
		if a == what {
			n++
		}
	}
	return n
}

func read(t *testing.T, a adapter, c services.Config) services.View {
	t.Helper()
	v, err := a.Read(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// seeing is c with another view, choices and values, given as key, value.
func seeing(c services.Config, view string, show map[string]bool, more ...string) services.Config {
	c.Values = map[string]string{"view": view}
	for i := 0; i < len(more); i += 2 {
		c.Values[more[i]] = more[i+1]
	}
	if show != nil {
		c.Show = show
	}
	return c
}

// said is a row in one line: its group, its name, what is small beside it, its mark, its tone and its values.
func said(r services.Row) string {
	out := []string{r.Group, r.Name, r.After, r.Mark, r.Tone}
	for _, v := range r.Values {
		x := string(v.Kind) + " " + v.Text
		if v.Value != nil {
			x += fmt.Sprint(int64(*v.Value))
		}
		out = append(out, strings.TrimSpace(x))
	}
	return strings.ReplaceAll(strings.Join(out, "|"), "widget.service.", "")
}

func same(t *testing.T, rows []services.Row, want ...string) {
	t.Helper()
	var got []string
	for _, r := range rows {
		got = append(got, said(r))
	}
	if !slices.Equal(got, want) {
		t.Errorf("rows:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func figures(v services.View) string {
	var out []string
	for _, x := range v.KPIs {
		n := "-"
		if x.Value != nil {
			n = fmt.Sprint(int64(*x.Value))
		}
		out = append(out, x.Key+" "+n)
	}
	return strings.Join(out, ", ")
}

func dayAt(days int, more time.Duration) int64 {
	return noon.Truncate(24*time.Hour).AddDate(0, 0, days).Add(more).UnixMilli()
}

// evening is when the episodes of these tests are on, and midday what a whole day is said by.
func evening(days int) int64 { return dayAt(days, 20*time.Hour+20*time.Minute) }
func midday(days int) int64  { return dayAt(days, 12*time.Hour) }

func TestTheSummaryOfSeries(t *testing.T) {
	_, c := newFake(t, sonarr)
	c.Show["size"] = true
	v := read(t, sonarr, c)
	if got := figures(v); got != "downloading 4, missing 54, week 2, library 2, size 3000000000, free 633000000000" {
		t.Error(got)
	}
	same(t, v.Rows,
		"arr.attention|Indexers unavailable due to failures: Shelf|||warn|arr.warning",
		"arr.attention|The Lighthouse · S1 E6|Aborted, cannot be completed||bad|arr.failed",
		"arr.attention|Kitsune Days · S2 E11|No files found are eligible for import||warn|arr.not_imported",
		"arr.downloading|Harbour Lights · S3 E5|||ok|span 372",
		"arr.downloading|The Long Orbit · S2 E1–E3|||ok|span 108720",
		"arr.downloading|Harbour Lights · S6 E1|||off|homeassistant.paused",
		"arr.downloading|Some.Release.S01E01-GRP|||off|arr.queued",
		fmt.Sprint("arr.next|Harbour Lights · S3 E6|||ok|moment ", evening(0)),
		fmt.Sprint("arr.next|The Long Orbit · S2 E8|||ok|moment ", evening(3)))
	if v.Status.Tone != "warn" || len(v.Status.Facts) != 1 || v.Status.Facts[0].Value != 3 || v.Note != "v4.0.20" || v.Link != c.URL || !slices.Equal(v.Actions, []string{"feeds"}) {
		t.Errorf("%+v", v)
	}
	if !strings.HasPrefix(v.Rows[1].Face, "/api/service/picture/") || v.Rows[6].Face != "" {
		t.Errorf("faces %q %q", v.Rows[1].Face, v.Rows[6].Face)
	}
}

func TestTheSummaryOfMovies(t *testing.T) {
	f, c := newFake(t, radarr)
	v := read(t, radarr, c)
	// Of the missing, neither the one that is not out nor the one nobody looks for.
	if got := figures(v); got != "downloading 1, missing 3, week 1, library 7, free 633000000000" {
		t.Error(got)
	}
	same(t, v.Rows,
		"arr.downloading|The Cartographer|||ok|span 1290",
		fmt.Sprint("arr.next|Low Tide|||ok|date ", midday(0)),
		fmt.Sprint("arr.next|Seven Winters|||off|date ", midday(9)),
		fmt.Sprint("arr.next|The Glass Coast|||ok|date ", midday(16)))
	if v.Status.Text != "attention.all_good" || v.Status.Tone != "ok" {
		t.Errorf("%+v", v.Status)
	}
	if f.times("POST /downloadclient/testall") != 0 {
		t.Error("the clients were tried with a queue in sight")
	}
}

func TestWhatWentWrongIsAmongTheDownloadsWhenItHasNoPlaceOfItsOwn(t *testing.T) {
	_, c := newFake(t, sonarr)
	c.Show = map[string]bool{"attention": false, "next": false}
	v := read(t, sonarr, c)
	if len(v.Rows) != 5 || v.Rows[0].Group != k("downloading") || v.Rows[0].Tone != "bad" {
		t.Errorf("%+v", v.Rows)
	}
	c.Show = map[string]bool{"attention": false, "next": false, "queue": false}
	if v := read(t, sonarr, c); v.Rows != nil || v.KPIs == nil {
		t.Errorf("only its figures: %+v", v)
	}
}

func TestTheDownloads(t *testing.T) {
	_, c := newFake(t, sonarr)
	v := read(t, sonarr, seeing(c, "queue", nil))
	same(t, v.Rows,
		"|The Lighthouse|S1 E6 · Aborted, cannot be completed||bad|arr.failed",
		"|Kitsune Days|S2 E11 · No files found are eligible for import||warn|arr.not_imported",
		"|Harbour Lights|S3 E5||ok|span 372|bytes 2400",
		"|The Long Orbit|S2 E1–E3||ok|span 108720|bytes 19000000000",
		"|Harbour Lights|S6 E1||off|homeassistant.paused|bytes 1000",
		"|Some.Release.S01E01-GRP|||off|arr.queued|bytes 800")
	if p := v.Rows[2].Progress; p == nil || *p != 62.5 || v.Rows[0].Progress != nil {
		t.Error("progress", p)
	}
	if figures(v) != "count 4" || !v.KPIs[0].Mini {
		t.Error(figures(v))
	}
	v = read(t, sonarr, seeing(c, "queue", map[string]bool{"weight": false, "act_feeds": false, "faces": false, "version": false, "link": false, "status": false}))
	if len(v.Rows[2].Values) != 1 || v.Actions != nil || v.Rows[0].Face != "" || v.Note != "" || v.Link != "" || v.Status.Facts != nil || v.Status.Tone != "warn" {
		t.Errorf("%+v", v)
	}
}

func TestWhatADownloadIsDoing(t *testing.T) {
	for _, x := range []struct{ status, tracked, state, left, word, tone string }{
		{"downloading", "ok", "downloading", "00:00:00", "arr.coming_in", "ok"},
		{"downloading", "ok", "downloading", "", "arr.coming_in", "ok"},
		{"completed", "ok", "importing", "00:00:00", "arr.importing", "ok"},
		{"completed", "ok", "importPending", "00:00:00", "arr.importing", "ok"},
		{"completed", "warning", "importBlocked", "", "arr.not_imported", "warn"},
		{"completed", "error", "importPending", "", "arr.failed", "bad"},
		{"completed", "ok", "failedPending", "", "arr.failed", "bad"},
		{"downloading", "warning", "downloading", "", "arr.stuck", "warn"},
		{"warning", "ok", "downloading", "", "arr.stuck", "warn"},
		{"downloadClientUnavailable", "", "", "", "arr.stuck", "warn"},
		{"delay", "", "", "", "arr.queued", "off"},
	} {
		f, c := newFake(t, radarr)
		f.queue = []m{{"id": 1, "title": "x", "status": x.status, "trackedDownloadStatus": x.tracked, "trackedDownloadState": x.state, "timeleft": x.left, "size": 0}}
		v := read(t, radarr, seeing(c, "queue", nil))
		same(t, v.Rows, "|x|||"+x.tone+"|"+x.word)
	}
}

func TestHowLongADownloadStillNeeds(t *testing.T) {
	for text, want := range map[string]float64{"00:06:12": 372, "1.06:12:00": 108720, "10.00:00:01": 864001, "00:00:01.5000000": 1, "": 0, "soon": 0, "1:2:3:4": 0} {
		if got := (load{record: record{TimeLeft: text}}).left(); got != want {
			t.Errorf("%q: %v, want %v", text, got, want)
		}
	}
}

func TestWhichEpisodesADownloadBrings(t *testing.T) {
	e := func(season, number int) episode { return episode{SeasonNumber: season, EpisodeNumber: number} }
	for want, all := range map[string][]episode{"": nil, "S2 E9": {e(2, 9)}, "S2 E1–E10": {e(2, 10), e(2, 1), e(2, 3)}, "S1–S3": {e(3, 1), e(1, 9)}} {
		if got := (load{episodes: all}).code(); got != want {
			t.Errorf("%q, want %q", got, want)
		}
	}
}

// With its download client down the service gives an empty queue and says nothing.
func TestAClientThatDoesNotAnswerIsSaid(t *testing.T) {
	down := func(t *testing.T) (*fake, services.Config) {
		f, c := newFake(t, sonarr)
		f.queue, f.health = nil, nil
		f.tried = []m{{"id": 1, "isValid": false, "validationFailures": []m{{"errorMessage": "Unable to connect to SABnzbd"}}}}
		return f, c
	}
	f, c := down(t)
	v := read(t, sonarr, c)
	if v.Rows[0].Name != "SABnzbd" || v.Rows[0].Values[0].Text != k("silent") || !v.Rows[0].Values[0].Bad || v.KPIs[0].Value != nil {
		t.Errorf("%+v", v)
	}
	if v.Status.Text != k("client_silent") || v.Status.Name != "SABnzbd" || v.Status.Tone != "warn" {
		t.Errorf("%+v", v.Status)
	}
	v = read(t, sonarr, seeing(c, "queue", nil))
	same(t, v.Rows, "|SABnzbd|Unable to connect to SABnzbd||bad|arr.silent")
	if v.KPIs[0].Value != nil || v.Status.Text != k("client_silent") {
		t.Error("it counts what it cannot see")
	}
	// It signs in each time, so it is not tried at every reading.
	if n := f.times("POST /downloadclient/testall"); n != 1 {
		t.Errorf("tried %d times", n)
	}

	f, c = down(t)
	f.tried[0]["validationFailures"] = []m{{"errorMessage": "Authentication failure"}}
	if v := read(t, sonarr, c); v.Rows[0].Values[0].Text != k("failing") || v.Status.Text != k("client_failing") {
		t.Errorf("%+v", v)
	}

	// Once the service says it itself, it is not tried.
	f, c = down(t)
	f.health = []m{{"source": "DownloadClientStatusCheck", "type": "error", "message": "All download clients are unavailable due to failures"}}
	v = read(t, sonarr, seeing(c, "queue", nil))
	same(t, v.Rows, "|All download clients are unavailable due to failures|||bad|homeassistant.error")
	if f.times("POST /downloadclient/testall") != 0 || v.KPIs[0].Value != nil {
		t.Error("tried, or counted")
	}

	// One that does not even say no.
	f, c = down(t)
	f.hang, clientsWait = 200*time.Millisecond, 20*time.Millisecond
	if v := read(t, sonarr, c); v.Rows[0].Name != "SABnzbd" || v.Status.Text != k("client_silent") {
		t.Errorf("%+v", v)
	}
	// Of two, which one it was is not known, so neither is blamed.
	f, c = down(t)
	f.clients = append(f.clients, m{"id": 3, "enable": true, "name": "qBittorrent"})
	f.hang, clientsWait = 200*time.Millisecond, 20*time.Millisecond
	if v := read(t, sonarr, c); len(v.Rows) == 0 || v.Rows[0].Name == "SABnzbd" {
		t.Errorf("%+v", v.Rows)
	}
	// Whoever asked went away: that says nothing of the client, and is not kept.
	f, c = down(t)
	f.hang, clientsWait = 100*time.Millisecond, 4*time.Second
	short, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cancel()
	_, _ = sonarr.Read(short, c)
	f.set(func() { f.hang, f.tried = 0, []m{{"id": 1, "isValid": true}} })
	if v := read(t, sonarr, seeing(c, "queue", nil)); v.Status.Text != k("no_downloads") {
		t.Errorf("%+v", v.Status)
	}

	// Nothing to try, and nothing wrong.
	f, c = down(t)
	f.clients = nil
	if v := read(t, sonarr, seeing(c, "queue", nil)); v.Status.Text != k("no_downloads") || *v.KPIs[0].Value != 0 || f.times("POST /downloadclient/testall") != 0 {
		t.Errorf("%+v", v)
	}
	f, c = down(t)
	f.tried = []m{{"id": 1, "isValid": true}}
	if v := read(t, sonarr, seeing(c, "queue", nil)); v.Status.Text != k("no_downloads") || len(v.Rows) != 0 || v.Rows == nil {
		t.Errorf("%+v", v)
	}
}

func TestWhatIsComing(t *testing.T) {
	f, c := newFake(t, sonarr)
	v := read(t, sonarr, seeing(c, "next", nil))
	same(t, v.Rows, fmt.Sprint("|Harbour Lights|S3 E6 · Part 6||ok|moment ", evening(0)), fmt.Sprint("|The Long Orbit|S2 E8 · Part 8|arr.downloaded|ok|moment ", evening(3)))
	if v.Status.Facts[0].Label != k("ahead_7") || v.Status.Facts[0].Value != 2 || figures(v) != fmt.Sprint("soonest ", evening(0)) || v.Actions != nil {
		t.Errorf("%+v", v)
	}
	// From a week on the day of the week would be taken for this one's: it says the date.
	v = read(t, sonarr, seeing(c, "next", map[string]bool{"have": false}, "days", "14"))
	if len(v.Rows) != 3 || v.Rows[1].Mark != "" || v.Rows[2].Values[0].Kind != services.KindDate || v.Status.Facts[0].Label != k("ahead_14") {
		t.Errorf("%+v", v)
	}
	f.set(func() { f.calendar = nil })
	v = read(t, sonarr, seeing(c, "next", nil))
	if v.Rows == nil || v.Status.Facts[0].Value != 0 || v.KPIs[0].Value != nil {
		t.Errorf("%+v", v)
	}

	_, c = newFake(t, radarr)
	v = read(t, radarr, seeing(c, "next", nil))
	same(t, v.Rows,
		fmt.Sprint("|Low Tide|||ok|date ", midday(0), "|arr.cinemas"),
		fmt.Sprint("|Seven Winters|||off|date ", midday(9), "|arr.digital"),
		fmt.Sprint("|The Glass Coast||arr.downloaded|ok|date ", midday(16), "|arr.disc"))
}

// A movie comes out on a date, wherever its server is.
func TestAMovieComesOutTheSameDayEverywhere(t *testing.T) {
	for _, hours := range []int{-9, 13} {
		_, c := newFake(t, radarr)
		zone := time.FixedZone("there", hours*3600)
		clock = func() time.Time { return time.Date(2026, 12, 28, 12, 0, 0, 0, zone) }
		v := read(t, radarr, seeing(c, "next", nil))
		if len(v.Rows) != 3 || v.Rows[0].Name != "Low Tide" || v.Rows[0].Tone != "ok" || time.UnixMilli(int64(*v.Rows[0].Values[0].Value)).In(zone).Day() != 28 {
			t.Errorf("%d: %+v", hours, v.Rows)
		}
	}
}

func TestCovers(t *testing.T) {
	_, c := newFake(t, sonarr)
	v := read(t, sonarr, seeing(c, "covers", nil))
	// A series once, whatever it brings this month.
	if len(v.Posters) != 2 || v.Posters[0].Title != "Harbour Lights" || v.Posters[0].Caption != "Harbour Lights" || v.Posters[0].Says == nil || !strings.HasPrefix(v.Posters[0].Image, "/api/service/picture/") {
		t.Errorf("%+v", v.Posters)
	}
	if v.Status.Facts[0].Value != 3 || figures(v) != fmt.Sprint("soonest ", evening(0)) {
		t.Errorf("%+v %s", v.Status, figures(v))
	}
	f, c := newFake(t, sonarr)
	v = read(t, sonarr, seeing(c, "covers", nil, "covers", "recent"))
	if len(v.Posters) != 2 || v.Posters[0].Title != "Kitsune Days" || v.Posters[0].At != noon.Add(-3*time.Hour).UnixMilli() || !strings.Contains(f.queries["/history"], "eventType=3") {
		t.Errorf("%+v", v.Posters)
	}
	v = read(t, sonarr, seeing(c, "covers", map[string]bool{"caption": false}, "covers", "recent"))
	if v.Posters[0].Caption != "" || v.Posters[0].At != 0 {
		t.Errorf("%+v", v.Posters)
	}
	f.set(func() { f.history, f.health, f.queue = nil, nil, f.queue[:1] })
	v = read(t, sonarr, seeing(c, "covers", nil, "covers", "recent"))
	if v.Posters == nil || v.Status.Text != k("nothing_recent") {
		t.Errorf("%+v", v)
	}
	f.set(func() { f.calendar = nil })
	if v = read(t, sonarr, seeing(c, "covers", nil)); v.Status.Text != k("nothing_ahead") {
		t.Errorf("%+v", v)
	}
}

func TestWhatIsMissing(t *testing.T) {
	f, c := newFake(t, sonarr)
	v := read(t, sonarr, seeing(c, "missing", nil))
	if !strings.Contains(f.queries["/wanted/missing"], "monitored=true") {
		t.Error(f.queries["/wanted/missing"])
	}
	same(t, v.Rows, fmt.Sprint("|Kitsune Days|S2 E11 · Part 11||off|since ", evening(-2)), fmt.Sprint("|Harbour Lights|S3 E5 · Part 5||off|since ", evening(-7)))
	if a := v.Rows[0].Act; a == nil || a.ID != "search" || a.On != "81" || a.Is != nil || v.Status.Facts[0].Value != 54 || figures(v) != "count 54" || !slices.Equal(v.Actions, []string{"search_all"}) {
		t.Errorf("%+v", v)
	}
	v = read(t, sonarr, seeing(c, "missing", map[string]bool{"act_search": false}))
	if v.Rows[0].Act != nil || v.Actions != nil {
		t.Errorf("%+v", v)
	}
	f, c = newFake(t, radarr)
	v = read(t, radarr, seeing(c, "missing", nil))
	same(t, v.Rows, fmt.Sprint("|Only in cinemas|2027||off|since ", dayAt(-20, 0)), fmt.Sprint("|The Cartographer|2024||off|since ", dayAt(-60, 0)), fmt.Sprint("|Signal Hill|2023||off|since ", dayAt(-80, 0)))
	if v.Rows[0].Act.On != "7" || figures(v) != "count 3" {
		t.Errorf("%+v", v)
	}
	// The library is several megabytes: it is not asked for at every reading.
	read(t, radarr, seeing(c, "missing", nil))
	if n := f.times("GET /movie"); n != 1 {
		t.Errorf("asked for %d times", n)
	}
	f, c = newFake(t, radarr)
	f.library = nil
	if v = read(t, radarr, seeing(c, "missing", nil)); v.Status.Text != k("nothing_missing") || v.Actions != nil || v.Rows == nil {
		t.Errorf("%+v", v)
	}
}

// What is downloaded and what is missing are not for the guests of a board.
func TestAGuestIsToldLess(t *testing.T) {
	for _, a := range []adapter{sonarr, radarr} {
		f, c := newFake(t, a)
		f.health = []m{{"source": "x", "type": "error", "message": "Something private"}}
		c.Guest = true
		for _, x := range [][]string{{"queue"}, {"missing"}, {"covers", "covers", "recent"}} {
			v := read(t, a, seeing(c, x[0], nil, x[1:]...))
			if v.Notice == nil || v.Rows != nil || v.Posters != nil || v.KPIs != nil || v.Actions != nil {
				t.Errorf("%s %v: %+v", a.id, x, v)
			}
		}
		for _, view := range []string{"summary", "next", "covers"} {
			v := read(t, a, seeing(c, view, nil))
			for _, r := range v.Rows {
				// Neither what has been downloaded, which is said by a mark and by the tone.
				if (view == "summary" && r.Group != k("next")) || r.Mark != "" || (r.Tone == "ok" && (strings.Contains(r.Name, "Orbit") || strings.Contains(r.Name, "Glass"))) {
					t.Errorf("%s %s: %+v", a.id, view, r)
				}
			}
			if v.Status.Tone != "ok" || (view != "next" && v.Status.Text != k("connected")) {
				t.Errorf("%s %s: %+v", a.id, view, v.Status)
			}
		}
		c.Show = map[string]bool{"guests": true}
		if v := read(t, a, seeing(c, "queue", nil)); len(v.Rows) == 0 {
			t.Error("its owner wants them told")
		}
	}
}

func TestWhyItCannotBeRead(t *testing.T) {
	for _, x := range []struct {
		do   func(f *fake, c *services.Config)
		want error
	}{
		{func(f *fake, c *services.Config) { c.Secrets["key"] = "bad" }, services.ErrAuthRejected},
		{func(f *fake, c *services.Config) { c.Secrets = nil }, services.ErrAuthRequired},
		{func(f *fake, c *services.Config) { f.status = 503 }, services.ErrUnreachable},
		{func(f *fake, c *services.Config) { f.status = 404 }, services.ErrUnsupported},
		{func(f *fake, c *services.Config) { f.page = "<html>something else" }, services.ErrUnsupported},
		// The other one of the two answers most of the same.
		{func(f *fake, c *services.Config) { f.appName = "Radarr" }, services.ErrUnsupported},
		{func(f *fake, c *services.Config) { c.URL = "http://127.0.0.1:1" }, services.ErrUnreachable},
	} {
		f, c := newFake(t, sonarr)
		x.do(f, &c)
		if _, err := sonarr.Read(context.Background(), c); !errors.Is(err, x.want) {
			t.Errorf("%v, want %v", err, x.want)
		}
	}
}

func TestSearching(t *testing.T) {
	for _, x := range []struct {
		adapter
		action, on, body string
	}{
		{sonarr, "feeds", "", `{"name":"RssSync"}`},
		{sonarr, "search_all", "", `{"monitored":true,"name":"MissingEpisodeSearch"}`},
		{radarr, "search_all", "", `{"name":"MissingMoviesSearch"}`},
		{sonarr, "search", "81", `{"episodeIds":[81],"name":"EpisodeSearch"}`},
		{radarr, "search", "3", `{"movieIds":[3],"name":"MoviesSearch"}`},
	} {
		f, c := newFake(t, x.adapter)
		do := func() error {
			if x.on != "" {
				return x.ActOn(context.Background(), c, x.action, x.on, "")
			}
			return x.Act(context.Background(), c, x.action, "")
		}
		f.message = "Episode search completed. 1 reports downloaded."
		if err := do(); err != nil || !slices.Equal(f.bodies, []string{x.body}) {
			t.Errorf("%s %s: %v %v", x.id, x.action, err, f.bodies)
		}
		f.set(func() { f.message = "Completed. 0 reports downloaded." })
		if err := do(); !errors.Is(err, services.ErrNothing) {
			t.Errorf("%s %s, nothing found: %v", x.id, x.action, err)
		}
		searchWait = 5 * time.Second
		for _, ends := range []string{"failed", "aborted", "cancelled", "orphaned"} {
			f.set(func() { f.ends = ends })
			if err := do(); !errors.Is(err, services.ErrRefused) {
				t.Errorf("%s %s, %s: %v", x.id, x.action, ends, err)
			}
		}
		// It goes on by itself: a long one is not a failure.
		f.set(func() { f.ends = "" })
		searchWait = 20 * time.Millisecond
		if err := do(); err != nil {
			t.Errorf("%s %s, long: %v", x.id, x.action, err)
		}
		// Its key stopped being good while it was waited for.
		f.set(func() { f.locked = true })
		searchWait = 5 * time.Second
		if err := do(); !errors.Is(err, services.ErrAuthRejected) {
			t.Errorf("%s %s, locked out: %v", x.id, x.action, err)
		}
		c.Secrets["key"] = "bad"
		if err := do(); !errors.Is(err, services.ErrAuthRejected) {
			t.Errorf("%s %s, a wrong key: %v", x.id, x.action, err)
		}
	}
}

// What the browser sends is whatever somebody wants.
func TestOnlyWhatIsMissingIsSearchedFor(t *testing.T) {
	f, c := newFake(t, radarr)
	for _, on := range []string{"1", "5", "99", "0", "-3", "../command", "3/../1", ""} {
		if err := radarr.ActOn(context.Background(), c, "search", on, ""); !errors.Is(err, services.ErrRefused) {
			t.Errorf("%q: %v", on, err)
		}
	}
	if err := radarr.ActOn(context.Background(), c, "feeds", "3", ""); !errors.Is(err, services.ErrRefused) {
		t.Error(err)
	}
	if err := radarr.Act(context.Background(), c, "search", ""); err == nil {
		t.Error("a search for nothing")
	}
	if len(f.bodies) != 0 || f.times("GET /movie/0") != 0 || f.times("GET /movie/-3") != 0 {
		t.Error(f.bodies, f.asked)
	}
}

func TestWhatIsKeptForOneKeyIsNotForAnother(t *testing.T) {
	a := connect(services.Config{URL: "http://a", Secrets: map[string]string{"key": "1"}})
	b := connect(services.Config{URL: "http://a", Secrets: map[string]string{"key": "2"}})
	ctx := context.Background()
	if a.place(ctx) == b.place(ctx) || a.place(ctx) == a.place(util.InternetOnly(ctx)) {
		t.Error("one place")
	}
}

// Every list has an end, whatever the library holds.
func TestHowMuchIsShown(t *testing.T) {
	f, c := newFake(t, radarr)
	one := f.queue[0]
	f.queue, f.library, f.calendar, f.history = nil, nil, nil, nil
	for i := range 130 {
		x := m{}
		for key, v := range one {
			x[key] = v
		}
		x["downloadId"] = fmt.Sprint("d", i)
		f.queue = append(f.queue, x)
		film := of(100+i, fmt.Sprint("Movie ", i))
		film["isAvailable"], film["monitored"], film["digitalRelease"] = true, true, noon.AddDate(0, 0, -1-i).Format(time.RFC3339)
		f.library = append(f.library, film)
		f.history = append(f.history, m{"date": noon.Format(time.RFC3339), "movie": film})
	}
	if v := read(t, radarr, seeing(c, "queue", nil)); len(v.Rows) != maxRows || figures(v) != "count 130" {
		t.Error(len(v.Rows), figures(v))
	}
	if v := read(t, radarr, seeing(c, "missing", nil)); len(v.Rows) != maxRows || figures(v) != "count 130" {
		t.Error(len(v.Rows), figures(v))
	}
	if v := read(t, radarr, seeing(c, "covers", nil, "covers", "recent")); len(v.Posters) != maxPosters {
		t.Error(len(v.Posters))
	}
	if v := read(t, radarr, seeing(c, "summary", nil)); len(v.Rows) != maxGlimpse {
		t.Error(len(v.Rows))
	}
}

func TestALibraryOfMegabytesIsRead(t *testing.T) {
	f, c := newFake(t, radarr)
	f.library[0]["overview"] = strings.Repeat("x", 8<<20)
	if v := read(t, radarr, seeing(c, "missing", nil)); len(v.Rows) != 3 {
		t.Errorf("%+v", v.Rows)
	}
}

func TestAMovieIsOnTheCalendarOnce(t *testing.T) {
	f, c := newFake(t, radarr)
	at := func(days int) string { return noon.Truncate(24*time.Hour).AddDate(0, 0, days).Format(time.RFC3339) }
	f.calendar = []m{of(1, "Twice")}
	f.calendar[0]["physicalRelease"], f.calendar[0]["digitalRelease"], f.calendar[0]["inCinemas"] = at(20), at(9), at(-80)
	same(t, read(t, radarr, seeing(c, "next", nil)).Rows, fmt.Sprint("|Twice|||off|date ", midday(9), "|"+strings.TrimPrefix(k("digital"), "widget.service.")))
	// Fewer days are what the field offers; anything else is a week.
	if v := read(t, radarr, seeing(c, "next", nil, "days", "400")); len(v.Rows) != 0 || v.Status.Facts[0].Label != k("ahead_7") {
		t.Errorf("%+v", v)
	}
}

func TestWhatTheOwnerSwitchesOff(t *testing.T) {
	_, c := newFake(t, sonarr)
	for _, view := range []string{"summary", "queue"} {
		if v := read(t, sonarr, seeing(c, view, map[string]bool{"act_feeds": false})); v.Actions != nil {
			t.Error(view, v.Actions)
		}
	}
}

// What a guest may not see is not even asked for.
func TestAGuestDoesNotSetOffWhatTheyCannotSee(t *testing.T) {
	f, c := newFake(t, sonarr)
	c.Guest = true
	read(t, sonarr, seeing(c, "covers", nil))
	if f.times("GET /queue") != 0 {
		t.Error("the downloads were read")
	}
}

func TestWhatTheServiceSaysIsCutShort(t *testing.T) {
	f, c := newFake(t, sonarr)
	f.queue = f.queue[7:]
	f.queue[0]["errorMessage"] = strings.Repeat("ñ", 400)
	if after := []rune(read(t, sonarr, seeing(c, "queue", nil)).Rows[0].After); len(after) > 130 {
		t.Error(len(after))
	}
}

func TestADownloadNeverIsLessThanNothing(t *testing.T) {
	f, c := newFake(t, sonarr)
	f.queue = f.queue[4:5]
	for left, want := range map[float64]float64{5000: 0, -100: 100} {
		f.set(func() { f.queue[0]["sizeleft"] = left })
		if got := *read(t, sonarr, seeing(c, "queue", nil)).Rows[0].Progress; got != want {
			t.Errorf("%v left: %v", left, got)
		}
	}
}

func TestAThingWithoutAPosterHasNoPicture(t *testing.T) {
	f, c := newFake(t, sonarr)
	f.missing[0]["series"].(m)["images"] = []m{{"coverType": "banner"}}
	v := read(t, sonarr, seeing(c, "missing", nil))
	if v.Rows[0].Face != "" || v.Rows[1].Face == "" {
		t.Errorf("%+v", v.Rows)
	}
}

// The ones it cannot place are only told of when asked.
func TestDownloadsOfNothingKnownAreAskedFor(t *testing.T) {
	for a, want := range map[adapter]string{sonarr: "includeUnknownSeriesItems=true", radarr: "includeUnknownMovieItems=true"} {
		f, c := newFake(t, a)
		read(t, a, seeing(c, "queue", nil))
		if !strings.Contains(f.queries["/queue"], want) {
			t.Error(a.id, f.queries["/queue"])
		}
	}
}
