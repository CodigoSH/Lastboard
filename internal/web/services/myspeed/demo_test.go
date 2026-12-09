package myspeed

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widget reads, where nothing answers.
const demoURL = "http://192.168.1.2:5216"

// demoFile is what the demo shows of MySpeed: the widget's settings, and
// readings with everything shown, which the page trims to what a widget chose.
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

// lastHours is the captured week's tests in the hours asked, counted back from
// the newest: what MySpeed answers for a period.
func lastHours(t *testing.T, hours int) []map[string]any {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "speedtests.json"))
	if err != nil {
		t.Fatal(err)
	}
	var tests []map[string]any
	if err := json.Unmarshal(b, &tests); err != nil {
		t.Fatal(err)
	}
	var newest time.Time
	for _, x := range tests {
		if at, _ := time.Parse(time.RFC3339, x["created"].(string)); at.After(newest) {
			newest = at
		}
	}
	out := []map[string]any{}
	for _, x := range tests {
		if at, _ := time.Parse(time.RFC3339, x["created"].(string)); newest.Sub(at) < time.Duration(hours)*time.Hour {
			out = append(out, x)
		}
	}
	return out
}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	f := &fake{config: "config.json", status: "status.json", tests: "speedtests.json"}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && r.URL.Path == "/api/speedtests" {
			hours, _ := strconv.Atoi(r.URL.Query().Get("hours"))
			w.Header().Set("Content-Type", "application/json")
			json.NewEncoder(w).Encode(lastHours(t, hours))
			return
		}
		f.ServeHTTP(w, r)
	}))
	t.Cleanup(srv.Close)

	s := adapter{}.Schema()
	at := func(status string, show map[string]bool, values map[string]string) services.View {
		f.mu.Lock()
		f.status = status
		f.mu.Unlock()
		c := config(srv.URL, show)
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
	states := map[string]string{"idle": "status.json", "paused": "status_paused.json", "running": "status_running.json"}
	// A reading for each period while the tests run as they should; paused or
	// running, the page lays the foot of those over the period's reading.
	file := demoFile{Schema: s, States: map[string]services.View{}}
	for _, p := range []string{"1d", "7d", "30d"} {
		file.States["idle/"+p] = at("status.json", all, map[string]string{"period": p})
	}
	file.States["paused/7d"] = at("status_paused.json", all, nil)
	file.States["running/7d"] = at("status_running.json", all, nil)
	// The newest test is the moment the demo's readings are moved to.
	if c := file.States["idle/7d"].Charts; len(c) > 0 && len(c[0].Times) > 0 {
		file.Anchor = c[0].Times[len(c[0].Times)-1]
	} else {
		t.Fatal("the demo's week has no tests")
	}

	cases := []demoCase{}
	for _, name := range []string{"idle", "paused", "running"} {
		cases = append(cases, demoCase{State: name, View: at(states[name], nil, nil)})
	}
	for _, p := range []string{"1d", "30d"} {
		values := map[string]string{"period": p}
		cases = append(cases, demoCase{State: "idle", Values: values, View: at("status.json", nil, values)})
	}
	for _, o := range s.Options {
		show := map[string]bool{o.Key: !o.Default}
		cases = append(cases, demoCase{State: "idle", Show: show, View: at("status.json", show, nil)})
	}
	servicetest.Demo(t, "myspeed.json", file)
	servicetest.Demo(t, "myspeed.cases.json", cases)
}
