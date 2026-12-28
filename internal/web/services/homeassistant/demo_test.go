package homeassistant

import (
	"encoding/json"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widgets read, where nothing answers.
const demoURL = "http://192.168.1.8:8123"

// demoFile is what the demo shows of a Home Assistant: the widget's settings, and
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

// demoHouse is an invented home on an ordinary day.
func demoHouse(t *testing.T) string {
	f, url := newFake(t)
	f.states, f.registry, f.areas, f.devices = nil, nil, nil, nil
	for _, a := range [][2]string{{"living", "Living room"}, {"kitchen", "Kitchen"}, {"bed", "Bedroom"}, {"hall", "Hallway"}, {"out", "Outside"}} {
		f.areas = append(f.areas, m{"area_id": a[0], "name": a[1]})
	}
	put := func(room, id, state string, ago time.Duration, a m) {
		f.add(id, state, ago, a)
		f.in(id, room, "", nil)
	}
	light := func(room, id, name, state string, ago time.Duration) { put(room, "light."+id, state, ago, named(name)) }
	sensor := func(room, id, name, class, state string, ago time.Duration) {
		put(room, "binary_sensor."+id, state, ago, named(name, "device_class", class))
	}
	light("living", "living", "Living room light", "on", 42*minute)
	light("kitchen", "kitchen", "Kitchen light", "on", 9*minute)
	light("bed", "bed", "Bedside lamp", "off", 11*hour)
	light("hall", "hall", "Hallway light", "on", hour)
	put("kitchen", "switch.coffee", "off", 11*hour, named("Coffee maker"))
	put("living", "scene.movie", noon.Add(-22*hour).Format(time.RFC3339), 22*hour, named("Movie night", "entity_id", []string{"light.living", "light.kitchen"}))
	sensor("hall", "front", "Front door", "door", "on", 4*minute)
	sensor("bed", "bed_window", "Bedroom window", "window", "on", 3*hour)
	sensor("kitchen", "kitchen_window", "Kitchen window", "window", "off", 26*hour)
	sensor("living", "living_window", "Living room window", "window", "off", 5*hour)
	sensor("out", "gate", "Garden gate", "opening", "unavailable", 6*hour)
	sensor("kitchen", "leak", "Water leak", "moisture", "on", 2*minute)
	put("hall", "lock.front", "unlocked", 4*minute, named("Front lock"))
	put("", "alarm_control_panel.house", "disarmed", 5*hour, named("Alarm"))
	put("living", "climate.living", "heat", 2*hour, named("Thermostat", "current_temperature", 20.9, "temperature", 21.5))
	for _, p := range [][2]string{{"Marta", "home"}, {"Leo", "home"}, {"Sam", "not_home"}} {
		put("", "person."+strings.ToLower(p[0]), p[1], hour, named(p[0]))
	}
	start := noon.Add(-24 * hour)
	for i, s := range []struct {
		room, id, name string
		mid            float64
	}{{"living", "living_t", "Living room temperature", 21.5}, {"kitchen", "kitchen_t", "Kitchen temperature", 22}, {"bed", "bed_t", "Bedroom temperature", 18.3}, {"out", "out_t", "Garden temperature", 9}} {
		last := 0.0
		for j := range 97 {
			x := float64(j)
			last = math.Round((s.mid+(1.1+float64(i)*.35)*math.Sin(x/15+float64(i)*.5)+.25*math.Sin(x/3.3+float64(i)))*10) / 10
			said := number(&last, 1)
			if i == 3 && j > 72 {
				said = "unavailable"
			}
			f.history["sensor."+s.id] = append(f.history["sensor."+s.id], m{"state": said, "last_changed": start.Add(time.Duration(j) * 15 * minute).Format(time.RFC3339)})
			if j == 96 {
				put(s.room, "sensor."+s.id, said, 6*hour, degrees(s.name))
			}
		}
	}
	week := noon.Add(-168 * hour)
	for i, id := range []string{"sensor.bed_t", "sensor.kitchen_t", "sensor.living_t"} {
		for h := range 168 {
			x := []float64{18.3, 21.9, 21.4}[i] + 1.4*math.Sin(float64(h-6)/24*2*math.Pi) + .5*math.Sin(float64(h)/31+float64(i))
			f.hourly[id] = append(f.hourly[id], m{"start": week.Add(time.Duration(h) * hour).UnixMilli(), "mean": math.Round(x*10) / 10, "min": math.Round(x*10-3) / 10, "max": math.Round(x*10+4) / 10})
		}
	}
	put("hall", "sensor.door_battery", "9", 0, named("Door sensor battery", "unit_of_measurement", "%", "device_class", "battery"))
	put("living", "sensor.remote_battery", "14", 0, named("Remote battery", "unit_of_measurement", "%", "device_class", "battery"))
	put("", "update.core", "on", 0, named("Home Assistant Core", "latest_version", "2027.1.0"))
	put("kitchen", "update.plug", "on", 0, named("Coffee plug", "latest_version", "1.4.2"))

	f.names = []m{{"entity_id": "calendar.family", "name": "Family"}, {"entity_id": "calendar.home", "name": "Home"}, {"entity_id": "calendar.bins", "name": "Bins"}}
	event := func(cal, name string, in time.Duration) {
		at := noon.Add(in)
		f.calendar["calendar."+cal] = append(f.calendar["calendar."+cal], m{"summary": name, "start": m{"dateTime": at.Format(time.RFC3339)}, "end": m{"dateTime": at.Add(hour).Format(time.RFC3339)}})
	}
	event("bins", "Recycling out", 7*hour+30*minute)
	event("family", "Dinner with Marta", 9*hour)
	event("family", "Dentist", 23*hour)
	event("home", "Boiler service", 45*hour)
	event("bins", "Paper and card out", 79*hour+30*minute)
	event("family", "Leo's birthday", 125*hour)
	return url
}

// demoChosen is what the tiles with controls are about.
var demoChosen = []string{"scene.movie", "light.living", "sensor.living_t", "light.kitchen", "switch.coffee", "binary_sensor.kitchen_window", "light.bed", "binary_sensor.bed_window", "binary_sensor.front", "light.hall"}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	url := demoHouse(t)
	s := adapter{}.Schema()
	of := func(view string) map[string]string {
		if slices.Contains(controlViews, view) {
			return on(url, view, demoChosen...).Values
		}
		return map[string]string{"view": view}
	}
	see := func(show map[string]bool, view string) services.View {
		b, _ := json.Marshal(read(t, conf(url, of(view), show)))
		var v services.View
		if err := json.Unmarshal([]byte(strings.ReplaceAll(string(b), url, demoURL)), &v); err != nil {
			t.Fatal(err)
		}
		return v
	}
	all := map[string]bool{}
	for _, o := range s.Options {
		all[o.Key] = true
	}
	file := demoFile{Anchor: noon.UnixMilli(), Schema: s, States: map[string]services.View{}}
	cases := []demoCase{}
	for _, view := range []string{viewHome, viewEntities, viewRooms, viewChart, viewAlerts, viewAgenda} {
		values := of(view)
		file.States[view] = see(all, view)
		cases = append(cases, demoCase{State: "on", Values: values, View: see(nil, view)})
		for _, o := range s.Options {
			// The foot is the same in all of them: its options are tried once.
			if slices.Contains(o.Views, view) || (len(o.Views) == 0 && view == viewHome) {
				show := map[string]bool{o.Key: !o.Default}
				cases = append(cases, demoCase{State: "on", Show: show, Values: values, View: see(show, view)})
			}
		}
	}
	// Without the temperature at its side a room lists its sensor, which is not in the full reading.
	file.States[viewRooms+"/plain"] = see(map[string]bool{"room_temp": false}, viewRooms)
	for _, span := range []string{"6", "168"} {
		c := conf(url, map[string]string{"view": viewChart, "span": span}, nil)
		v := read(t, c)
		v.Link = demoURL
		file.States[viewChart+"/"+span] = v
		cases = append(cases, demoCase{State: "on", Values: c.Values, View: v})
	}
	servicetest.Demo(t, "homeassistant.json", file)
	servicetest.Demo(t, "homeassistant.cases.json", cases)
}
