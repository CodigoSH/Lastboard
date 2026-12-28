package qbittorrent

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widgets read, where nothing answers.
const demoURL = "http://192.168.1.7:8080"

// demoFile is what the demo shows: the widget's settings, and a reading of each view
// with everything shown, which the page trims to what a widget chose.
type demoFile struct {
	Anchor int64                    `json:"anchor"`
	Schema services.Schema          `json:"schema"`
	States map[string]services.View `json:"states"`
}

// demoCase is one widget's choices and the reading the adapter made for them: the
// demo's tests check that trimming gives the same.
type demoCase struct {
	State  string            `json:"state"`
	Show   map[string]bool   `json:"show,omitempty"`
	Values map[string]string `json:"values,omitempty"`
	View   services.View     `json:"view"`
}

// afternoon is an invented house's qBittorrent on a busy afternoon.
func (f *fake) afternoon() {
	f.torrents = m{
		hash(1):  tor("Harbour Lights S03E05", "error", 0.31, m{"size": 1.9e9}),
		hash(2):  tor("Fedora Workstation 43", "downloading", 0.82, m{"dlspeed": 11.4 * mb, "eta": 41, "size": 2.6e9, "num_seeds": 48}),
		hash(3):  tor("The Cartographer (2026)", "downloading", 0.56, m{"dlspeed": 6.1 * mb, "eta": 674, "size": 9.8e9, "num_seeds": 9}),
		hash(4):  tor("Tidewater field recordings", "downloading", 0.09, m{"dlspeed": 1.2 * mb, "eta": 36500, "size": 48.2e9, "num_seeds": 2}),
		hash(5):  tor("Signal Hill (2025)", "stalledDL", 0.12, m{"size": 7.5e9}),
		hash(6):  tor("Debian 13 netinst", "queuedDL", 0, m{"priority": 5, "size": 0.7e9}),
		hash(7):  tor("Kitchen Wars S06E01", "stoppedDL", 0.54, m{"size": 1.5e9}),
		hash(20): tor("Ubuntu 26.04 Desktop", "uploading", 1, m{"upspeed": 2.3 * mb, "ratio": 3.42, "uploaded": 20.5e9, "last_activity": 9}),
		hash(21): tor("Static S02E07", "uploading", 1, m{"upspeed": 0.9 * mb, "ratio": 1.18, "uploaded": 2.8e9, "last_activity": 9}),
		hash(22): tor("Arch Linux 2026.12.01", "uploading", 1, m{"upspeed": 0.4 * mb, "ratio": 8.07, "uploaded": 10.5e9, "last_activity": 9}),
		hash(23): tor("The Glass Coast (2025)", "stalledUP", 1, m{"ratio": 0.64, "uploaded": 6.5e9, "last_activity": 8}),
		hash(24): tor("Big Buck Bunny", "stalledUP", 1, m{"ratio": 2.05, "uploaded": 1.4e9, "last_activity": 7}),
		hash(25): tor("Kitsune Days S02", "stalledUP", 1, m{"ratio": 1.31, "uploaded": 26.1e9, "last_activity": 6}),
	}
	f.log = []m{{"type": 4, "message": `File error alert. Torrent: "Harbour Lights S03E05". File: "/x". Reason: "a1 file_open (/x) error: No space left on device"`}}
	f.state["dl_info_data"], f.state["up_info_data"] = 214e9, 96.4e9
}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	f, c := newFake(t)
	f.afternoon()
	url, s := c.URL, adapter{}.Schema()
	all, plain := map[string]bool{}, map[string]bool{}
	for _, o := range s.Options {
		all[o.Key], plain[o.Key] = true, o.Key != "attention"
	}
	file := demoFile{Anchor: 1798455600000, Schema: s, States: map[string]services.View{}}
	var cases []demoCase
	for _, state := range []string{"on", "paused"} {
		f.state["session_state"] = state == "paused"
		speeds := []string{"dl_info_speed", "up_info_speed"}
		if state == "paused" {
			for _, k := range speeds {
				f.state[k] = 0
			}
			for _, x := range f.torrents {
				x.(m)["dlspeed"], x.(m)["upspeed"] = 0, 0
			}
		}
		see := func(show map[string]bool, values map[string]string) services.View {
			c.Show, c.Values = show, values
			b, _ := json.Marshal(read(t, c))
			var v services.View
			if err := json.Unmarshal([]byte(strings.ReplaceAll(string(b), url, demoURL)), &v); err != nil {
				t.Fatal(err)
			}
			return v
		}
		cases = append(cases, demoCase{State: state, View: see(nil, map[string]string{})})
		for _, view := range []string{viewSummary, viewDownloads, viewSharing} {
			values := map[string]string{"view": view}
			file.States[state+"/"+view] = see(all, values)
			cases = append(cases, demoCase{State: state, Values: values, View: see(nil, values)})
			for _, o := range s.Options {
				if slices.Contains(o.Views, view) || len(o.Views) == 0 {
					show := map[string]bool{o.Key: !o.Default}
					cases = append(cases, demoCase{State: state, Show: show, Values: values, View: see(show, values)})
				}
			}
		}
		// What went wrong is among the downloads when it has no place of its own.
		summary := map[string]string{"view": viewSummary}
		file.States[state+"/"+viewSummary+"/plain"] = see(plain, summary)
		none := map[string]bool{"attention": false, "queue": false, "shared": false}
		cases = append(cases, demoCase{State: state, Show: none, Values: summary, View: see(none, summary)})
	}
	servicetest.Demo(t, "qbittorrent.json", file)
	servicetest.Demo(t, "qbittorrent.cases.json", cases)
}
