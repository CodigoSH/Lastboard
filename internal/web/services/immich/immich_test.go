package immich

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
var noon = time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)

type m = map[string]any

// adminOnly is what Immich answers to an administrator alone, whatever the key may do.
var adminOnly = []string{"server.statistics", "queue.read", "queue.update", "library.read", "library.update"}

// fake is an invented Immich that answers as 3.4 and 4.0 do: 401 to a key it does
// not know, 403 to one without the permission, 400 to a search it does not
// understand or about an album that is not there, and the archived photos to a
// search that does not leave them out.
type fake struct {
	mu        sync.Mutex
	major     int
	minor     int
	may       []string
	admin     bool
	photos    []m
	inAlbum   map[string][]string
	albums    []m
	memories  []m
	queues    []m
	libraries []m
	days      map[string]int
	people    []m
	status    int
	asked     []string
}

func photo(id string, taken time.Time, more m) m {
	p := m{"id": id, "originalFileName": id + ".jpg", "thumbhash": "h" + id, "fileCreatedAt": taken.Format(time.RFC3339Nano), "localDateTime": taken.Add(9 * time.Hour).Format("2006-01-02T15:04:05.000Z"),
		"visibility": "timeline", "isFavorite": false, "isTrashed": false}
	for k, v := range more {
		p[k] = v
	}
	return p
}

func work(name string, active, waiting, failed float64) m {
	return m{"name": name, "isPaused": false, "statistics": m{"active": active, "waiting": waiting, "failed": failed, "delayed": 0, "paused": 0, "completed": 9}}
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	was := clock
	clock = func() time.Time { return noon }
	t.Cleanup(func() { clock = was })
	day := func(n int) time.Time { return noon.AddDate(0, 0, -n) }
	f := &fake{major: 4, may: []string{"all"}, admin: true, inAlbum: map[string][]string{"sea": {"p1", "p2"}, "snow": {"p2", "p3"}}, days: map[string]int{"2026-12-28": 23, "2026-12-27": 6, "2026-11-28": 99}}
	f.photos = []m{photo("p1", day(0).Add(-time.Hour), nil), photo("p2", day(1), m{"isFavorite": true}), photo("p3", day(400), nil), photo("p4", day(500), m{"thumbhash": nil}),
		photo("hidden", day(0), m{"visibility": "archive", "isFavorite": true})}
	album := func(id, name string, n int, end any, cover any) m {
		return m{"id": id, "albumName": name, "assetCount": n, "endDate": end, "albumThumbnailAssetId": cover}
	}
	f.albums = []m{{"id": "none", "albumName": "Empty", "assetCount": 0, "albumThumbnailAssetId": nil}, album("snow", "Snow", 203, day(300).Format(time.RFC3339), "p3"), album("sea", "Coast", 2, day(1).Format(time.RFC3339), "p1")}
	memory := func(year int, kind string, list ...m) m {
		return m{"type": kind, "data": m{"year": year}, "assets": list}
	}
	f.memories = []m{memory(2023, "on_this_day", photo("m1", day(1096), nil), photo("m2", day(1096), nil)),
		memory(2025, "on_this_day", photo("m3", day(365), nil), photo("m4", day(365), nil), photo("m5", day(365), nil), photo("m6", day(365), m{"visibility": "archive"}), photo("m7", day(365), m{"isTrashed": true})),
		memory(1990, "birthday", photo("m8", day(365), nil))}
	f.queues = []m{work("thumbnailGeneration", 1, 0, 2), work("metadataExtraction", 0, 0, 0), work("videoConversion", 1, 63, 0), work("faceDetection", 0, 0, 0), work("facialRecognition", 0, 0, 0),
		work("smartSearch", 2, 346, 0), work("duplicateDetection", 0, 0, 0), work("ocr", 0, 0, 0), work("backupDatabase", 0, 0, 0), work("library", 0, 0, 0), work("sidecar", 0, 3, 0)}
	f.libraries = []m{{"id": "l1", "name": "Old camera", "refreshedAt": noon.Add(-3 * time.Hour).Format(time.RFC3339), "assetCount": 0}, {"id": "l2", "name": "Scans", "refreshedAt": nil}}
	f.people = []m{{"userName": "Leo", "usage": 131e9}, {"userName": "Ana", "usage": 214e9}, {"userName": "New", "usage": 0}}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	path := strings.TrimPrefix(r.URL.Path, "/api")
	f.asked = append(f.asked, r.Method+" "+path)
	send := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	refuse := func(status int, message string) {
		w.WriteHeader(status)
		send(m{"message": message})
	}
	if f.status != 0 {
		refuse(f.status, "no")
		return
	}
	if path == "/server/version" {
		send(m{"major": f.major, "minor": f.minor, "patch": 1})
		return
	}
	if r.Header.Get("X-Api-Key") != "good" {
		refuse(401, "Invalid API key")
		return
	}
	needs := map[string]string{"/users/me": "user.read", "/users/me/calendar-heatmap": "user.read", "/assets/statistics": "asset.statistics", "/search/statistics": "asset.statistics",
		"/search/metadata": "asset.read", "/search/random": "asset.read", "/memories": "memory.read", "/albums": "album.read", "/server/storage": "server.storage",
		"/server/statistics": "server.statistics", "/queues": "queue.read", "/libraries": "library.read"}[path]
	switch {
	case strings.HasSuffix(path, "/thumbnail"):
		needs = "asset.view"
	case r.Method == http.MethodPut:
		needs = "queue.update"
	case strings.HasSuffix(path, "/scan"):
		needs = "library.update"
	}
	if needs != "" && !slices.Contains(f.may, "all") && !slices.Contains(f.may, needs) {
		refuse(403, "Missing required permission: "+needs)
		return
	}
	if !f.admin && slices.Contains(adminOnly, needs) {
		refuse(403, "Forbidden")
		return
	}
	switch {
	case strings.HasSuffix(path, "/thumbnail"):
		_, _ = w.Write([]byte("\xff\xd8\xff\xe0 " + r.URL.RequestURI()))
		return
	case strings.HasSuffix(path, "/scan"):
		w.WriteHeader(http.StatusNoContent)
		return
	case r.Method == http.MethodPut:
		var in struct{ IsPaused bool }
		_ = json.NewDecoder(r.Body).Decode(&in)
		for _, q := range f.queues {
			if "/queues/"+q["name"].(string) == path {
				q["isPaused"] = in.IsPaused
			}
		}
		send(m{})
		return
	}
	switch path {
	case "/api-keys/me":
		send(m{"permissions": f.may})
	case "/users/me":
		send(m{"isAdmin": f.admin})
	case "/users/me/calendar-heatmap":
		series := []m{}
		for d, n := range f.days {
			if q := r.URL.Query(); q.Get("type") == "Upload" && d >= q.Get("from") && d <= q.Get("to") {
				series = append(series, m{"date": d, "count": n})
			}
		}
		send(m{"series": series})
	case "/assets/statistics":
		send(m{"images": 18432, "videos": 1206, "total": 19638})
	case "/server/statistics":
		send(m{"photos": 40000, "videos": 3000, "usageByUser": f.people})
	case "/server/storage":
		send(m{"diskSizeRaw": 4e12, "diskAvailableRaw": 1.28e12, "diskUsagePercentage": 68.4})
	case "/albums":
		send(f.albums)
	case "/queues":
		send(f.queues)
	case "/libraries":
		send(f.libraries)
	case "/memories":
		if r.URL.Query().Get("for") != noon.Format(time.DateOnly) {
			send([]m{})
			return
		}
		send(f.memories)
	case "/search/metadata", "/search/random", "/search/statistics":
		f.search(w, r, path)
	default:
		refuse(404, "Cannot find "+path)
	}
}

func (f *fake) search(w http.ResponseWriter, r *http.Request, path string) {
	var in struct {
		Size    int
		OrderBy *struct{ Field, Direction string }
		Filter  struct {
			Visibility struct{ Eq string }
			IsFavorite struct{ Eq bool }
			AlbumIDs   struct{ Any []string } `json:"albumIds"`
		}
	}
	_ = json.NewDecoder(r.Body).Decode(&in)
	out := []m{}
	for _, a := range in.Filter.AlbumIDs.Any {
		if f.inAlbum[a] == nil {
			w.WriteHeader(400)
			return
		}
	}
	for _, p := range f.photos {
		in1 := len(in.Filter.AlbumIDs.Any) == 0
		for _, a := range in.Filter.AlbumIDs.Any {
			in1 = in1 || slices.Contains(f.inAlbum[a], p["id"].(string))
		}
		if in1 && (in.Filter.Visibility.Eq == "" || p["visibility"] == in.Filter.Visibility.Eq) && (!in.Filter.IsFavorite.Eq || p["isFavorite"] == true) && len(out) < max(in.Size, 1) {
			out = append(out, p)
		}
	}
	switch path {
	case "/search/metadata":
		if in.OrderBy == nil || in.OrderBy.Field != "fileCreatedAt" || in.OrderBy.Direction != "desc" {
			w.WriteHeader(400)
			return
		}
		_ = json.NewEncoder(w).Encode(m{"assets": m{"items": out}})
	case "/search/random":
		slices.Reverse(out)
		_ = json.NewEncoder(w).Encode(out)
	default:
		_ = json.NewEncoder(w).Encode(m{"total": 312})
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

// figures is what the figures say, in order.
func figures(v services.View) string {
	out := []string{}
	for _, f := range v.KPIs {
		out = append(out, fmt.Sprintf("%s=%v", f.Key, *f.Value))
	}
	return strings.Join(out, " ")
}

func titles(v services.View) string {
	out := []string{}
	for _, p := range v.Posters {
		out = append(out, strings.TrimSuffix(p.Title, ".jpg"))
	}
	return strings.Join(out, " ")
}

func rows(v services.View) string {
	out := []string{}
	for _, r := range v.Rows {
		s := strings.TrimPrefix(r.Label, k("")) + r.Name + ":" + r.Tone
		if x := r.Values[0]; x.Text != "" {
			s += ":" + strings.TrimPrefix(x.Text, k(""))
			if x.Value != nil {
				s += fmt.Sprintf("=%v", *x.Value)
			}
		}
		out = append(out, s)
	}
	return strings.Join(out, " ")
}

func facts(v services.View) string {
	out := []string{}
	for _, f := range v.Status.Facts {
		out = append(out, fmt.Sprintf("%s=%v", f.Label[strings.LastIndex(f.Label, ".")+1:], f.Value))
	}
	return strings.Join(out, " ")
}

func is(t *testing.T, what string, got, want any) {
	t.Helper()
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("%s:\n got %v\nwant %v", what, got, want)
	}
}

func TestSummary(t *testing.T) {
	f, url := newFake(t)
	v := read(t, conf(url, nil, nil))
	is(t, "figures", figures(v), "photos=18432 videos=1206 new=23 disk=68.4 albums=3 free=1.28e+12")
	c := v.Charts[0]
	if len(c.Times) != chartDays || *c.Series[0].Points[chartDays-1] != 23 || *c.Series[0].Points[chartDays-2] != 6 || *c.Series[0].Points[0] != 0 {
		t.Errorf("the chart: %+v", c)
	}
	if last := time.UnixMilli(c.Times[chartDays-1]).UTC(); !last.Equal(time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("the last bar is on %v", last)
	}
	is(t, "people", v.Lists[0].Items, "[{Ana 2.14e+11} {Leo 1.31e+11}]")
	is(t, "people are in bytes", v.Lists[0].Kind, services.KindBytes)
	is(t, "albums", v.Lists[1].Items, "[{Snow 203} {Coast 2}]")
	is(t, "foot", v.Status.Tone+" "+facts(v), "ok waiting=412")
	is(t, "buttons", v.Actions, "[pause scan]")
	is(t, "version and link", v.Note+" "+v.Link, "v4.0.1 "+url)

	v = read(t, conf(url, map[string]string{"whose": "all"}, map[string]bool{"people": false}))
	is(t, "the whole server", figures(v)[:28], "photos=40000 videos=3000 new")
	is(t, "without people", len(v.Lists), 1)

	picked, _ := json.Marshal(services.Picked{Order: []string{"sea"}, Names: map[string]string{"sea": "Beach"}})
	v = read(t, conf(url, map[string]string{"albums": string(picked)}, nil))
	is(t, "only the chosen albums are named", v.Lists[1].Items, "[{Beach 2}]")

	// What nobody looks at is not asked for.
	f.asked = nil
	off := map[string]bool{}
	for _, o := range (adapter{}).Schema().Options {
		off[o.Key] = o.Key == "videos"
	}
	read(t, conf(url, nil, off))
	slices.Sort(f.asked)
	is(t, "asked", f.asked, "[GET /api-keys/me GET /assets/statistics GET /server/version GET /users/me]")
}

func TestWhatTheKeyLacksIsSaid(t *testing.T) {
	f, url := newFake(t)
	f.may = []string{"asset.statistics", "user.read"}
	v := read(t, conf(url, nil, nil))
	is(t, "what there is", figures(v), "photos=18432 videos=1206 new=23")
	is(t, "foot", v.Status.Tone+" "+v.Status.Text+" "+v.Status.Name, "warn "+k("lacks")+" server.statistics, server.storage, album.read, queue.read")
	is(t, "buttons", len(v.Actions), 0)

	// What is turned off is not missed.
	v = read(t, conf(url, nil, map[string]bool{"disk": false, "free": false, "people": false, "albums": false, "biggest": false, "status": false}))
	if v.Status.Name != "" || v.Status.Text != "" {
		t.Errorf("the foot is off and says %+v", v.Status)
	}
	blocked := func(may []string, view, which, lacks string) {
		t.Helper()
		f.may = may
		v := read(t, conf(url, map[string]string{"view": view, "which": which}, nil))
		if v.Notice == nil || v.Notice.Title != k("no_permission") || v.Notice.Name != lacks || len(v.Posters)+len(v.Rows)+len(v.KPIs) > 0 {
			t.Errorf("%s %s with %v: %+v", view, which, may, v)
		}
	}
	blocked(nil, viewSummary, "", "user.read, asset.statistics, server.storage, album.read")
	blocked([]string{"asset.read"}, viewPhotos, recent, "asset.view")
	blocked([]string{"asset.view"}, viewPhotos, random, "asset.read")
	blocked([]string{"asset.view", "asset.read"}, viewPhotos, today, "memory.read")
	blocked([]string{"asset.view"}, viewAlbums, "", "album.read")
	blocked([]string{"album.read"}, viewAlbums, "", "asset.view")
	blocked([]string{"user.read"}, viewServer, "", "queue.read")

	f.may = []string{"asset.read", "asset.view"}
	if v := read(t, conf(url, map[string]string{"view": viewPhotos, "albums": `{"order":["sea"]}`}, nil)); v.Notice == nil || v.Notice.Name != "album.read" {
		t.Errorf("chosen albums without the permission to see them: %+v", v)
	}
	if v := read(t, conf(url, map[string]string{"view": viewPhotos}, nil)); len(v.Posters) != 4 || len(v.KPIs) != 0 {
		t.Errorf("the photos alone: %+v", v)
	}

	// A button is there only for the key that may press it.
	f.may = []string{"user.read", "queue.read", "library.read", "server.storage"}
	is(t, "a key that reads", len(read(t, conf(url, map[string]string{"view": viewServer}, nil)).Actions), 0)
	f.may = append(f.may, "queue.update")
	is(t, "one that pauses", read(t, conf(url, map[string]string{"view": viewServer}, nil)).Actions, "[pause]")
}

func TestAnOrdinaryPersonsKey(t *testing.T) {
	f, url := newFake(t)
	f.admin = false
	v := read(t, conf(url, nil, nil))
	is(t, "figures", figures(v), "photos=18432 videos=1206 new=23 disk=68.4 albums=3 free=1.28e+12")
	is(t, "lists", len(v.Lists), 1)
	is(t, "foot", v.Status.Tone+" "+v.Status.Text, "ok "+labelFine)
	is(t, "buttons", len(v.Actions), 0)
	for _, values := range []map[string]string{{"view": viewServer}, {"whose": "all"}} {
		if v := read(t, conf(url, values, nil)); v.Notice == nil || v.Notice.Title != k("not_admin") {
			t.Errorf("%v: %+v", values, v)
		}
	}
	for _, a := range f.asked {
		if strings.Contains(a, "queues") || strings.Contains(a, "server/statistics") || strings.Contains(a, "libraries") {
			t.Errorf("asked %s of a key that is not an administrator's", a)
		}
	}
}

func TestPhotos(t *testing.T) {
	_, url := newFake(t)
	see := func(which string, show map[string]bool, picked string) services.View {
		t.Helper()
		return read(t, conf(url, map[string]string{"view": viewPhotos, "which": which, "albums": picked}, show))
	}
	v := see("", nil, "")
	is(t, "the latest, without the archived one", titles(v), "p1 p2 p3 p4")
	is(t, "square", v.Square, true)
	is(t, "a small tile", figures(v), "photos=18432 videos=1206")
	is(t, "foot", v.Status.Text+fmt.Sprint(v.Status.At), k("newest")+fmt.Sprint(noon.Add(-time.Hour).UnixMilli()))
	if p := v.Posters[0]; p.Link != url+"/photos/p1" || p.Says.Kind != services.KindDate || time.UnixMilli(int64(*p.Says.Value)).UTC().Format(time.DateTime) != "2026-12-28 12:00:00" {
		t.Errorf("a photo: %+v %v", p, p.Says)
	}
	if v.Posters[3].Image != "" {
		t.Error("a photo without its small picture has the address of one")
	}
	ctx := context.Background()
	image := v.Posters[0].Image
	if b, _, ok := services.FetchPicture(ctx, strings.TrimPrefix(image, services.PicturePath)); !ok || !strings.HasSuffix(string(b), "/api/assets/p1/thumbnail?c=hp1&size=thumbnail") {
		t.Errorf("the picture: %v %q", ok, b)
	}
	if b, _ := json.Marshal(v); strings.Contains(string(b), "good") || strings.Contains(string(b), "thumbnail") {
		t.Errorf("the reading gives the key or where the pictures are: %s", b)
	}

	v = see(favorite, nil, "")
	is(t, "favorites", titles(v)+" "+facts(v), "p2 favorites=312")
	v = see(random, map[string]bool{"caption": false, "links": false}, "")
	is(t, "random", titles(v)+" "+v.Status.Text, "p4 p3 p2 p1 "+k("random"))
	if p := v.Posters[0]; p.Says != nil || p.Link != "" {
		t.Errorf("without date nor link: %+v", p)
	}

	v = see(recent, nil, `{"order":["sea"]}`)
	is(t, "of one album, and the foot says so", titles(v)+" "+v.Status.Text, "p1 p2 "+k("newest_albums"))
	is(t, "of either of two", titles(see(recent, nil, `{"order":["sea","snow"]}`)), "p1 p2 p3")
	is(t, "one of them is gone", titles(see(random, nil, `{"order":["gone","snow"]}`)), "p3 p2")
	v = see(recent, nil, `{"order":["gone"]}`)
	if v.Posters == nil || len(v.Posters) != 0 || v.Status.Text != k("no_photos") {
		t.Errorf("the only one chosen is gone, and it shows %q %+v", titles(v), v.Status)
	}
}

func TestThisDayInOtherYears(t *testing.T) {
	f, url := newFake(t)
	c := conf(url, map[string]string{"view": viewPhotos, "which": today}, nil)
	v := read(t, c)
	is(t, "one of each year in turn", titles(v), "m3 m1 m4 m2 m5")
	is(t, "caption", v.Posters[0].Caption+" "+v.Posters[1].Caption, "2025 2023")
	is(t, "foot", facts(v), "years=2")
	c.Show = map[string]bool{"caption": false}
	if p := read(t, c).Posters[0]; p.Caption != "" || p.Says != nil {
		t.Errorf("without its year: %+v", p)
	}
	f.memories = nil
	v = read(t, c)
	is(t, "none today", titles(v)+" "+v.Status.Text, "p4 p3 p2 p1 "+k("no_memories"))
	f.may = []string{"memory.read", "asset.view"}
	if v = read(t, c); v.Notice != nil || len(v.Posters) != 0 || v.Status.Text != k("no_memories") {
		t.Errorf("none today, and no permission for others: %+v", v)
	}
	many := []m{}
	for n := range 90 {
		many = append(many, photo(fmt.Sprint("x", n), noon, nil))
	}
	f.may, f.memories = []string{"all"}, []m{{"type": "on_this_day", "data": m{"year": 2020}, "assets": many}}
	is(t, "how many at most", len(read(t, c).Posters), maxPictures)
}

func TestAlbums(t *testing.T) {
	f, url := newFake(t)
	c := conf(url, map[string]string{"view": viewAlbums}, nil)
	v := read(t, c)
	is(t, "the latest first, the empty one last", titles(v), "Coast Snow Empty")
	is(t, "figures and foot", figures(v)+" "+facts(v), "albums=3 photos=205 albums=3")
	if p := v.Posters[0]; p.Caption != "Coast" || *p.Says.Value != 2 || p.Link != url+"/albums/sea" || p.Image == "" || v.Posters[2].Image != "" {
		t.Errorf("an album: %+v", p)
	}
	c.Show = map[string]bool{"count": false, "links": false}
	if p := read(t, c).Posters[0]; p.Caption != "" || p.Says != nil || p.Link != "" {
		t.Errorf("the cover alone: %+v", p)
	}
	c.Values["albums"] = `{"order":["snow","gone","sea"],"names":{"snow":"Winter"}}`
	is(t, "as their owner ordered and named them", titles(read(t, c)), "Winter Coast")
	c.Values["albums"] = ""
	f.albums = nil
	if v = read(t, c); v.Posters == nil || v.Status.Text != k("no_albums") {
		t.Errorf("none: %+v", v)
	}

	f, url = newFake(t)
	choices, err := adapter{}.Choices(context.Background(), conf(url, nil, nil))
	if err != nil {
		t.Fatal(err)
	}
	is(t, "choices", choices["albums"], "[{sea Coast false 2 <nil>} {snow Snow false 203 <nil>} {none Empty false 0 <nil>}]")
	// A key that may not list them still connects: there is only nothing to choose from.
	f.may = []string{"asset.statistics"}
	if choices, err = (adapter{}).Choices(context.Background(), conf(url, nil, nil)); err != nil || len(choices["albums"]) != 0 {
		t.Errorf("without the permission: %v, %v", choices, err)
	}

	// More than a tile has room for are counted, and not drawn.
	f, url = newFake(t)
	for n := range 50 {
		f.albums = append(f.albums, m{"id": fmt.Sprint("x", n), "albumName": "x", "assetCount": 1, "endDate": noon})
	}
	v = read(t, conf(url, map[string]string{"view": viewAlbums}, nil))
	is(t, "many albums", fmt.Sprint(len(v.Posters), " ", figures(v)), "40 albums=53 photos=255")
}

func TestServer(t *testing.T) {
	f, url := newFake(t)
	c := conf(url, map[string]string{"view": viewServer}, nil)
	v := read(t, c)
	is(t, "figures", figures(v), "waiting=412 failed=2 disk=68.4 free=1.28e+12")
	is(t, "rows", rows(v), "q_thumbnails:warn:n_failed=2 videos:ok:n_waiting=64 q_search:ok:n_waiting=348 q_other:ok:n_waiting=3 "+
		"q_metadata:off:widget.service.pbs.fine q_faces:off:widget.service.pbs.fine q_people:off:widget.service.pbs.fine q_text:off:widget.service.pbs.fine q_duplicates:off:widget.service.pbs.fine Old camera:ok Scans:off")
	is(t, "what failed does not turn the foot amber", v.Status.Tone, "ok")
	c.Show = map[string]bool{"idle": false, "libraries": false}
	is(t, "only what has something to do", rows(read(t, c)), "q_thumbnails:warn:n_failed=2 videos:ok:n_waiting=64 q_search:ok:n_waiting=348 q_other:ok:n_waiting=3")

	f.queues = append(f.queues, work("migration", 0, 0, 4))
	f.queues[8] = work("backupDatabase", 0, 0, 1)
	is(t, "a copy of the database that failed is said by its name", strings.Contains(rows(read(t, c)), "q_backup:warn:n_failed=1 q_other:warn:n_failed=4"), true)

	// The chores nobody follows are one row, paused as soon as one of them is, and
	// what is delayed or came during a pause is waiting too.
	f, url = newFake(t)
	c.URL = url
	f.queues[10]["isPaused"] = true
	is(t, "a paused chore", strings.Contains(rows(read(t, c)), "q_other:warn:docker.state_paused"), true)
	f.queues = []m{work("thumbnailGeneration", 1, 2, 0), work("backupDatabase", 0, 0, 0)}
	f.queues[0]["statistics"].(m)["delayed"], f.queues[0]["statistics"].(m)["paused"] = 10, 100
	v = read(t, c)
	is(t, "waiting", figures(v)+" "+rows(v)+" "+facts(v), "waiting=112 failed=0 disk=68.4 free=1.28e+12 q_thumbnails:ok:n_waiting=113 waiting=112")
	c.Show = nil
	is(t, "a copy of the database with nothing to say has no row", strings.Contains(rows(read(t, c)), "q_backup"), false)
	f.queues = []m{work("thumbnailGeneration", 1, 0, 0)}
	is(t, "the last ones under way", facts(read(t, c)), "running=1")
	f.queues = []m{work("thumbnailGeneration", 0, 0, 3)}
	is(t, "nothing to do, and not all of it done", facts(read(t, c)), "failed=3")
	f.queues = []m{work("thumbnailGeneration", 0, 0, 0)}
	v = read(t, c)
	is(t, "nothing to do", v.Status.Text+facts(v), labelFineRow)
}

func TestActing(t *testing.T) {
	f, url := newFake(t)
	ctx := context.Background()
	c := conf(url, map[string]string{"view": viewServer}, nil)
	changed := func(action string) string {
		t.Helper()
		f.asked = nil
		if err := (adapter{}).Act(ctx, c, action, ""); err != nil {
			t.Fatal(err)
		}
		out := slices.DeleteFunc(slices.Clone(f.asked), func(s string) bool { return strings.HasPrefix(s, "GET") })
		slices.Sort(out)
		return strings.Join(out, " ")
	}
	is(t, "pause: the work on photos, not the copies nor the libraries", changed("pause"), "PUT /queues/duplicateDetection PUT /queues/faceDetection PUT /queues/facialRecognition PUT /queues/metadataExtraction "+
		"PUT /queues/ocr PUT /queues/smartSearch PUT /queues/thumbnailGeneration PUT /queues/videoConversion")
	f.queues[2]["statistics"].(m)["paused"] = 5
	v := read(t, c)
	is(t, "paused", v.Status.Tone+" "+v.Status.Text+" "+facts(v)+" "+fmt.Sprint(v.Actions), "warn "+k("paused")+"  [resume scan]")
	is(t, "a paused row", strings.Contains(rows(v), "q_metadata:warn:docker.state_paused"), true)
	f.queues[3]["isPaused"] = false
	is(t, "go on: only the paused ones", strings.Count(changed("resume"), "PUT"), 7)
	is(t, "going", read(t, c).Actions, "[pause scan]")
	f.queues[9]["isPaused"] = true
	is(t, "another paused by hand is not ours to resume", read(t, c).Actions, "[pause scan]")
	is(t, "scan", changed("scan"), "POST /libraries/l1/scan POST /libraries/l2/scan")

	f.libraries = nil
	is(t, "nothing to scan", read(t, c).Actions, "[pause]")
	f.may = []string{"queue.read"}
	if err := (adapter{}).Act(ctx, c, "pause", ""); !errors.Is(err, services.ErrReadOnly) {
		t.Errorf("a key that only reads: %v", err)
	}
}

// Whoever a board is shared with sees no photo and no name until its owner says so.
func TestAGuest(t *testing.T) {
	_, url := newFake(t)
	see := func(view string, show map[string]bool) services.View {
		c := conf(url, map[string]string{"view": view}, show)
		c.Guest = true
		return read(t, c)
	}
	for _, view := range []string{viewPhotos, viewAlbums} {
		if v := see(view, nil); v.Notice == nil || v.Notice.Title != k("guest") || len(v.Posters)+len(v.KPIs) > 0 {
			t.Errorf("%s: %+v", view, v)
		}
		if v := see(view, map[string]bool{"guests": true}); v.Notice != nil || len(v.Posters) == 0 {
			t.Errorf("%s, allowed: %+v", view, v)
		}
	}
	for _, view := range []string{viewSummary, viewServer} {
		b, _ := json.Marshal(see(view, nil))
		for _, name := range []string{"Ana", "Leo", "Snow", "Coast", "Old camera", "Scans"} {
			if strings.Contains(string(b), name) {
				t.Errorf("%s says %q to a guest", view, name)
			}
		}
	}
	is(t, "figures stay", len(see(viewSummary, nil).KPIs), 6)
	is(t, "names, when allowed", len(see(viewSummary, map[string]bool{"guests": true}).Lists), 2)
}

func TestWhatGoesWrong(t *testing.T) {
	f, url := newFake(t)
	ask := func(key string) error {
		c := conf(url, nil, nil)
		c.Secrets["key"] = key
		_, err := adapter{}.Read(context.Background(), c)
		return err
	}
	for key, want := range map[string]error{"": services.ErrAuthRequired, "  ": services.ErrAuthRequired, "bad": services.ErrAuthRejected, "go\nod": services.ErrAuthRejected, " good\n": nil} {
		if err := ask(key); !errors.Is(err, want) {
			t.Errorf("key %q: %v, want %v", key, err, want)
		}
	}
	for status, want := range map[int]error{500: services.ErrUnreachable, 502: services.ErrUnreachable, 429: services.ErrUnreachable, 404: services.ErrUnsupported} {
		f.status = status
		if err := ask("good"); !errors.Is(err, want) {
			t.Errorf("%d: %v, want %v", status, err, want)
		}
	}
	f.status = 0
	// Before 3.2 a search does not know the filter that leaves the archived ones out.
	for _, v := range []struct {
		major, minor int
		want         error
	}{{2, 7, services.ErrUnsupported}, {3, 1, services.ErrUnsupported}, {3, 2, nil}, {4, 0, nil}, {5, 0, nil}} {
		f.major, f.minor = v.major, v.minor
		if err := ask("good"); !errors.Is(err, v.want) {
			t.Errorf("version %d.%d: %v, want %v", v.major, v.minor, err, v.want)
		}
	}
}
