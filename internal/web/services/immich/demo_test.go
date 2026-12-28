package immich

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widgets read, where nothing answers.
const demoURL = "http://192.168.1.9:2283"

// demoFile is what the demo shows of an Immich: the widget's settings, and a
// reading of each view with everything shown, which the page trims to what a
// widget chose.
type demoFile struct {
	Anchor int64                    `json:"anchor"`
	Schema services.Schema          `json:"schema"`
	States map[string]services.View `json:"states"`
}

// demoCase is one widget's choices and the reading the adapter made for them:
// the demo's tests check that trimming gives the same.
type demoCase struct {
	State  string            `json:"state"`
	Show   map[string]bool   `json:"show,omitempty"`
	Values map[string]string `json:"values,omitempty"`
	View   services.View     `json:"view"`
}

// drawn is an invented photo, always the same one for a name: the demo has no
// server to ask for one.
func drawn(name string) string {
	skies := [][4]string{{"#1d4e89", "#8ecae6", "#40576b", "#1b3a34"}, {"#f4845f", "#ffd6a5", "#6d597a", "#2f3e46"}, {"#5b4b8a", "#f2a7b5", "#4a4e69", "#22223b"},
		{"#0b132b", "#3a506b", "#1c2541", "#0a1128"}, {"#4895ef", "#caf0f8", "#6a994e", "#386641"}, {"#e76f51", "#f4a261", "#8d5b4c", "#264653"}}
	sum := uint32(7)
	for _, c := range name {
		sum = sum*131 + uint32(c)
	}
	c := skies[sum%uint32(len(skies))]
	ridge := func(seed uint32, base, height float64) string {
		path := "M0 200"
		for x := 0; x <= 200; x += 25 {
			a := float64(seed%97) + float64(x)/31
			path += fmt.Sprintf("L%d %.0f", x, base-height*math.Abs(math.Sin(a)*math.Cos(a*.6)))
		}
		return path + "L200 200Z"
	}
	return "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString(fmt.Appendf(nil,
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><linearGradient id="g" x2="0" y2="1"><stop stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient><path fill="url(#g)" d="M0 0h200v200H0z"/><circle cx="%d" cy="%d" r="15" fill="#fff6d6"/><path fill="%s" d="%s"/><path fill="%s" d="%s"/></svg>`,
		c[0], c[1], 40+sum/7%120, 35+sum/11%40, c[2], ridge(sum/3, 135, 60), c[3], ridge(sum/5, 175, 45)))
}

// demoServer is a home's Immich on a day of many photos.
func demoServer(t *testing.T) (*fake, string) {
	f, url := newFake(t)
	f.photos = nil
	for n := range 14 {
		f.photos = append(f.photos, photo(fmt.Sprintf("IMG_%d", 4210-n), noon.AddDate(0, 0, -n/3).Add(-time.Duration(n*17+18)*time.Minute), m{"isFavorite": n%2 == 0}))
	}
	f.albums, f.memories, f.days = nil, nil, map[string]int{}
	for n, a := range []struct {
		name  string
		count int
	}{{"North coast", 1284}, {"Summer at the lake", 962}, {"Mountains", 741}, {"New house", 538}, {"Lisbon", 417}, {"The garden", 288}, {"Weekend in the snow", 203}, {"Weddings", 176}, {"Bikes", 131}, {"Sunsets", 94}, {"Autumn", 88}, {"Lighthouses", 57}} {
		f.albums = append(f.albums, m{"id": fmt.Sprint("album", n), "albumName": a.name, "assetCount": a.count, "albumThumbnailAssetId": fmt.Sprint("cover", n), "endDate": noon.AddDate(0, 0, -9*n)})
	}
	for i, year := range []int{2025, 2023, 2022, 2019} {
		list := []m{}
		for n := range 3 {
			list = append(list, photo(fmt.Sprintf("IMG_%d", 100*(i+1)+n), noon.AddDate(year-2026, 0, 0), nil))
		}
		f.memories = append(f.memories, m{"type": "on_this_day", "data": m{"year": year}, "assets": list})
	}
	for n, count := range []int{23, 6, 12, 41, 88, 19, 63, 26, 8, 0, 11, 3, 7, 52, 38, 14, 0, 5, 2, 9, 71, 44, 6, 0, 3, 8, 31, 12, 0, 4} {
		f.days[noon.AddDate(0, 0, -n).Format(time.DateOnly)] = count
	}
	f.people = []m{{"userName": "sofia", "usage": 214e9}, {"userName": "leo", "usage": 131e9}, {"userName": "marta", "usage": 77e9}, {"userName": "guest", "usage": 12e9}}
	f.libraries = append(f.libraries[:1], m{"id": "l2", "name": "Scans", "refreshedAt": noon.Add(-3 * time.Hour)}, m{"id": "l3", "name": "Drone", "refreshedAt": noon.Add(-26 * time.Hour)})
	f.queues = f.queues[:10]
	return f, url
}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	f, url := demoServer(t)
	s := adapter{}.Schema()
	see := func(show map[string]bool, values map[string]string) services.View {
		v := read(t, conf(url, values, show))
		// The demo's own address, and a photo drawn for each name.
		b, _ := json.Marshal(v)
		v = services.View{}
		if err := json.Unmarshal([]byte(strings.ReplaceAll(string(b), url, demoURL)), &v); err != nil {
			t.Fatal(err)
		}
		for i := range v.Posters {
			v.Posters[i].Image = drawn(v.Posters[i].Title)
		}
		return v
	}
	all := map[string]bool{}
	for _, o := range s.Options {
		all[o.Key] = true
	}
	file := demoFile{Anchor: noon.UnixMilli(), Schema: s, States: map[string]services.View{}}
	cases := []demoCase{}
	add := func(state string, show map[string]bool, values map[string]string) {
		cases = append(cases, demoCase{State: state, Show: show, Values: values, View: see(show, values)})
	}
	keep := func(name string, values map[string]string) { file.States[name] = see(all, values) }
	for _, view := range []string{viewSummary, viewAlbums, viewServer} {
		keep(view, map[string]string{"view": view})
	}
	keep("summary/all", map[string]string{"whose": "all"})
	add("on", nil, map[string]string{"whose": "all"})
	for _, which := range []string{recent, today, random, favorite} {
		values := map[string]string{"view": viewPhotos, "which": which}
		keep(viewPhotos+"/"+which, values)
		add("on", nil, values)
		add("on", map[string]bool{"caption": false}, values)
	}
	for _, view := range []string{viewSummary, viewPhotos, viewAlbums, viewServer} {
		values := map[string]string{"view": view}
		add("on", nil, values)
		for _, o := range s.Options {
			// The foot is the same in all of them: its options are tried once.
			if slices.Contains(o.Views, view) || (len(o.Views) == 0 && view == viewSummary) {
				add("on", map[string]bool{o.Key: !o.Default}, values)
			}
		}
	}
	// What was turned off in another view is not this one's.
	for _, view := range []string{viewPhotos, viewAlbums} {
		add("on", map[string]bool{"photos": false, "albums": false}, map[string]string{"view": view})
	}
	for _, q := range f.queues {
		q["isPaused"] = queue{Name: q["name"].(string)}.onPhotos()
	}
	for _, view := range []string{viewSummary, viewServer} {
		values := map[string]string{"view": view}
		keep("paused/"+view, values)
		add("paused", nil, values)
		add("paused", map[string]bool{"act_jobs": false}, values)
	}
	servicetest.Demo(t, "immich.json", file)
	servicetest.Demo(t, "immich.cases.json", cases)
}
