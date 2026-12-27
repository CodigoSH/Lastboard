package jellyfin

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widgets read, where nothing answers.
const demoURL = "http://192.168.1.7:8096"

// demoFile is what the demo shows of a Jellyfin: the widget's settings, and a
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

// drawn is an invented cover for an invented title: the demo has no server to ask for one.
func drawn(title string) string {
	name, _, _ := strings.Cut(title, " · ")
	colours := [][2]string{{"#e07a5f", "#3d405b"}, {"#7b2cbf", "#10002b"}, {"#2a9d8f", "#14332f"}, {"#606c38", "#283618"}, {"#457b9d", "#1b2b3a"}, {"#dda15e", "#6b3e12"}, {"#0077b6", "#03045e"}, {"#c1121f", "#2b0306"}, {"#52b788", "#081c15"}}
	shapes := []string{
		`<circle cx="100" cy="105" r="52" fill="#fff" fill-opacity=".8"/><path d="M0 190L60 130L110 180L160 120L200 165V300H0Z" fill-opacity=".45"/>`,
		`<g fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="5"><circle cx="100" cy="110" r="22"/><circle cx="100" cy="110" r="46"/><circle cx="100" cy="110" r="70"/></g>`,
		`<path d="M0 150Q50 120 100 150T200 150V300H0Z" fill="#fff" fill-opacity=".25"/><path d="M0 180Q50 150 100 180T200 180V300H0Z" fill-opacity=".35"/><circle cx="150" cy="60" r="20" fill="#fff" fill-opacity=".85"/>`,
		`<path d="M40 60h18v120H40zM72 40h18v140H72zM104 80h18v100h-18zM136 55h18v125h-18z" fill="#fff" fill-opacity=".75"/>`,
	}
	sum := uint32(0)
	for _, c := range name {
		sum = sum*31 + uint32(c)
	}
	var lines []string
	for _, w := range strings.Fields(strings.ToUpper(name)) {
		if n := len(lines); n > 0 && len(lines[n-1])+len(w) < 11 {
			lines[n-1] += " " + w
		} else {
			lines = append(lines, w)
		}
	}
	text := ""
	for n, l := range lines {
		text += fmt.Sprintf(`<text x="100" y="%d">%s</text>`, 270-(len(lines)-1-n)*25, l)
	}
	c := colours[sum%uint32(len(colours))]
	return "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString(fmt.Appendf(nil,
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><linearGradient id="g" x2=".4" y2="1"><stop stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient><path fill="url(#g)" d="M0 0h200v300H0z"/>%s<g text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="22" fill="#fff">%s</g></svg>`,
		c[0], c[1], shapes[sum/7%uint32(len(shapes))], text))
}

// demoServer is a home's Jellyfin on a busy evening.
func demoServer(t *testing.T) (*fake, string) {
	f, url := newFake(t)
	film := func(id, name string, year int, before time.Duration) {
		f.things["mov"] = append(f.things["mov"], m{"Id": id, "Type": "Movie", "Name": name, "Path": "/srv/movies/" + id, "ProductionYear": year, "DateCreated": at(before),
			"RunTimeTicks": 6480 * tick, "ImageTags": m{"Primary": id}, "MediaStreams": []m{{"Type": "Video", "BitRate": 14e6}}})
	}
	for n, name := range []string{"Slow Thunder", "Paper Satellites", "The Glass Garden", "Midnight Allotment", "Northern Static", "The Last Ferry", "Seventeen Lanterns", "A Map of Rain", "Copper Sky",
		"The Quiet Harbour", "Signal Hill", "The Lighthouse Cat", "Second Draft", "The Mountain", "First Snow", "Red Thread", "The Green Hours"} {
		film(fmt.Sprintf("f%d", n), name, 2026-n%9, time.Duration(20+n*29)*hour)
	}
	f.play("mov", "f3", "sofia", "Tablet", 5100, false, "DirectPlay", nil)
	f.more = map[string]float64{"mov/Movie": 391, "doc/Movie": 93, "tv/Series": 66, "tv/Episode": 2840, "mus/MusicAlbum": 230, "mus/Audio": 3105}
	f.plays = nil
	for n, plays := range []int{9, 12, 6, 8, 5, 14, 16, 7, 6, 9, 4, 8, 13, 15} {
		for p := range plays {
			f.plays = append(f.plays, m{"Type": "VideoPlayback", "ItemId": "f0", "UserId": []string{"u1", "u2", "u1", "u3", "u2", "u1"}[(n+p)%6], "Date": at(time.Duration(n)*dayLong + time.Duration(p)*time.Minute)})
		}
	}
	return f, url
}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	_, url := demoServer(t)
	s := adapter{}.Schema()
	see := func(show map[string]bool, view string) services.View {
		v := read(t, conf(url, map[string]string{"view": view}, show))
		// The demo's own address, and a cover drawn for each title.
		b, _ := json.Marshal(v)
		v = services.View{}
		if err := json.Unmarshal([]byte(strings.ReplaceAll(string(b), url, demoURL)), &v); err != nil {
			t.Fatal(err)
		}
		for i := range v.Posters {
			v.Posters[i].Image = drawn(v.Posters[i].Title)
		}
		for i := range v.Rows {
			if v.Rows[i].Face != "" {
				v.Rows[i].Face = drawn(v.Rows[i].Name)
			}
		}
		return v
	}
	views := []string{viewSummary, viewPlaying, viewRecent, viewLibrary, viewServer}
	all := map[string]bool{}
	for _, o := range s.Options {
		all[o.Key] = true
	}
	file := demoFile{Anchor: noon.UnixMilli(), Schema: s, States: map[string]services.View{}}
	cases := []demoCase{}
	for _, view := range views {
		values := map[string]string{"view": view}
		file.States[view] = see(all, view)
		cases = append(cases, demoCase{State: "on", Values: values, View: see(nil, view)})
		for _, o := range s.Options {
			// The foot is the same in all of them: its options are tried once.
			if slices.Contains(o.Views, view) || (len(o.Views) == 0 && view == viewSummary) {
				show := map[string]bool{o.Key: !o.Default}
				cases = append(cases, demoCase{State: "on", Show: show, Values: values, View: see(show, view)})
			}
		}
	}
	// Without its titles a row says what kind of thing it is, which is not in the full reading.
	untitled := map[string]bool{}
	for key := range all {
		untitled[key] = key != "titles"
	}
	file.States[viewPlaying+"/untitled"] = see(untitled, viewPlaying)
	for _, show := range []map[string]bool{{"users": false, "devices": false}, {"titles": false, "users": false}} {
		cases = append(cases, demoCase{State: "on", Show: show, Values: map[string]string{"view": viewPlaying}, View: see(show, viewPlaying)})
	}
	cases = append(cases, demoCase{State: "on", Show: map[string]bool{"status": false}, Values: map[string]string{"view": viewLibrary}, View: see(map[string]bool{"status": false}, viewLibrary)})
	servicetest.Demo(t, "jellyfin.json", file)
	servicetest.Demo(t, "jellyfin.cases.json", cases)
}
