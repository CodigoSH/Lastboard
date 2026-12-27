package pbs

import (
	"slices"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widgets read, where nothing answers.
const demoURL = "https://192.168.1.5:8007"

// demoFile is what the demo shows of a backup server: the widget's settings,
// and a reading of each view with everything shown, which the page trims to
// what a widget chose.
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
	// The tasks view is of two days: they all fit in a tile, so leaving some out
	// brings no other in, and the visit is not made to download a week.
	every := f.tasks
	recent := slices.DeleteFunc(slices.Clone(every), func(x m) bool { return x["starttime"].(int64) < ago(2*dayLong) })
	s := adapter{}.Schema()
	at := func(show map[string]bool, values map[string]string) services.View {
		c := config(url, "", show)
		for key, v := range values {
			c.Values[key] = v
		}
		f.tasks = every
		if values["view"] == viewTasks {
			f.tasks = recent
		}
		v := read(t, c)
		if v.Link != "" {
			v.Link = demoURL
		}
		return v
	}
	all := map[string]bool{}
	for _, o := range s.Options {
		all[o.Key] = o.Key != "task_failed"
	}
	plain := map[string]bool{}
	for key, on := range all {
		plain[key] = on && key != "row_first"
	}
	file := demoFile{Anchor: noon.UnixMilli(), Schema: s, States: map[string]services.View{}}
	for _, view := range []string{viewStores, viewTasks, viewServer} {
		file.States[view] = at(all, map[string]string{"view": view})
	}
	if n := len(file.States[viewTasks].Rows); n >= maxRows {
		t.Fatalf("the demo's week has %d tasks, more than a tile is sent", n)
	}
	// How late is late changes more than what is shown: a reading for each.
	for _, late := range []string{"26", "36"} {
		file.States[viewSummary+"/"+late] = at(all, map[string]string{"view": viewSummary, "late": late})
		file.States[viewMachines+"/"+late] = at(all, map[string]string{"view": viewMachines, "late": late})
		file.States[viewMachines+"/"+late+"/plain"] = at(plain, map[string]string{"view": viewMachines, "late": late})
	}

	cases := []demoCase{}
	for _, view := range []string{viewSummary, viewMachines, viewStores, viewTasks, viewServer} {
		values := map[string]string{"view": view}
		cases = append(cases, demoCase{State: "on", Values: values, View: at(nil, values)})
		for _, o := range s.Options {
			// The foot is the same in all of them: its options are tried once.
			if slices.Contains(o.Views, view) || (len(o.Views) == 0 && view == viewSummary) {
				show := map[string]bool{o.Key: !o.Default}
				cases = append(cases, demoCase{State: "on", Show: show, Values: values, View: at(show, values)})
			}
		}
	}
	for _, late := range []string{"26", "72", "192"} {
		for _, view := range []string{viewSummary, viewMachines} {
			values := map[string]string{"view": view, "late": late}
			cases = append(cases, demoCase{State: "on", Values: values, View: at(nil, values)})
		}
	}
	servicetest.Demo(t, "pbs.json", file)
	servicetest.Demo(t, "pbs.cases.json", cases)
}
