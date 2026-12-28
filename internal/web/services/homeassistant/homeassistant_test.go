package homeassistant

import (
	"bufio"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// noon is when these tests are: midday in Madrid, where the house is.
var noon = time.Date(2026, 12, 28, 11, 0, 0, 0, time.UTC)

type m = map[string]any

const minute, hour = time.Minute, time.Hour

const token = "a-long-lived-token"

func at(before time.Duration) string {
	return noon.Add(-before).Format("2006-01-02T15:04:05.000000+00:00")
}

// fake is an invented Home Assistant that answers as the real one does, 2026.12
// and 2025.11.
type fake struct {
	mu       sync.Mutex
	state    string
	states   []m
	areas    []m
	registry []m
	devices  []m
	history  map[string][]m
	hourly   map[string][]m
	calendar map[string][]m
	names    []m  // the calendars there are
	deaf     bool // it is behind something that lets no WebSocket through
	status   int  // answered to everything, when set
	asked    []string
	// What it was told to do, and how it takes it (see controls_test.go).
	did       []string
	stuck     bool // it says yes, and nothing changes
	breaks    bool
	looksOnly bool   // the token's person may only look
	slow      int    // looks at a thing before it has changed
	late      int    // the ones left
	next      func() // the change
}

func (f *fake) add(id, state string, ago time.Duration, attributes m) m {
	if attributes == nil {
		attributes = m{}
	}
	s := m{"entity_id": id, "state": state, "attributes": attributes, "last_changed": at(ago), "last_updated": at(0)}
	f.states = append(f.states, s)
	return s
}

// in puts an entity in a room, by itself or by its device.
func (f *fake) in(id, room, device string, more m) {
	e := m{"ei": id, "pl": "test"}
	if room != "" {
		e["ai"] = room
	}
	if device != "" {
		e["di"] = device
	}
	for k, v := range more {
		e[k] = v
	}
	f.registry = append(f.registry, e)
}

func named(name string, more ...any) m {
	a := m{"friendly_name": name}
	for i := 0; i < len(more); i += 2 {
		a[more[i].(string)] = more[i+1]
	}
	return a
}

func degrees(name string) m {
	return named(name, "unit_of_measurement", "°C", "device_class", "temperature", "state_class", "measurement")
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	was := clock
	clock = func() time.Time { return noon }
	t.Cleanup(func() { clock = was })
	f := &fake{state: "RUNNING", history: map[string][]m{}, hourly: map[string][]m{}, calendar: map[string][]m{}}
	for _, a := range [][2]string{{"living", "Living room"}, {"kitchen", "Kitchen"}, {"hall", "Hallway"}, {"out", "Outside"}} {
		f.areas = append(f.areas, m{"area_id": a[0], "name": a[1], "temperature_entity_id": nil})
	}
	f.areas[1]["temperature_entity_id"] = "sensor.kitchen_probe"
	f.devices = []m{{"id": "station", "area_id": "out", "name": "WS-90", "name_by_user": "Weather station"}, {"id": "lamp", "area_id": "living", "name": "Lamp", "name_by_user": nil}}

	f.add("light.living_room", "on", 42*minute, named("Living room light"))
	f.in("light.living_room", "", "lamp", nil)
	f.add("light.kitchen", "off", 3*hour, named("Kitchen light"))
	f.in("light.kitchen", "kitchen", "", nil)
	f.add("light.all", "on", hour, named("All lights", "entity_id", []string{"light.living_room", "light.kitchen"}))
	f.add("light.panel", "on", hour, named("Router LED"))
	f.in("light.panel", "", "", m{"ec": 0})
	f.add("light.attic", "on", hour, named("Attic light"))
	f.in("light.attic", "", "", m{"hb": true})
	f.add("binary_sensor.front", "on", 4*minute, named("Front door", "device_class", "door"))
	f.in("binary_sensor.front", "hall", "", nil)
	f.add("binary_sensor.window", "off", 5*hour, named("Kitchen window", "device_class", "window"))
	f.in("binary_sensor.window", "kitchen", "", nil)
	f.add("cover.garage", "closed", 5*hour, named("Garage door", "device_class", "garage"))
	f.add("cover.blind", "open", 5*hour, named("Blind", "device_class", "blind"))
	f.add("binary_sensor.leak", "off", 9*hour, named("Leak", "device_class", "moisture"))
	f.in("binary_sensor.leak", "kitchen", "", nil)
	f.add("lock.front", "unlocked", 4*minute, named("Front lock"))
	f.in("lock.front", "hall", "", nil)
	f.add("alarm_control_panel.house", "disarmed", 5*hour, named("House alarm"))
	f.add("person.ana", "home", hour, named("Ana"))
	f.add("person.luis", "not_home", hour, named("Luis"))
	f.add("device_tracker.phone", "home", hour, named("Ana's phone"))
	f.add("binary_sensor.presence", "on", minute, named("Hall presence", "device_class", "occupancy"))
	f.add("climate.living", "heat", hour, named("Thermostat", "current_temperature", 20, "temperature", 21.5))
	f.in("climate.living", "living", "", nil)
	f.add("climate.office", "off", hour, named("Office air", "current_temperature", 18.4, "temperature", nil))
	f.add("sensor.living_temperature", "21.3482", 2*minute, degrees("Living room temperature"))
	f.in("sensor.living_temperature", "living", "", nil)
	f.add("sensor.kitchen_temperature", "22.10", 2*minute, degrees("Kitchen temperature"))
	f.in("sensor.kitchen_temperature", "kitchen", "", nil)
	f.add("sensor.kitchen_probe", "19", 2*minute, degrees("Kitchen probe"))
	f.in("sensor.kitchen_probe", "kitchen", "", nil)
	f.add("sensor.out_temperature", "unavailable", 6*hour, degrees("Station temperature"))
	f.in("sensor.out_temperature", "", "station", nil)
	f.add("sensor.out_wind", "unavailable", 6*hour, named("Station wind", "unit_of_measurement", "km/h"))
	f.in("sensor.out_wind", "", "station", nil)
	f.add("sensor.out_signal", "unavailable", 6*hour, named("Station signal", "unit_of_measurement", "dBm"))
	f.in("sensor.out_signal", "", "station", m{"ec": 1})
	f.add("binary_sensor.gate", "unavailable", 7*hour, named("Garden gate", "device_class", "door"))
	f.add("button.restart", "unavailable", hour, named("Restart"))
	f.add("sensor.attic", "unknown", hour, degrees("Attic temperature"))
	f.add("sensor.power", "1312", 0, named("Solar power", "unit_of_measurement", "W", "state_class", "measurement"))
	f.add("sensor.washer", "rinse_hold", minute, named("Washing machine"))
	f.add("sensor.backup", "2026-12-28T02:00:00+00:00", 9*hour, named("Last backup", "device_class", "timestamp"))
	f.add("sensor.door_battery", "9", 0, named("Front door battery", "unit_of_measurement", "%", "device_class", "battery"))
	f.in("sensor.door_battery", "hall", "", m{"ec": 1})
	f.add("sensor.phone_battery", "84", 0, named("Phone battery", "unit_of_measurement", "%", "device_class", "battery"))
	f.add("binary_sensor.remote_battery", "on", 0, named("Remote battery", "device_class", "battery"))
	f.add("binary_sensor.raid", "off", 0, named("RAID", "device_class", "problem"))
	f.add("update.core", "on", 0, named("Home Assistant Core Update", "latest_version", "2027.1.0"))
	f.in("update.core", "", "", m{"ec": 0})
	f.add("update.plug", "off", 0, named("Plug firmware", "latest_version", "1.4.2"))

	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func (f *fake) of(id string) m {
	i := slices.IndexFunc(f.states, func(s m) bool { return s["entity_id"] == id })
	return f.states[i]
}

func (f *fake) times(path string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, a := range f.asked {
		if strings.HasPrefix(a, path) {
			n++
		}
	}
	return n
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.asked = append(f.asked, r.URL.Path)
	f.mu.Unlock()
	if r.URL.Path == "/api/websocket" {
		if f.deaf {
			http.Error(w, "400: Bad Request", http.StatusBadRequest)
			return
		}
		f.talk(w, r)
		return
	}
	switch {
	case f.status != 0:
		w.WriteHeader(f.status)
		return
	case r.Header.Get("Authorization") != "Bearer "+token:
		http.Error(w, "401: Unauthorized", http.StatusUnauthorized)
		return
	case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/api/services/"):
		f.do(w, r)
		return
	case r.Method != http.MethodGet:
		http.Error(w, "nothing is ever changed", http.StatusTeapot)
		return
	}
	say := func(v any) { json.NewEncoder(w).Encode(v) }
	switch p := r.URL.Path; {
	case p == "/api/config":
		say(m{"version": "2026.12.3", "state": f.state, "time_zone": "Europe/Madrid", "location_name": "Test house", "unit_system": m{"temperature": "°C", "length": "km"}})
	case p == "/api/states":
		say(f.states)
	case strings.HasPrefix(p, "/api/states/"):
		if f.late--; f.late == 0 {
			f.next()
		}
		say(f.of(strings.TrimPrefix(p, "/api/states/")))
	case p == "/api/calendars":
		say(f.names)
	case strings.HasPrefix(p, "/api/calendars/"):
		events, ok := f.calendar[strings.TrimPrefix(p, "/api/calendars/")]
		if !ok {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		say(events)
	case strings.HasPrefix(p, "/api/history/period/"):
		out := [][]m{}
		for _, id := range strings.Split(r.URL.Query().Get("filter_entity_id"), ",") {
			if h := f.history[id]; h != nil {
				h[0]["entity_id"] = id
				out = append(out, h)
			}
		}
		say(out)
	default:
		http.NotFound(w, r)
	}
}

// talk is the WebSocket side, as much of it as this needs.
func (f *fake) talk(w http.ResponseWriter, r *http.Request) {
	conn, rw, err := w.(http.Hijacker).Hijack()
	if err != nil {
		return
	}
	defer conn.Close()
	sum := sha1.Sum([]byte(r.Header.Get("Sec-WebSocket-Key") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	fmt.Fprintf(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", base64.StdEncoding.EncodeToString(sum[:]))
	say := func(v any) {
		b, _ := json.Marshal(v)
		conn.Write(append(binary.BigEndian.AppendUint64([]byte{0x81, 127}, uint64(len(b))), b...))
	}
	say(m{"type": "auth_required", "ha_version": "2026.12.3"})
	if hear(rw.Reader)["access_token"] != token {
		say(m{"type": "auth_invalid"})
		return
	}
	say(m{"type": "auth_ok"})
	for {
		q := hear(rw.Reader)
		if q == nil {
			return
		}
		var result any
		switch q["type"] {
		case "config/area_registry/list":
			result = f.areas
		case "config/entity_registry/list_for_display":
			result = m{"entity_categories": m{"0": "config", "1": "diagnostic"}, "entities": f.registry}
		case "config/device_registry/list":
			result = f.devices
		case "recorder/statistics_during_period":
			result = f.hourly
		}
		say(m{"id": 999, "type": "event"}) // something else that happened meanwhile
		say(m{"id": q["id"], "type": "result", "success": result != nil, "result": result})
	}
}

func hear(r *bufio.Reader) m {
	head := make([]byte, 2)
	if _, err := io.ReadFull(r, head); err != nil {
		return nil
	}
	n := int(head[1] & 0x7F)
	if n == 126 {
		b := make([]byte, 2)
		io.ReadFull(r, b)
		n = int(binary.BigEndian.Uint16(b))
	}
	b := make([]byte, 4+n)
	if _, err := io.ReadFull(r, b); err != nil {
		return nil
	}
	for i := range b[4:] {
		b[4+i] ^= b[i%4]
	}
	var v m
	json.Unmarshal(b[4:], &v)
	return v
}

/* ----------------------------------------------------------------- helpers */

func conf(url string, values map[string]string, show map[string]bool) services.Config {
	return services.Config{URL: url, Values: values, Show: show, Secrets: map[string]string{"key": token}}
}

func on(url, view string, chosen ...string) services.Config {
	v := map[string]string{"view": view}
	if len(chosen) > 0 {
		b, _ := json.Marshal(services.Picked{Order: chosen})
		v["entities"] = string(b)
	}
	return conf(url, v, nil)
}

func read(t *testing.T, c services.Config) services.View {
	t.Helper()
	v, err := adapter{}.Read(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func number(v *float64, decimals int) string {
	if v == nil {
		return "—"
	}
	return fmt.Sprintf("%.*f", decimals, *v)
}

// said is a value as text: a word of ours without its family, or a figure with its unit.
func said(v services.RowValue) string {
	out := strings.TrimPrefix(v.Text, k(""))
	if v.Kind == services.KindSince {
		return "since " + noon.Sub(time.UnixMilli(int64(*v.Value))).String()
	}
	if v.Value != nil {
		out += number(v.Value, v.Decimals)
	}
	if v.To != nil {
		out += "→" + number(v.To, v.Decimals)
	}
	return strings.TrimSpace(out + " " + v.Unit)
}

func rows(v services.View) []string {
	out := []string{}
	for _, r := range v.Rows {
		s := r.Tone + " "
		if r.Group != "" {
			s += strings.TrimPrefix(r.Group, k(""))
			if r.GroupNote != nil {
				s += " (" + said(*r.GroupNote) + ")"
			}
			s += " / "
		}
		s += r.Name
		if r.After != "" {
			s += " @" + r.After
		}
		for _, x := range r.Values {
			if w := said(x); w != "" {
				s += " | " + w
			}
		}
		out = append(out, s)
	}
	return out
}

func same(t *testing.T, what string, got, want []string) {
	t.Helper()
	if !slices.Equal(got, want) {
		t.Errorf("%s:\n  %s\nwant:\n  %s", what, strings.Join(got, "\n  "), strings.Join(want, "\n  "))
	}
}

func figures(v services.View) string {
	var out []string
	for _, x := range v.KPIs {
		s := x.Key + "=" + strings.TrimPrefix(x.Text, k(""))
		if x.Text == "" {
			s += number(x.Value, x.Decimals)
		}
		if x.Of != nil {
			s += "/" + number(x.Of, 0)
		}
		out = append(out, s)
	}
	return strings.Join(out, " ")
}

func foot(v services.View) string {
	s := v.Status.Tone + " " + strings.TrimPrefix(v.Status.Text, k(""))
	for _, f := range v.Status.Facts {
		s += fmt.Sprintf("%s: %v", strings.TrimPrefix(f.Label, k("")), f.Value)
	}
	return s
}

/* ------------------------------------------------------------------- tests */

func TestSummary(t *testing.T) {
	f, url := newFake(t)
	v := read(t, on(url, ""))
	// Neither the group, nor a device's own LED, nor what its owner hid, is a light of the house.
	if got := figures(v); got != "lights=1 open=1 people=1/2 silent=2" {
		t.Errorf("figures: %s", got)
	}
	same(t, "rows", rows(v), []string{
		"ok Front door @Hallway | open_state | since 4m0s",
		"ok Front lock @Hallway | unlocked | since 4m0s",
		"ok Living room light @Living room | light_on | since 42m0s",
		"ok Thermostat @Living room | 20.0→21.5 °C",
		"off House alarm | disarmed | since 5h0m0s",
	})
	if foot(v) != "warn silent: 2" || v.Note != "v2026.12.3" || v.Link != url || v.Actions != nil {
		t.Errorf("foot: %s, %q %q %v", foot(v), v.Note, v.Link, v.Actions)
	}

	// Something dangerous is said before anything else, and in the foot.
	f.of("binary_sensor.leak")["state"] = "on"
	v = read(t, on(url, ""))
	if got := rows(v)[0]; got != "bad Leak @Kitchen | detected | since 9h0m0s" || !v.Rows[0].Values[0].Bad || foot(v) != "warn Leak: Kitchen" {
		t.Errorf("a leak: %s; %s", got, foot(v))
	}
	f.of("binary_sensor.leak")["state"] = "off"
	f.of("lock.front")["state"] = "jammed"
	f.of("alarm_control_panel.house")["state"] = "triggered"
	same(t, "a jammed lock and an alarm, once each", rows(read(t, on(url, "")))[:3], []string{
		"bad Front lock @Hallway | jammed | since 4m0s", "bad House alarm | triggered | since 5h0m0s", "ok Front door @Hallway | open_state | since 4m0s"})

	// Everything off.
	v = read(t, conf(url, nil, map[string]bool{"lights": false, "open": false, "people": false, "silent": false, "l_danger": false, "l_open": false,
		"l_lights": false, "l_locks": false, "l_climate": false, "status": false, "version": false, "link": false}))
	if len(v.KPIs) != 0 || v.Rows == nil || len(v.Rows) != 0 || v.Status.Text != "" || v.Status.Facts != nil || v.Note != "" || v.Link != "" {
		t.Errorf("with everything turned off: %+v", v)
	}
	v = read(t, conf(url, nil, map[string]bool{"room": false, "since": false}))
	if got := rows(v)[2]; got != "ok Front door | open_state" {
		t.Errorf("without its room nor since when: %s", got)
	}
}

func TestACalmHouse(t *testing.T) {
	f, url := newFake(t)
	f.states = nil
	f.add("light.a", "off", 0, named("Light"))
	v := read(t, on(url, ""))
	if figures(v) != "lights=0 open=0" || v.KPIs[0].Tone != "" || v.Rows == nil || foot(v) != "ok all_answer" {
		t.Errorf("%s; %v; %s", figures(v), v.Rows, foot(v))
	}
	if v = read(t, on(url, viewAlerts)); figures(v) != "silent=0 battery=0 updates=0" || v.KPIs[0].Tone != "" || foot(v) != "ok nothing_wrong" {
		t.Errorf("alerts: %s; %s", figures(v), foot(v))
	}
}

func TestEntities(t *testing.T) {
	_, url := newFake(t)
	// Nobody chose: what a house is mostly looked at for.
	same(t, "nobody chose", rows(read(t, on(url, viewEntities))), []string{
		"ok Front door @Hallway | open_state | since 4m0s", "off Garage door | closed | since 5h0m0s", "warn Garden gate | unavailable | since 7h0m0s", "off Kitchen window @Kitchen | closed | since 5h0m0s",
		"off Kitchen light @Kitchen | light_off | since 3h0m0s", "ok Living room light @Living room | light_on | since 42m0s",
		"off Attic temperature | unknown | since 1h0m0s", "ok Kitchen probe @Kitchen | 19 °C", "ok Kitchen temperature @Kitchen | 22.1 °C",
		"ok Living room temperature @Living room | 21.3 °C", "warn Station temperature @Outside | unavailable | since 6h0m0s"})

	c := on(url, viewEntities, "sensor.washer", "binary_sensor.front", "sensor.power", "sensor.gone", "sensor.backup", "sensor.door_battery")
	c.Values["entities"] = strings.TrimSuffix(c.Values["entities"], "}") + `,"names":{"sensor.washer":"Laundry"}}`
	v := read(t, c)
	same(t, "chosen", rows(v), []string{
		"ok Laundry | rinse hold | since 1m0s", "ok Front door @Hallway | open_state | since 4m0s", "ok Solar power | 1312 W",
		"warn sensor.gone | unavailable", fmt.Sprintf("ok Last backup | %d", time.Date(2026, 12, 28, 2, 0, 0, 0, time.UTC).UnixMilli()), "ok Front door battery @Hallway | 9 %"})
	if figures(v) != "sensor.washer=rinse hold binary_sensor.front=open_state" || !v.KPIs[0].Mini || foot(v) != "warn silent: 1" {
		t.Errorf("%s; %s", figures(v), foot(v))
	}
}

func TestUnavailableIsNotOff(t *testing.T) {
	f, url := newFake(t)
	one := func(state string) string {
		f.of("binary_sensor.front")["state"] = state
		return rows(read(t, on(url, viewEntities, "binary_sensor.front")))[0]
	}
	for state, want := range map[string]string{"on": "ok … open_state", "off": "off … closed", "unavailable": "warn … unavailable", "unknown": "off … unknown"} {
		if got := one(state); got != strings.Replace(want, "…", "Front door @Hallway |", 1)+" | since 4m0s" {
			t.Errorf("%s: %s", state, got)
		}
	}
}

func TestHowItIsWritten(t *testing.T) {
	dp := 3
	for _, c := range []struct {
		state    string
		decimals *int
		want     int
	}{{"21.3482", nil, 1}, {"21.0", nil, 0}, {"0.034", nil, 2}, {"-0.5", nil, 1}, {"1312", nil, 0}, {"21.3482", &dp, 3}} {
		if got := (&thing{State: c.state, reg: entry{Decimals: c.decimals}}).decimals(); got != c.want {
			t.Errorf("%s: %d decimals, want %d", c.state, got, c.want)
		}
	}
	if s := clip(strings.Repeat("ñ", 80)); len([]rune(s)) != 60 {
		t.Errorf("a long state is %d letters", len([]rune(s)))
	}
	// An attribute of another shape than usual is not the end of the reading.
	f, url := newFake(t)
	f.of("light.living_room")["attributes"] = m{"friendly_name": 7, "device_class": []int{1}, "entity_id": "x", "current_temperature": "warm"}
	if got := rows(read(t, on(url, viewEntities, "light.living_room")))[0]; !strings.Contains(got, "light.living_room @Living room | light_on") {
		t.Errorf("odd attributes: %s", got)
	}
}

func TestByRoom(t *testing.T) {
	f, url := newFake(t)
	v := read(t, on(url, viewRooms))
	same(t, "nobody chose", rows(v), []string{
		"ok Hallway / Front door | open_state",
		// Its owner said which sensor is its temperature.
		"off Kitchen (19 °C) / Kitchen window | closed", "off Kitchen / Kitchen light | light_off", "ok Kitchen / Kitchen temperature | 22.1 °C",
		"ok Living room (21.3 °C) / Living room light | light_on",
		"warn Outside / Station temperature | unavailable",
		"off no_room / Garage door | closed", "warn no_room / Garden gate | unavailable", "off no_room / Attic temperature | unknown"})
	if figures(v) != "sensor.kitchen_probe=19 sensor.living_temperature=21.3" || v.KPIs[0].Label != "Kitchen" {
		t.Errorf("figures: %s, %s", figures(v), v.KPIs[0].Label)
	}
	c := on(url, viewRooms, "sensor.power", "light.living_room", "sensor.kitchen_probe", "light.kitchen")
	c.Show = map[string]bool{"room_temp": false}
	same(t, "chosen", rows(read(t, c)), []string{"ok Living room / Living room light | light_on",
		"ok Kitchen / Kitchen probe | 19 °C", "off Kitchen / Kitchen light | light_off", "ok no_room / Solar power | 1312 W"})

	// What is in front lets no WebSocket through: there are still the entities, and it is not tried at each reading.
	f.deaf = true
	url2 := httptest.NewServer(f)
	defer url2.Close()
	before := f.times("/api/websocket")
	v = read(t, on(url2.URL, viewRooms, "light.kitchen"))
	read(t, on(url2.URL, viewHome))
	if got := rows(v); got[0] != "off no_room / Kitchen light | light_off" || foot(v) != "warn no_rooms" {
		t.Errorf("without rooms: %v; %s", got, foot(v))
	}
	if n := f.times("/api/websocket") - before; n != 1 {
		t.Errorf("the rooms were asked for %d times", n)
	}
}

func TestAlerts(t *testing.T) {
	f, url := newFake(t)
	f.of("binary_sensor.leak")["state"] = "on"
	f.of("binary_sensor.raid")["state"] = "on"
	v := read(t, on(url, viewAlerts))
	same(t, "alerts", rows(v), []string{
		"bad Leak @Kitchen | detected | since 9h0m0s",
		"warn RAID | detected | since 0s",
		"warn Garden gate | unavailable | since 7h0m0s",
		// Everything a device measures is one line.
		"warn Weather station @Outside | unavailable | since 6h0m0s",
		"warn Front door battery @Hallway | 9 %", "warn Remote battery | low",
		"off Home Assistant Core Update | 2027.1.0"})
	if figures(v) != "silent=2 battery=2 updates=1" || v.KPIs[0].Tone != "accent" || foot(v) != "warn Leak: Kitchen" {
		t.Errorf("%s; %s", figures(v), foot(v))
	}
	c := on(url, viewAlerts)
	c.Show = map[string]bool{"silent": false, "battery": false, "updates": false}
	if v = read(t, c); len(v.KPIs) != 0 || len(v.Rows) != 2 {
		t.Errorf("with them turned off: %s %v", figures(v), rows(v))
	}
}

func TestChart(t *testing.T) {
	f, url := newFake(t)
	start := noon.Add(-24 * hour)
	f.history["sensor.living_temperature"] = []m{{"state": "20", "last_changed": start.Add(-hour).Format(time.RFC3339)}, {"state": "24", "last_changed": start.Add(18 * hour).Format(time.RFC3339)}}
	f.history["sensor.out_temperature"] = []m{{"state": "5.5", "last_changed": start.Add(2 * hour).Format(time.RFC3339)}, {"state": "unavailable", "last_changed": start.Add(12 * hour).Format(time.RFC3339)}}
	v := read(t, on(url, viewChart, "light.kitchen", "sensor.living_temperature", "sensor.power", "sensor.out_temperature", "sensor.washer"))
	c := v.Charts[0]
	if len(c.Times) != 97 || c.Times[96] != noon.UnixMilli() || c.Times[0] != start.UnixMilli() || !c.Fit || c.Kind != "lines" || c.Title != labelDay {
		t.Fatalf("the chart: %d moments, %s %s", len(c.Times), c.Kind, c.Title)
	}
	if len(c.Series) != 2 || c.Series[0].Label != "Living room temperature" || c.Series[1].Label != "Station temperature" || c.Series[1].Tone != "temp" {
		t.Fatalf("a line of watts among the degrees: %+v", c.Series)
	}
	p, q := c.Series[0].Points, c.Series[1].Points
	if number(p[0], 0) != "20" || number(p[71], 0) != "20" || number(p[72], 0) != "24" || number(p[96], 0) != "24" {
		t.Errorf("the living room: %s %s %s %s", number(p[0], 0), number(p[71], 0), number(p[72], 0), number(p[96], 0))
	}
	// A gap before it was there and since it does not answer.
	if q[7] != nil || number(q[8], 1) != "5.5" || number(q[47], 1) != "5.5" || q[48] != nil || q[96] != nil {
		t.Errorf("outside: %v", q)
	}
	if got := figures(v); got != "sensor.living_temperature=21.3 sensor.power=1312 sensor.out_temperature=—" {
		t.Errorf("figures: %s", got)
	}
	// The mean is by time: 18 hours at 20 and 6 at 24.
	if r := v.Table.Rows[0]; number(r.Values[0], 1) != "20.0" || number(r.Values[1], 1) != "21.0" || number(r.Values[2], 1) != "24.0" || r.Decimals != 1 {
		t.Errorf("the table: %+v", r)
	}
	if r := v.Table.Rows[1]; r.Label != "Solar power" || r.Values[0] != nil {
		t.Errorf("nothing is known of its past: %+v", r)
	}
	if foot(v) != "warn silent: 1" {
		t.Errorf("foot: %s", foot(v))
	}
	c2 := on(url, viewChart, "sensor.living_temperature")
	c2.Show = map[string]bool{"now": false, "table": false}
	if v := read(t, c2); len(v.KPIs) != 0 || v.Table != nil {
		t.Errorf("with them turned off: %+v", v)
	}
	if v := read(t, on(url, viewChart, "light.kitchen")); foot(v) != "warn no_figures" || v.Charts != nil {
		t.Errorf("only a light chosen: %s", foot(v))
	}
	f.states = f.states[:1]
	if v := read(t, on(url, viewChart)); foot(v) != "warn no_sensors" {
		t.Errorf("a house without sensors: %s", foot(v))
	}
}

func TestAWeekIsReadByTheHour(t *testing.T) {
	f, url := newFake(t)
	start := noon.Add(-168 * hour)
	hours := func(n int, mean float64) m {
		return m{"start": start.Add(time.Duration(n) * hour).UnixMilli(), "mean": mean, "min": mean - 2, "max": mean + 3}
	}
	f.hourly["sensor.living_temperature"] = []m{hours(0, 20), hours(1, 22), hours(167, 24), hours(-9, 90), hours(168, 90)}
	f.hourly["sensor.power"] = []m{{"start": start.UnixMilli(), "mean": nil, "min": nil, "max": nil}}
	f.history["sensor.kitchen_probe"] = []m{{"state": "19", "last_changed": start.Format(time.RFC3339)}}
	c := on(url, viewChart, "sensor.living_temperature", "sensor.kitchen_probe", "sensor.power")
	c.Values["span"] = "168"
	v := read(t, c)
	p := v.Charts[0].Series[0].Points
	if len(p) != 169 || p[0] != nil || number(p[1], 0) != "20" || number(p[2], 0) != "22" || p[3] != nil || number(p[168], 0) != "24" {
		t.Errorf("the week: %d, %v", len(p), p[:4])
	}
	if r := v.Table.Rows[0].Values; number(r[0], 0) != "18" || number(r[1], 0) != "22" || number(r[2], 0) != "27" {
		t.Errorf("the table: %s %s %s", number(r[0], 0), number(r[1], 0), number(r[2], 0))
	}
	// What has no hourly mean is read change by change.
	if p := v.Charts[0].Series[1].Points; number(p[0], 0) != "19" || number(p[168], 0) != "19" {
		t.Errorf("the one without: %v", p[:3])
	}
	// The past does not change: it is not asked for again at each reading.
	n := f.times("/api/history")
	read(t, c)
	if f.times("/api/history") != n {
		t.Error("the past was read twice")
	}
}

func TestAgenda(t *testing.T) {
	f, url := newFake(t)
	f.names = []m{{"entity_id": "calendar.family", "name": "Family"}, {"entity_id": "calendar.bins", "name": "Bins"}, {"entity_id": "calendar.away", "name": "Away"}}
	timed := func(name string, from, long time.Duration) m {
		return m{"summary": name, "start": m{"dateTime": noon.Add(from).Format(time.RFC3339)}, "end": m{"dateTime": noon.Add(from + long).Format(time.RFC3339)}}
	}
	f.calendar["calendar.family"] = []m{timed("Dentist", 23*hour, hour), timed("Dinner", 8*hour, hour), timed("Lunch", -hour, 2*hour), timed("Breakfast", -3*hour, hour),
		{"summary": "Trip", "start": m{"date": "2026-12-29"}, "end": m{"date": "2026-12-31"}}, {"summary": "Broken", "start": m{}}}
	f.calendar["calendar.bins"] = []m{timed("  ", 9*hour, hour)}
	v := read(t, on(url, viewAgenda))
	// Midnight is Madrid's, an hour before the server's own.
	ms := func(d time.Duration) string { return fmt.Sprint(noon.Add(d).UnixMilli()) }
	same(t, "agenda", rows(v), []string{
		"ok Lunch @Family | " + ms(-hour) + " | widget.service.now",
		"ok Dinner @Family | " + ms(8*hour) + " | " + ms(8*hour),
		"ok Bins @Bins | " + ms(9*hour) + " | " + ms(9*hour),
		"off Trip @Family | " + ms(24*hour) + " | " + ms(12*hour),
		"off Dentist @Family | " + ms(23*hour) + " | " + ms(23*hour)})
	if v.Rows[3].Values[0].Kind != services.KindDay || v.Rows[1].Values[0].Kind != services.KindMoment {
		t.Errorf("a whole day: %+v", v.Rows[3])
	}
	if figures(v) != "today=3 week=5 next="+ms(8*hour) || foot(v) != "warn calendars_away: 1" {
		t.Errorf("%s; %s", figures(v), foot(v))
	}
	c := on(url, viewAgenda, "light.kitchen", "calendar.bins")
	c.Values["entities"] = strings.TrimSuffix(c.Values["entities"], "}") + `,"names":{"calendar.bins":"Rubbish"}}`
	if v = read(t, c); len(v.Rows) != 1 || v.Rows[0].After != "Rubbish" || foot(v) != "ok calendars: 1" {
		t.Errorf("one calendar chosen: %v; %s", rows(v), foot(v))
	}
	if _, err := (adapter{}).Read(context.Background(), on(url, viewAgenda, "calendar.away")); !errors.Is(err, services.ErrUnreachable) {
		t.Errorf("none answers: %v", err)
	}
	f.names = nil
	if v = read(t, on(url, viewAgenda)); foot(v) != "warn no_calendars" || v.Rows == nil {
		t.Errorf("no calendars: %s", foot(v))
	}
}

// Who is at home, and whether it is locked, is not for whoever a dashboard is
// shared with, unless its owner says so.
func TestAGuestIsNotToldWhoIsHome(t *testing.T) {
	f, url := newFake(t)
	f.of("lock.front")["state"] = "jammed"
	f.add("group.family", "home", 0, named("Everybody"))
	f.add("zone.home", "1", 0, named("Home zone"))
	private := []string{"Ana", "Luis", "Front lock", "House alarm", "Hall presence", "Everybody", "Home zone", "lock.gone", "people"}
	ids := []string{"person.ana", "lock.front", "alarm_control_panel.house", "device_tracker.phone", "binary_sensor.presence", "group.family", "zone.home", "lock.gone", "light.kitchen"}
	for _, view := range []string{viewHome, viewEntities, viewRooms, viewAlerts} {
		c := on(url, view, ids...)
		c.Guest = true
		b, _ := json.Marshal(read(t, c))
		for _, word := range private {
			if strings.Contains(string(b), word) {
				t.Errorf("%s: a guest is told of %q: %s", view, word, b)
			}
		}
		if !strings.Contains(string(b), "Kitchen light") && (view == viewEntities || view == viewRooms) {
			t.Errorf("%s: a guest is not told the rest: %s", view, b)
		}
		c.Show = map[string]bool{"guests": true}
		if b, _ = json.Marshal(read(t, c)); !strings.Contains(string(b), "Front lock") {
			t.Errorf("%s: its owner said yes, and it is not there: %s", view, b)
		}
		c.Show, c.Guest = nil, false
		if b, _ = json.Marshal(read(t, c)); !strings.Contains(string(b), "Front lock") {
			t.Errorf("%s: its owner is not told: %s", view, b)
		}
	}
}

func TestChoices(t *testing.T) {
	_, url := newFake(t)
	all, err := adapter{}.Choices(context.Background(), on(url, viewHome, "light.kitchen"))
	if err != nil {
		t.Fatal(err)
	}
	list := all["entities"]
	var got []string
	for _, c := range list {
		got = append(got, c.Label+" @"+c.Note+" "+said(*c.Says))
	}
	same(t, "the first", got[:3], []string{"All lights @ light_on", "Kitchen light @Kitchen light_off", "Living room light @Living room light_on"})
	// The settings of the devices and what is hidden are there, at the end.
	if !slices.Contains(got[len(got)-6:], "Router LED @ light_on") || slices.ContainsFunc(list, func(c services.Choice) bool { return strings.HasPrefix(c.Value, "button.") }) {
		t.Errorf("the last: %v", got[len(got)-6:])
	}
}

func TestStates(t *testing.T) {
	_, url := newFake(t)
	fail := func(c services.Config) error {
		_, err := adapter{}.Read(context.Background(), c)
		return err
	}
	if err := fail(services.Config{URL: url}); !errors.Is(err, services.ErrAuthRequired) {
		t.Errorf("no token: %v", err)
	}
	if err := fail(services.Config{URL: url, Secrets: map[string]string{"key": "a\nb"}}); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a token of two lines: %v", err)
	}
	f, url := newFake(t)
	for state, want := range map[string]error{"NOT_RUNNING": services.ErrStarting, "STARTING": services.ErrStarting, "": services.ErrUnsupported} {
		f.state = state
		if err := fail(on(url, "")); !errors.Is(err, want) {
			t.Errorf("%q: %v", state, err)
		}
	}
	f.state = "RUNNING"
	for status, want := range map[int]error{500: services.ErrUnreachable, 429: services.ErrUnreachable, 404: services.ErrUnsupported} {
		f.status = status
		if err := fail(on(url, "")); !errors.Is(err, want) {
			t.Errorf("%d: %v", status, err)
		}
	}
	f.status = 0
	if err := (adapter{}).Act(context.Background(), on(url, ""), "light.turn_on", ""); !errors.Is(err, services.ErrUnsupported) {
		t.Errorf("it did something: %v", err)
	}
	if _, ok := services.Get("homeassistant"); !ok {
		t.Error("it is not registered")
	}
}

// Each wrong attempt is a warning in Home Assistant, and may ban this server.
func TestARefusedTokenIsNotTriedAgainAndAgain(t *testing.T) {
	f, url := newFake(t)
	c := on(url, "")
	c.Secrets["key"] = "wrong"
	for range 3 {
		if _, err := (adapter{}).Read(context.Background(), c); !errors.Is(err, services.ErrAuthRejected) {
			t.Fatalf("a wrong token: %v", err)
		}
	}
	if n := f.times("/api/"); n != 1 {
		t.Errorf("it was tried %d times", n)
	}
	read(t, on(url, "")) // another token has nothing to do with it
}

func TestEveryTextIsTranslated(t *testing.T) {
	keys := servicetest.Keys(adapter{}.Schema())
	for _, file := range []string{"homeassistant.go", "controls.go", "house.go", "views.go", "past.go"} {
		src, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, x := range regexp.MustCompile(`\bk\("(\w+)"\)`).FindAllStringSubmatch(string(src), -1) {
			keys = append(keys, k(x[1]))
		}
	}
	for _, w := range words {
		keys = append(keys, k(w.key))
	}
	for _, class := range append([]string{"lock", "plug", "battery", "", "motion"}, openings...) {
		x := thing{}
		x.Attributes.Class = class
		yes, no := x.pair()
		keys = append(keys, k(yes), k(no))
	}
	keys = append(keys, k("no_sensors"), k("no_figures"))
	servicetest.CheckLocales(t, "../../../../web/public/locales", keys)
}

func TestATokenTurnedDownOverTheWebSocketIsSaidSo(t *testing.T) {
	_, url := newFake(t)
	if _, err := (conn{url, "another"}).ask(context.Background(), m{"type": "config/area_registry/list"}); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("said: %v", err)
	}
}

// What an account with the reach of the local network read is not for one without it.
func TestWhatIsKeptIsNotForAnotherReach(t *testing.T) {
	cn := conn{"http://192.168.1.8:8123", t.Name()}
	n := 0
	read := func() (int, error) { n++; return n, nil }
	for _, c := range []struct {
		ctx  context.Context
		want int
	}{{context.Background(), 1}, {context.Background(), 1}, {util.InternetOnly(context.Background()), 2}, {context.Background(), 1}} {
		if v, err := remember(c.ctx, cn, keepPast, "x", read); err != nil || v != c.want {
			t.Errorf("%d, %v; want %d", v, err, c.want)
		}
	}
}

func TestWhatIsDangerousHasOneLine(t *testing.T) {
	f, url := newFake(t)
	f.of("lock.front")["state"] = "jammed"
	lines := func(show map[string]bool) (n int) {
		for _, r := range read(t, conf(url, nil, show)).Rows {
			if r.Name == "Front lock" {
				n++
			}
		}
		return n
	}
	if n := lines(nil); n != 1 {
		t.Errorf("a jammed lock has %d lines", n)
	}
	if n := lines(map[string]bool{"l_danger": false}); n != 0 {
		t.Errorf("with the dangers off, %d", n)
	}
}

func TestAFigureIsWrittenAsHomeAssistantWritesIt(t *testing.T) {
	f, url := newFake(t)
	f.in("sensor.power", "", "", m{"dp": 0})
	f.history["sensor.power"] = []m{{"state": "704.8", "last_changed": at(2 * hour)}, {"state": "1312.4", "last_changed": at(hour)}}
	f.history["sensor.kitchen_probe"] = []m{{"state": "18.7", "last_changed": at(2 * hour)}, {"state": "19", "last_changed": at(hour)}}
	v := read(t, on(url, viewChart, "sensor.power", "sensor.kitchen_probe"))
	for i, want := range []int{0, 1} {
		if v.KPIs[i].Decimals != want || v.Table.Rows[i].Decimals != want {
			t.Errorf("%s: %d and %d decimals, want %d", v.KPIs[i].Label, v.KPIs[i].Decimals, v.Table.Rows[i].Decimals, want)
		}
	}
}

// A meter has an hourly sum and no mean: its week is read change by change.
func TestAMeterHasNoHourlyMean(t *testing.T) {
	f, url := newFake(t)
	f.hourly["sensor.power"] = []m{{"start": noon.Add(-3 * hour).UnixMilli(), "mean": nil, "min": nil, "max": nil}}
	f.history["sensor.power"] = []m{{"state": "10", "last_changed": at(200 * hour)}, {"state": "20", "last_changed": at(hour)}}
	c := on(url, viewChart, "sensor.power")
	c.Values["span"] = "168"
	if r := read(t, c).Table.Rows[0].Values; number(r[0], 0) != "10" || number(r[2], 0) != "20" {
		t.Errorf("%v", r)
	}
}
