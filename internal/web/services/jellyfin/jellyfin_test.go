package jellyfin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// noon is when these tests are.
var noon = time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)

type m = map[string]any

const hour, dayLong = time.Hour, 24 * time.Hour

func at(before time.Duration) string { return noon.Add(-before).Format("2006-01-02T15:04:05.0000000Z") }

// fake is an invented Jellyfin that answers as the real one does, 12 and 10.11:
// 401 to a key it does not know, 403 to one that is not an administrator's.
type fake struct {
	mu       sync.Mutex
	libs     []m
	things   map[string][]m // by library
	sessions []m
	plays    []m // the newest first
	tasks    []m
	users    []m
	room     m // nil: a server too old to say
	keep     int
	more     map[string]float64 // titles there are beside the ones made, by "library/type"
	restart  bool
	person   bool // the token is somebody's, not an administrator's
	body     string
	status   int // answered to everything, when set
	asked    []string
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	was := clock
	clock = func() time.Time { return noon }
	t.Cleanup(func() { clock = was })
	lib := func(id, name, kind, at string) m {
		return m{"ItemId": id, "Name": name, "CollectionType": kind, "Locations": []string{at}}
	}
	f := &fake{
		libs: []m{lib("mov", "Movies", "movies", "/srv/movies"), lib("doc", "Documentaries", "movies", "/srv/movies/docs"),
			lib("tv", "Shows", "tvshows", "/srv/tv"), lib("mus", "Music", "music", "/srv/music"), lib("set", "Collections", "boxsets", "/config/sets")},
		things: map[string][]m{}, keep: 30,
		users: []m{{"Id": "u1", "Name": "sofia", "LastActivityDate": at(hour)}, {"Id": "u2", "Name": "leo", "LastActivityDate": at(2 * hour)}, {"Id": "u3", "Name": "guest"}},
	}
	add := func(lib, id, kind, name, path string, before time.Duration, more m) {
		i := m{"Id": id, "Type": kind, "Name": name, "Path": path, "DateCreated": at(before), "RunTimeTicks": 7860 * tick, "ImageTags": m{"Primary": "t" + id}, "MediaStreams": []m{
			{"Type": "Video", "BitRate": 8e6}, {"Type": "Audio", "BitRate": 4e5}, {"Type": "Subtitle", "BitRate": 9e9}}}
		if kind == "Audio" {
			i["RunTimeTicks"] = 240 * tick
		}
		for k, v := range more {
			i[k] = v
		}
		f.things[lib] = append(f.things[lib], i)
	}
	for n, name := range []string{"Harbour of Glass", "The Ninth Orchard", "Low Tide", "Paper Lanterns"} {
		add("mov", fmt.Sprintf("m%d", n), "Movie", name, fmt.Sprintf("/srv/movies/m%d.mkv", n), time.Duration(n*4+1)*dayLong, m{"ProductionYear": 2020 + n})
	}
	add("doc", "d0", "Movie", "Inside the Reef", "/srv/movies/docs/d0.mkv", 5*hour, m{"ProductionYear": 2024})
	add("tv", "s0", "Series", "Tidewater", "/srv/tv/Tidewater", 300*dayLong, nil)
	add("tv", "s1", "Series", "North Pier", "/srv/tv/North Pier", 2*dayLong, nil)
	for n := range 4 {
		add("tv", fmt.Sprintf("e%d", n), "Episode", fmt.Sprintf("Part %d", n+1), fmt.Sprintf("/srv/tv/Tidewater/e%d.mkv", n), time.Duration(3+n)*hour,
			m{"SeriesName": "Tidewater", "SeriesId": "s0", "SeriesPrimaryImageTag": "ts0", "ParentIndexNumber": 3, "IndexNumber": 4 - n})
	}
	add("mus", "a0", "MusicAlbum", "Field Notes", "/srv/music/Field Notes", 9*dayLong, m{"AlbumArtist": "Mara Lindqvist"})
	for n := range 3 {
		add("mus", fmt.Sprintf("t%d", n), "Audio", fmt.Sprintf("Track %d", n+1), fmt.Sprintf("/srv/music/Field Notes/%d.flac", n), 9*dayLong,
			m{"ImageTags": m{}, "AlbumId": "a0", "AlbumPrimaryImageTag": "ta0"})
	}
	f.play("tv", "e0", "sofia", "Living room TV", 2820, false, "DirectPlay", nil)
	f.play("doc", "d0", "leo", "Phone", 600, false, "Transcode", m{"Bitrate": 4e6, "TranscodeReasons": []string{"VideoCodecNotSupported", "SubtitleCodecNotSupported"}})
	f.play("mus", "t1", "guest", "Kitchen", 60, true, "DirectStream", nil)
	f.sessions = append(f.sessions, m{"Id": "idle", "UserName": "leo", "DeviceName": "Tablet", "PlayState": m{}})

	seen := func(id, user, kind string, before time.Duration) {
		f.plays = append(f.plays, m{"Type": kind, "ItemId": id, "UserId": user, "Date": at(before), "Name": "sofia is playing a secret"})
	}
	seen("e0", "u1", "VideoPlayback", hour)
	seen("e0", "u1", "VideoPlayback", 90*time.Minute)
	seen("d0", "u2", "VideoPlayback", 2*hour)
	f.plays = append(f.plays, m{"Type": "SessionStarted", "UserId": "u1", "Date": at(3 * hour)})
	seen("gone", "u1", "VideoPlayback", 26*hour)
	seen("m0", "u1", "VideoPlayback", 27*hour)
	seen("t1", "gone", "AudioPlayback", 5*dayLong)

	task := func(key, name, state, status string, before, took time.Duration) {
		x := m{"Key": key, "Name": name, "State": state}
		if status != "" {
			x["LastExecutionResult"] = m{"Status": status, "StartTimeUtc": at(before + took), "EndTimeUtc": at(before)}
		}
		if state == "Running" {
			x["CurrentProgressPercentage"] = 64.2
		}
		f.tasks = append(f.tasks, x)
	}
	task("Clean", "Clean Cache", "Idle", "Completed", 9*hour, 2*time.Second)
	task("RefreshLibrary", "Scan Media Library", "Idle", "Completed", 3*hour, 4*time.Minute)
	task("Subs", "Download subtitles", "Idle", "Failed", 8*hour, time.Second)
	task("Images", "Extract images", "Running", "Completed", 20*hour, time.Minute)
	task("Never", "Never ran", "Idle", "", 0, 0)
	task("Plug", "Update plugins", "Idle", "Aborted", hour, time.Second)
	disk := func(used, free float64, dev string) m {
		return m{"UsedSpace": used, "FreeSpace": free, "DeviceId": dev}
	}
	f.room = m{"ProgramDataFolder": disk(40, 60, "ssd"), "Libraries": []m{
		{"Id": "mov", "Folders": []m{disk(71, 29, "hdd"), disk(71, 29, "hdd")}}, {"Id": "tv", "Folders": []m{disk(54, 46, "b")}}, {"Id": "mus", "Folders": []m{disk(0, -1, "")}}}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

// play has somebody watching something of a library.
func (f *fake) play(lib, id, user, device string, second float64, paused bool, method string, transcoding m) {
	var item m
	for _, x := range f.things[lib] {
		if x["Id"] == id {
			item = x
		}
	}
	f.sessions = append(f.sessions, m{"Id": user, "UserName": user, "DeviceName": device, "NowPlayingItem": item, "TranscodingInfo": transcoding,
		"PlayState": m{"PositionTicks": second * tick, "IsPaused": paused, "PlayMethod": method}})
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, r.Method+" "+r.URL.RequestURI())
	q := r.URL.Query()
	send := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	switch auth := r.Header.Get("Authorization"); {
	case f.status != 0:
		w.WriteHeader(f.status)
		_, _ = w.Write([]byte(f.body))
		return
	case strings.HasSuffix(r.URL.Path, "/Images/Primary"):
		if auth != "" {
			w.WriteHeader(http.StatusTeapot)
			return
		}
		_, _ = w.Write([]byte("\xff\xd8\xff\xe0 a cover of " + r.URL.Path))
		return
	case auth != `MediaBrowser Token="good"`:
		w.WriteHeader(http.StatusUnauthorized)
		return
	}
	if f.person && r.URL.Path != "/System/Info" && r.URL.Path != "/Sessions" {
		w.WriteHeader(http.StatusForbidden)
		return
	}
	switch r.URL.Path {
	case "/System/Info":
		send(m{"Id": "srv", "Version": "12.4.0", "HasPendingRestart": f.restart})
	case "/Library/VirtualFolders":
		send(f.libs)
	case "/Sessions":
		send(f.sessions)
	case "/Users":
		send(f.users)
	case "/ScheduledTasks":
		send(f.tasks)
	case "/System/Configuration":
		send(m{"ActivityLogRetentionDays": f.keep})
	case "/System/Info/Storage":
		if f.room == nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		send(f.room)
	case "/System/ActivityLog/Entries":
		n, _ := strconv.Atoi(q.Get("limit"))
		var got []m
		for _, p := range f.plays {
			if p["Date"].(string) >= q.Get("minDate") {
				got = append(got, p)
			}
		}
		send(m{"Items": got[:min(n, len(got))], "TotalRecordCount": len(got)})
	case "/Items":
		var got []m
		ids := strings.Split(q.Get("ids"), ",")
		for lib, list := range f.things {
			for _, x := range list {
				if q.Has("ids") && slices.Contains(ids, x["Id"].(string)) ||
					q.Get("parentId") == lib && slices.Contains(strings.Split(q.Get("includeItemTypes"), ","), x["Type"].(string)) {
					got = append(got, x)
				}
			}
		}
		slices.SortStableFunc(got, func(a, b m) int { return strings.Compare(b["DateCreated"].(string), a["DateCreated"].(string)) })
		total := len(got)
		if n, err := strconv.Atoi(q.Get("limit")); err == nil {
			got = got[:min(n, len(got))]
		}
		if got == nil {
			got = []m{}
		}
		send(m{"Items": got, "TotalRecordCount": float64(total) + f.more[q.Get("parentId")+"/"+q.Get("includeItemTypes")]})
	case "/Library/Refresh":
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func conf(url string, values map[string]string, show map[string]bool) services.Config {
	return services.Config{URL: url, Values: values, Show: show, Secrets: map[string]string{"key": "good"}}
}

func read(t *testing.T, c services.Config) services.View {
	t.Helper()
	v, err := adapter{}.Read(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func on(url, view string) services.Config { return conf(url, map[string]string{"view": view}, nil) }

func figure(t *testing.T, v services.View, key string) string {
	t.Helper()
	for _, x := range v.KPIs {
		if x.Key == key {
			if x.Value == nil {
				return "—"
			}
			return plain(*x.Value)
		}
	}
	return "none"
}

func figures(t *testing.T, v services.View, want map[string]string) {
	t.Helper()
	for key, w := range want {
		if got := figure(t, v, key); got != w {
			t.Errorf("%s = %s, want %s", key, got, w)
		}
	}
}

// told is a row as text: tone, name or kind, who, and each value.
func told(r services.Row) string {
	out := r.Tone + " " + r.Name + r.Label + " [" + r.After + "]"
	for _, x := range r.Values {
		out += " " + x.Text
		if x.Of != nil {
			out += plain(*x.Value) + "/" + plain(*x.Of)
		}
	}
	return out
}

func listed(v services.View, key string) string {
	for _, l := range v.Lists {
		if l.Key == key {
			var out []string
			for _, i := range l.Items {
				out = append(out, i.Label+"="+plain(i.Value))
			}
			return strings.Join(out, " ")
		}
	}
	return "none"
}

func picked(p services.Picked) string {
	b, _ := json.Marshal(p)
	return string(b)
}

func TestSummary(t *testing.T) {
	_, url := newFake(t)
	v := read(t, on(url, ""))
	figures(t, v, map[string]string{"playing": "2", "converting": "1", "rate": "12.4", "movies": "5", "series": "2", "songs": "3", "episodes": "none"})
	if got := listed(v, "by_library"); got != "Movies=4 Shows=2 Documentaries=1 Music=1" {
		t.Errorf("by library: %s", got)
	}
	if got := listed(v, "by_user"); got != "sofia=4 leo=1" {
		t.Errorf("who watches: %s", got)
	}
	c := v.Charts[0]
	if n := len(c.Times); n != 14 || *c.Series[0].Points[13] != 3 || *c.Series[0].Points[12] != 2 || *c.Series[0].Points[8] != 1 || *c.Series[0].Points[0] != 0 {
		t.Errorf("plays: %d days, %v", n, c.Series[0].Points)
	}
	if v.Note != "v12.4.0" || v.Link != url || v.Actions != nil {
		t.Errorf("foot: %q %q %v", v.Note, v.Link, v.Actions)
	}
	if f := v.Status.Facts; len(f) != 2 || f[0].Value != 2 || f[1].Value != 1 {
		t.Errorf("status: %+v", v.Status)
	}
	// Nobody without a library for them is told they have none.
	f, url := newFake(t)
	f.libs = f.libs[:2]
	figures(t, read(t, on(url, "")), map[string]string{"series": "none", "songs": "none", "movies": "5"})
}

func TestTheChartOnlyHasTheDaysThatAreKnown(t *testing.T) {
	f, url := newFake(t)
	f.keep = 5
	c := read(t, on(url, "")).Charts[0]
	if len(c.Times) != 5 || c.Title != k("plays_option") {
		t.Errorf("a log kept 5 days gives %d, titled %s", len(c.Times), c.Title)
	}
	f, url = newFake(t)
	f.plays = nil
	for n := range maxPlays + 50 {
		f.plays = append(f.plays, m{"Type": "VideoPlayback", "ItemId": "m0", "UserId": "u1", "Date": at(time.Duration(n) * time.Minute)})
	}
	// 4000 minutes back from noon is the 24th: its day is cut, and the 25th is the first whole one.
	if c := read(t, on(url, "")).Charts[0]; len(c.Times) != 3 || *c.Series[0].Points[0] != 1440 {
		t.Errorf("a cut log gives %d days, the first with %v", len(c.Times), *c.Series[0].Points[0])
	}
}

func TestPlaying(t *testing.T) {
	_, url := newFake(t)
	v := read(t, on(url, viewPlaying))
	want := []string{
		"ok Inside the Reef [leo · Phone] " + k("converted") + " 600/7860",
		"ok Tidewater · S3 E4 [sofia · Living room TV] " + k("direct") + " 2820/7860",
		"off Track 2 [guest · Kitchen] " + labelPaused + " 60/240",
	}
	for i, r := range v.Rows {
		if told(r) != want[i] {
			t.Errorf("row %d: %s, want %s", i, told(r), want[i])
		}
	}
	if len(v.Rows) != 3 || *v.Rows[1].Progress != 36 || v.Rows[0].Values[0].Title != k("why_subtitles") {
		t.Errorf("%d rows, progress %v, why %s", len(v.Rows), *v.Rows[1].Progress, v.Rows[0].Values[0].Title)
	}
	for i, id := range []string{"d0", "s0", "a0"} {
		data, mime, ok := services.FetchPicture(context.Background(), strings.TrimPrefix(v.Rows[i].Face, services.PicturePath))
		if !ok || mime != "image/jpeg" || !strings.Contains(string(data), "/Items/"+id+"/") {
			t.Errorf("the picture of row %d: %v %s %s", i, ok, mime, data)
		}
	}
	// What the server cannot tell is not made up: a channel has no end.
	f, url := newFake(t)
	delete(f.things["tv"][2], "RunTimeTicks")
	if r := read(t, on(url, viewPlaying)).Rows[1]; r.Progress != nil || len(r.Values) != 1 {
		t.Errorf("something with no end: %+v", r)
	}
}

func TestIdleIsNotDown(t *testing.T) {
	f, url := newFake(t)
	f.sessions = f.sessions[3:]
	v := read(t, on(url, viewPlaying))
	figures(t, v, map[string]string{"playing": "0", "converting": "0", "rate": "0"})
	if v.Status.Tone != "ok" || v.Status.Text != k("idle") {
		t.Errorf("status: %+v", v.Status)
	}
	var got []string
	for _, r := range v.Rows {
		got = append(got, strings.TrimRight(told(r), " "))
	}
	// Once each, without the one the server no longer has.
	if s := strings.Join(got, ";"); s != "off Tidewater · S3 E4 [sofia];off Inside the Reef [leo];off Harbour of Glass [sofia];off Track 2 []" {
		t.Errorf("the last watched: %s", s)
	}
	v = read(t, conf(url, map[string]string{"view": viewPlaying}, map[string]bool{"last": false}))
	if v.Rows == nil || len(v.Rows) != 0 {
		t.Errorf("rows: %v", v.Rows)
	}
}

// Whatever is chosen not to be said is not in what leaves the server.
func TestWhatIsHiddenNeverLeaves(t *testing.T) {
	for _, idle := range []bool{false, true} {
		f, url := newFake(t)
		if idle {
			f.sessions = nil
		}
		for _, view := range []string{viewSummary, viewPlaying} {
			v := read(t, conf(url, map[string]string{"view": view}, map[string]bool{"titles": false, "users": false, "devices": false}))
			b, _ := json.Marshal(v)
			for _, word := range []string{"sofia", "leo", "guest", "Phone", "Kitchen", "Living", "Reef", "Tidewater", "Track", "Harbour", services.PicturePath} {
				if strings.Contains(string(b), word) {
					t.Errorf("%s, idle %v: %q is in %s", view, idle, word, b)
				}
			}
			if view == viewPlaying && (len(v.Rows) == 0 || v.Rows[0].Label == "") {
				t.Errorf("idle %v: nothing said of what it is: %+v", idle, v.Rows)
			}
		}
	}
}

func TestAHiddenLibraryIsNowhere(t *testing.T) {
	for _, idle := range []bool{false, true} {
		f, url := newFake(t)
		if idle {
			f.sessions = nil
		}
		hidden := picked(services.Picked{Hidden: []string{"doc"}})
		for _, view := range []string{viewSummary, viewPlaying, viewRecent, viewLibrary, viewServer} {
			v := read(t, conf(url, map[string]string{"view": view, "libraries": hidden}, nil))
			b, _ := json.Marshal(v)
			for _, word := range []string{"Reef", "Documentaries"} {
				if strings.Contains(string(b), word) {
					t.Errorf("%s, idle %v: %q is in %s", view, idle, word, b)
				}
			}
		}
		v := read(t, conf(url, map[string]string{"libraries": hidden}, nil))
		playing := "1"
		if idle {
			playing = "0"
		}
		figures(t, v, map[string]string{"playing": playing, "converting": "0", "movies": "4"})
		// Neither what was in it is counted, nor what is gone and might have been.
		if got := listed(v, "by_user"); got != "sofia=3" {
			t.Errorf("who watches: %s", got)
		}
	}
	// The nearest library decides, and a path is one however it is written.
	r := &reading{all: []library{{ID: "a", Locations: []string{`D:\Media`}}, {ID: "b", Locations: []string{`D:\Media\Kids\`}}}}
	r.libs = r.all[:1]
	for path, want := range map[string]bool{`d:\media\x.mkv`: true, `D:\Media\kids\x.mkv`: false, `D:\Media\Kids2\x.mkv`: true, `/elsewhere`: true} {
		if r.shown(path) != want {
			t.Errorf("%s shown = %v", path, !want)
		}
	}
}

func TestRecentlyAdded(t *testing.T) {
	_, url := newFake(t)
	v := read(t, on(url, viewRecent))
	var got []string
	for _, p := range v.Posters {
		got = append(got, p.Title)
	}
	want := "Tidewater · S3 E4;Inside the Reef · 2024;Harbour of Glass · 2020;North Pier;The Ninth Orchard · 2021;Low Tide · 2022;Field Notes · Mara Lindqvist;Paper Lanterns · 2023"
	if s := strings.Join(got, ";"); s != want {
		t.Errorf("posters: %s\nwant %s", s, want)
	}
	figures(t, v, map[string]string{"week": "5", "newest": plain(float64(noon.Add(-3 * hour).UnixMilli()))})
	if p := v.Posters[0]; p.Caption != "Tidewater" || p.At != noon.Add(-3*hour).UnixMilli() || p.Link != url+"/web/#/details?id=s0&serverId=srv" || p.Image == "" {
		t.Errorf("poster: %+v", p)
	}
	v = read(t, conf(url, map[string]string{"view": viewRecent, "libraries": picked(services.Picked{Hidden: []string{"mov", "doc", "tv"}})}, map[string]bool{"caption": false, "links": false}))
	if len(v.Posters) != 1 || v.Posters[0].Caption != "" || v.Posters[0].At != 0 || v.Posters[0].Link != "" {
		t.Errorf("one library, plain: %+v", v.Posters)
	}
	// More this week than were asked for: how many is not known, and it is not guessed.
	f, url := newFake(t)
	for n := range newest + 5 {
		f.things["mov"] = append(f.things["mov"], m{"Id": fmt.Sprintf("x%d", n), "Type": "Movie", "Name": "X", "DateCreated": at(hour)})
	}
	v = read(t, on(url, viewRecent))
	figures(t, v, map[string]string{"week": "—"})
	if len(v.Posters) != maxPosters {
		t.Errorf("%d posters", len(v.Posters))
	}
	f, url = newFake(t)
	f.things = nil
	if v := read(t, on(url, viewRecent)); v.Posters == nil || len(v.Posters) != 0 || v.Status.Text != k("nothing_new") {
		t.Errorf("an empty server: %+v", v)
	}
}

func TestLibraries(t *testing.T) {
	f, url := newFake(t)
	v := read(t, on(url, viewLibrary))
	figures(t, v, map[string]string{"movies": "5", "series": "2", "episodes": "4", "songs": "3"})
	if got := listed(v, "space"); got != "Movies=71 Shows=54" {
		t.Errorf("space: %s", got)
	}
	if v.Status.Text != k("last_scan") || v.Status.At != noon.Add(-3*hour).UnixMilli() {
		t.Errorf("status: %+v", v.Status)
	}
	f.tasks[1]["State"] = "Running"
	if v := read(t, on(url, viewLibrary)); v.Status.Tone != "busy" || v.Status.At != 0 {
		t.Errorf("while it scans: %+v", v.Status)
	}
	v = read(t, conf(url, map[string]string{"view": viewLibrary, "libraries": picked(services.Picked{Order: []string{"mus", "tv"}, Names: map[string]string{"mus": "Records"}})}, nil))
	if got := listed(v, "by_library"); got != "Records=1 Shows=2 Movies=4 Documentaries=1" {
		t.Errorf("as their owner put them: %s", got)
	}
	f, url = newFake(t)
	f.room = nil
	if got := listed(read(t, on(url, viewLibrary)), "space"); got != "none" {
		t.Errorf("a server that does not say its space: %s", got)
	}
}

func TestServer(t *testing.T) {
	f, url := newFake(t)
	v := read(t, on(url, viewServer))
	figures(t, v, map[string]string{"tasks_failed": "1", "disk": "71", "today": "2"})
	var got []string
	for _, r := range v.Rows {
		got = append(got, r.Tone+" "+r.Name)
	}
	if s := strings.Join(got, ";"); s != "bad Download subtitles;ok Extract images;off Update plugins;ok Scan Media Library;ok Clean Cache" {
		t.Errorf("tasks: %s", s)
	}
	if *v.Rows[1].Progress != 64.2 || *v.Rows[3].Values[0].Value != 240 || v.Rows[0].Note == nil {
		t.Errorf("rows: %+v", v.Rows)
	}
	if v.Status.Tone != "warn" || v.Status.Text != "" {
		t.Errorf("status: %+v", v.Status)
	}
	f.restart = true
	f.tasks = f.tasks[:2]
	if v := read(t, on(url, viewServer)); v.Status.Tone != "warn" || v.Status.Text != k("restart") {
		t.Errorf("waiting for a restart: %+v", v.Status)
	}
}

func TestWhatGoesWrongIsSaidForWhatItIs(t *testing.T) {
	for _, c := range []struct {
		status int
		body   string
		want   error
	}{
		{503, "<title>Jellyfin Startup</title>", services.ErrStarting},
		{503, "<h1>Service unavailable</h1>", services.ErrUnreachable},
		{502, "", services.ErrUnreachable},
		{401, "", services.ErrAuthRejected},
		{404, "", errMissing},
		{400, "", services.ErrUnsupported},
		{200, "<html>not it</html>", services.ErrUnsupported},
	} {
		f, url := newFake(t)
		f.status, f.body = c.status, c.body
		if _, err := (adapter{}).Read(context.Background(), on(url, "")); !errors.Is(err, c.want) {
			t.Errorf("%d %q: %v, want %v", c.status, c.body, err, c.want)
		}
	}
	_, url := newFake(t)
	for key, want := range map[string]error{"": services.ErrAuthRequired, "bad": services.ErrAuthRejected, `good" x="`: services.ErrAuthRejected, "good\r\nX: y": services.ErrAuthRejected} {
		c := on(url, "")
		c.Secrets["key"] = key
		if _, err := (adapter{}).Read(context.Background(), c); !errors.Is(err, want) {
			t.Errorf("key %q: %v, want %v", key, err, want)
		}
	}
	// Somebody's own token sees only their sessions: that is said, and no figure is.
	f, url := newFake(t)
	f.person = true
	if v := read(t, on(url, "")); v.Status.Text != k("not_admin") || v.Status.Tone != "warn" || v.KPIs != nil {
		t.Errorf("a person's token: %+v", v)
	}
	// Going away is noticed at once, whatever is still kept of it.
	f, url = newFake(t)
	read(t, on(url, viewRecent))
	f.status = 502
	if _, err := (adapter{}).Read(context.Background(), on(url, viewRecent)); !errors.Is(err, services.ErrUnreachable) {
		t.Errorf("a server that went away: %v", err)
	}
}

func TestCountsAreNotAskedForEachTime(t *testing.T) {
	f, url := newFake(t)
	read(t, on(url, ""))
	first := len(f.asked)
	read(t, on(url, ""))
	if again := f.asked[first:]; len(again) != 2 || !slices.Contains(again, "GET /System/Info") || !slices.Contains(again, "GET /Sessions") {
		t.Errorf("the second reading asked %v", again)
	}
}

func TestScanAndChoices(t *testing.T) {
	f, url := newFake(t)
	if err := (adapter{}).Act(context.Background(), on(url, ""), "scan", ""); err != nil || f.asked[len(f.asked)-1] != "POST /Library/Refresh" {
		t.Errorf("scan: %v %v", err, f.asked)
	}
	if v := read(t, conf(url, nil, map[string]bool{"act_scan": true})); !slices.Equal(v.Actions, []string{"scan"}) {
		t.Errorf("actions: %v", v.Actions)
	}
	got, err := adapter{}.Choices(context.Background(), conf(url, map[string]string{"libraries": picked(services.Picked{Hidden: []string{"doc"}})}, nil))
	if err != nil {
		t.Fatal(err)
	}
	if s := fmt.Sprint(got["libraries"]); s != "[{mov Movies false 4 <nil>} {doc Documentaries false 1 <nil>} {tv Shows false 2 <nil>} {mus Music false 1 <nil>}]" {
		t.Errorf("choices: %s", s)
	}
}

func TestEveryTextIsTranslated(t *testing.T) {
	f, url := newFake(t)
	var views []services.View
	see := func() {
		for _, view := range []string{viewSummary, viewPlaying, viewRecent, viewLibrary, viewServer} {
			views = append(views, read(t, conf(url, map[string]string{"view": view}, map[string]bool{"act_scan": true})))
		}
	}
	see()
	f.sessions, f.restart, f.tasks[1]["State"] = nil, true, "Running"
	see()
	keys := servicetest.Keys(adapter{}.Schema(), views...)
	for _, name := range kinds {
		keys = append(keys, k(name))
	}
	for _, name := range []string{"kind_video", "why_subtitles", "why_rate", "why_audio", "why_video", "why_container", "how", "not_admin", "no_libraries", "nothing_new"} {
		keys = append(keys, k(name))
	}
	servicetest.CheckLocales(t, filepath.Join("..", "..", "..", "..", "web", "public", "locales"), keys)
}
