package arr

import (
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
func demoURL(a adapter) string { return "http://192.168.1.7:" + a.port }

// demoFile is what the demo shows of one of the two: the widget's settings, and
// a reading of each view with everything shown, which the page trims to what a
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

func dayOf(days, hour int) string {
	return noon.Truncate(24*time.Hour).AddDate(0, 0, days).Add(time.Duration(hour) * time.Hour).Format(time.RFC3339)
}

// evenings is an invented house's Sonarr on a busy evening.
func (f *fake) evenings() {
	harbour, static, orbit, kitsune, isle, kitchen, moss := of(1, "Harbour Lights"), of(2, "Static"), of(3, "The Long Orbit"),
		of(4, "Kitsune Days"), of(5, "The Lighthouse"), of(6, "Kitchen Wars"), of(7, "Moss and Iron")
	id := 0
	part := func(series m, season, number int, title string, days int, have bool) m {
		id++
		return m{"id": id, "seasonNumber": season, "episodeNumber": number, "title": title, "airDateUtc": dayOf(days, 20), "hasFile": have, "monitored": true, "series": series}
	}
	load := func(id int, download, status string, size, left float64, needs string, e m) m {
		return m{"id": id, "downloadId": download, "title": "x", "status": status, "trackedDownloadStatus": "ok", "trackedDownloadState": "downloading",
			"size": size, "sizeleft": left, "timeleft": needs, "series": e["series"], "episode": e}
	}
	f.queue = []m{load(1, "a", "downloading", 2.4e9, 0.9e9, "00:06:12", part(static, 2, 8, "Interference", -1, false))}
	for n := range 10 {
		f.queue = append(f.queue, load(10+n, "b", "downloading", 19.9e9, 12.5e9, "01:22:00", part(orbit, 1, n+1, "x", -300, false)))
	}
	f.queue = append(f.queue, load(30, "c", "queued", 1.9e9, 1.9e9, "02:10:00", part(harbour, 3, 5, "Undertow", -7, false)),
		load(31, "d", "paused", 1.5e9, 0.7e9, "", part(kitchen, 6, 1, "The Arrival", -3, false)),
		load(32, "e", "completed", 1.8e9, 0, "", part(kitsune, 2, 11, "The Cave", -2, false)),
		load(33, "f", "failed", 2.1e9, 0, "", part(isle, 1, 6, "Low Water", -5, false)))
	stuck, failed := f.queue[len(f.queue)-2], f.queue[len(f.queue)-1]
	stuck["trackedDownloadStatus"], stuck["trackedDownloadState"] = "warning", "importPending"
	stuck["statusMessages"] = []m{{"messages": []string{"No files found are eligible for import"}}}
	failed["trackedDownloadStatus"], failed["errorMessage"] = "warning", "Aborted, cannot be completed"
	f.health = nil
	f.calendar = []m{part(static, 2, 9, "The Signal", 0, false), part(harbour, 3, 6, "High Tide", 0, false), part(kitsune, 2, 12, "The River", 1, false),
		part(isle, 1, 8, "The Last Light", 2, false), part(orbit, 2, 1, "Eclipse", 3, true), part(kitchen, 6, 2, "Semifinal", 4, false), part(moss, 1, 1, "Pilot", 6, false),
		part(static, 2, 10, "White Noise", 7, false), part(harbour, 3, 7, "Slack Water", 8, false), part(kitchen, 6, 3, "The Final", 11, false), part(isle, 1, 9, "Fog", 16, false), part(moss, 1, 2, "Rust", 20, false)}
	f.missing = []m{part(kitsune, 2, 11, "The Cave", -2, false), part(isle, 1, 7, "The Beam", -5, false), part(harbour, 3, 5, "Undertow", -7, false),
		part(kitchen, 5, 20, "The Final", -9, false), part(kitchen, 5, 19, "Semifinal", -16, false), part(orbit, 1, 6, "Drift", -40, false)}
	for n := range 8 {
		f.missing = append(f.missing, part(kitchen, 5, 18-n, fmt.Sprint("Round ", 18-n), -23-7*n, false))
	}
	f.total = len(f.missing)
	f.library = nil
	for range 48 {
		f.library = append(f.library, m{"statistics": m{"sizeOnDisk": 39.5e9}})
	}
	f.history = nil
	for n, s := range []m{orbit, moss, static, kitchen, harbour, isle, kitsune} {
		f.history = append(f.history, m{"date": noon.Add(-time.Duration(3+19*n) * time.Hour).Format(time.RFC3339), "series": s})
	}
}

// pictures is the same house's Radarr, with nothing wrong.
func (f *fake) pictures() {
	film := func(id int, title string, year int, have, available bool, key string, days int) m {
		out := of(id, title)
		out["year"], out["hasFile"], out["isAvailable"], out["monitored"], out["sizeOnDisk"], out[key] = year, have, available, true, 0, dayOf(days, 0)
		if have {
			out["sizeOnDisk"] = 10.2e9
		}
		return out
	}
	coming := []m{film(1, "Hollow Sun", 2026, false, false, "digitalRelease", 2), film(2, "Seven Winters", 2026, false, false, "digitalRelease", 9), film(3, "Low Country", 2026, false, false, "digitalRelease", 12),
		film(4, "The Glass Coast", 2025, true, true, "physicalRelease", 16), film(5, "Spring Tide", 2027, false, false, "inCinemas", 25)}
	lost := []m{film(6, "The Last Tram", 2026, false, true, "digitalRelease", -4), film(7, "The Cartographer", 2026, false, true, "digitalRelease", -60), film(8, "Signal Hill", 2025, false, true, "digitalRelease", -80),
		film(9, "Paper Boats", 2024, false, true, "digitalRelease", -400), film(10, "A Winter Garden", 2019, false, true, "digitalRelease", -900)}
	f.calendar = coming
	f.library = append(append([]m{}, coming...), lost...)
	for n := range 402 {
		f.library = append(f.library, film(100+n, "x", 2010, true, true, "digitalRelease", -1000))
	}
	load := func(id int, status string, size, left float64, needs string, movie m) m {
		return m{"id": id, "downloadId": fmt.Sprint(id), "title": "x", "status": status, "trackedDownloadStatus": "ok", "size": size, "sizeleft": left, "timeleft": needs, "movie": movie}
	}
	f.queue = []m{load(1, "downloading", 9.8e9, 4.3e9, "00:21:30", lost[1]), load(2, "queued", 7.5e9, 7.5e9, "01:05:00", lost[2])}
	f.health, f.history = nil, nil
	for n, t := range []m{of(20, "Copper Sky"), coming[3], of(21, "The Quiet Mile"), of(22, "Red Thread"), of(23, "First Snow"), of(24, "Second Draft")} {
		f.history = append(f.history, m{"date": noon.Add(-time.Duration(5+22*n) * time.Hour).Format(time.RFC3339), "movie": t})
	}
}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	for _, a := range []adapter{sonarr, radarr} {
		f, c := newFake(t, a)
		if a.films {
			f.pictures()
		} else {
			f.evenings()
		}
		url, s := c.URL, a.Schema()
		see := func(show map[string]bool, values map[string]string) services.View {
			c.Show, c.Values = show, values
			// The demo's own address, and a cover drawn for each title.
			b, _ := json.Marshal(read(t, a, c))
			var v services.View
			if err := json.Unmarshal([]byte(strings.ReplaceAll(string(b), url, demoURL(a))), &v); err != nil {
				t.Fatal(err)
			}
			for i := range v.Posters {
				v.Posters[i].Image = servicetest.Cover(v.Posters[i].Title)
			}
			for i := range v.Rows {
				if v.Rows[i].Face != "" {
					v.Rows[i].Face = servicetest.Cover(v.Rows[i].Name)
				}
			}
			return v
		}
		all, plain := map[string]bool{}, map[string]bool{}
		for _, o := range s.Options {
			all[o.Key], plain[o.Key] = true, o.Key != "attention"
		}
		file := demoFile{Anchor: noon.UnixMilli(), Schema: s, States: map[string]services.View{}}
		cases := []demoCase{{State: "on", View: see(nil, nil)}}
		for _, x := range []struct {
			name, view, key, value string
			options                bool
		}{
			{viewSummary, viewSummary, "", "", true},
			{"next/7", viewNext, "days", "7", true}, {"next/14", viewNext, "days", "14", false}, {"next/30", viewNext, "days", "30", false},
			{"covers/next", viewCovers, "covers", coversNext, true}, {"covers/recent", viewCovers, "covers", coversRecent, true},
			{viewQueue, viewQueue, "", "", true}, {viewMissing, viewMissing, "", "", true},
		} {
			values := map[string]string{"view": x.view}
			if x.key != "" {
				values[x.key] = x.value
			}
			file.States[x.name] = see(all, values)
			cases = append(cases, demoCase{State: "on", Values: values, View: see(nil, values)})
			for _, o := range s.Options {
				// The foot is the same in all of them, but for what it says.
				if x.options && (slices.Contains(o.Views, x.view) || o.Key == "status" || (len(o.Views) == 0 && x.view == viewMissing)) {
					show := map[string]bool{o.Key: !o.Default}
					cases = append(cases, demoCase{State: "on", Show: show, Values: values, View: see(show, values)})
				}
			}
		}
		// What needs attention is among the downloads when it has no place of its own.
		summary := map[string]string{"view": viewSummary}
		file.States[viewSummary+"/plain"] = see(plain, summary)
		none := map[string]bool{"attention": false, "queue": false, "next": false}
		cases = append(cases, demoCase{State: "on", Show: none, Values: summary, View: see(none, summary)})
		servicetest.Demo(t, a.id+".json", file)
		servicetest.Demo(t, a.id+".cases.json", cases)
	}
}
