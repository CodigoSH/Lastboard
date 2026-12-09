package adguard

import (
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widget reads, where nothing answers.
const demoURL = "http://192.168.1.2:3000"

// demoFile is what the demo shows of AdGuard Home: the widget's settings, and
// a reading in each state with everything shown, which the page trims to what
// a widget chose.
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

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	f, url := newFake(t)
	f.stats = "demo_stats.json"
	s := adapter{}.Schema()
	at := func(status string, show map[string]bool, values map[string]string) services.View {
		f.mu.Lock()
		f.status = status
		f.mu.Unlock()
		c := config(url, show)
		c.Values = values
		v := read(t, c)
		if v.Link != "" {
			v.Link = demoURL
		}
		return v
	}
	all := map[string]bool{}
	for _, o := range s.Options {
		all[o.Key] = true
	}
	most := map[string]string{"rows": "10"}
	file := demoFile{Anchor: time.Now().UnixMilli(), Schema: s, States: map[string]services.View{
		"on":     at("status.json", all, most),
		"paused": at("status_paused.json", all, most),
	}}

	cases := []demoCase{
		{State: "on", View: at("status.json", nil, nil)},
		{State: "paused", View: at("status_paused.json", nil, nil)},
		{State: "on", Values: most, View: at("status.json", nil, most)},
	}
	for _, o := range s.Options {
		show := map[string]bool{o.Key: !o.Default}
		cases = append(cases, demoCase{State: "on", Show: show, View: at("status.json", show, nil)})
	}
	servicetest.Demo(t, "adguard.json", file)
	servicetest.Demo(t, "adguard.cases.json", cases)
}
