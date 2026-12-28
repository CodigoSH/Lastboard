package homeassistant

import (
	"cmp"
	"context"
	"encoding/json"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

/* ---------------------------------------------------------------- the rooms */

type room struct {
	ID   string `json:"area_id"`
	Name string `json:"name"`
	// The sensor its owner says is its temperature.
	Temperature string `json:"temperature_entity_id"`
}

// entry is what the registry knows of an entity.
type entry struct {
	ID       string `json:"ei"`
	Room     string `json:"ai"`
	Platform string `json:"pl"` // the integration it is of
	Device   string `json:"di"`
	Category *int   `json:"ec"` // its settings and its diagnostics
	Hidden   bool   `json:"hb"`
	Decimals *int   `json:"dp"`
}

type device struct {
	ID    string `json:"id"`
	Room  string `json:"area_id"`
	Name  string `json:"name"`
	Given string `json:"name_by_user"`
}

// house is what is where.
type house struct {
	known   bool // Home Assistant said it
	rooms   []room
	entries map[string]entry
	devices map[string]device
	// The devices with something that opens, closes or locks.
	guarded map[string]bool
}

func (cn conn) readHouse(ctx context.Context) (house, error) {
	said, err := cn.ask(ctx, map[string]any{"type": "config/area_registry/list"},
		map[string]any{"type": "config/entity_registry/list_for_display"}, map[string]any{"type": "config/device_registry/list"})
	if err != nil {
		return house{}, err
	}
	h := house{known: true, entries: map[string]entry{}, devices: map[string]device{}, guarded: map[string]bool{}}
	var entities struct{ Entities []entry }
	var devices []device
	for i, into := range []any{&h.rooms, &entities, &devices} {
		if said[i] == nil || json.Unmarshal(said[i], into) != nil {
			return house{}, services.ErrUnsupported
		}
	}
	for _, e := range entities.Entities {
		h.entries[e.ID] = e
		if d, _, _ := strings.Cut(e.ID, "."); e.Device != "" && slices.Contains(guards, d) {
			h.guarded[e.Device] = true
		}
	}
	for _, d := range devices {
		h.devices[d.ID] = d
	}
	return h, nil
}

func (h house) room(id string) (room, bool) {
	i := slices.IndexFunc(h.rooms, func(r room) bool { return r.ID == id })
	if i < 0 {
		return room{}, false
	}
	return h.rooms[i], true
}

/* --------------------------------------------------------------- the things */

// thing is one entity as it is now. The attributes are whatever each integration
// put there, so each is looked at before it is believed.
type thing struct {
	ID         string `json:"entity_id"`
	State      string `json:"state"`
	Changed    string `json:"last_changed"`
	Attributes struct {
		Name    any `json:"friendly_name"`
		Unit    any `json:"unit_of_measurement"`
		Class   any `json:"device_class"`
		Counts  any `json:"state_class"`
		Members any `json:"entity_id"`
		Current any `json:"current_temperature"`
		Target  any `json:"temperature"`
		Latest  any `json:"latest_version"`
	} `json:"attributes"`

	name string
	room room
	reg  entry
	gone bool   // chosen, and no longer there
	deg  string // the unit of the house's temperatures
}

func text(v any) string {
	s, _ := v.(string)
	return s
}

func (t *thing) domain() string {
	d, _, _ := strings.Cut(t.ID, ".")
	return d
}
func (t *thing) class() string { return text(t.Attributes.Class) }
func (t *thing) unit() string  { return text(t.Attributes.Unit) }

// group: it stands for others, which are there too.
func (t *thing) group() bool {
	list, ok := t.Attributes.Members.([]any)
	return ok && len(list) > 0
}

// plain: something of the house, and not a setting or a diagnostic of a device,
// nor something its owner put out of sight.
func (t *thing) plain() bool { return !t.reg.Hidden && t.reg.Category == nil }

func (t *thing) silent() bool { return t.State == "unavailable" }

func (t *thing) is(domain string, classes ...string) bool {
	return t.domain() == domain && (len(classes) == 0 || slices.Contains(classes, t.class()))
}

// number is what it measures, when it measures something.
func (t *thing) number() (float64, bool) {
	if t.unit() == "" && text(t.Attributes.Counts) == "" {
		return 0, false
	}
	return figure(t.State)
}

func figure(s string) (float64, bool) {
	v, err := strconv.ParseFloat(s, 64)
	return v, err == nil && !math.IsNaN(v) && !math.IsInf(v, 0)
}

// decimals is how many it is written with: what Home Assistant uses for it, or as
// many as it came with, one at most, so nobody reads "21.3482".
func (t *thing) decimals() int {
	if d := t.reg.Decimals; d != nil && *d >= 0 {
		return min(*d, 4)
	}
	_, after, _ := strings.Cut(t.State, ".")
	most := 1
	if v, ok := figure(t.State); ok && math.Abs(v) < 1 {
		most = 2
	}
	return min(len(strings.TrimRight(after, "0")), most)
}

func (t *thing) at() (time.Time, bool) {
	at, err := time.Parse(time.RFC3339, t.Changed)
	return at, err == nil
}

// Openings and what is dangerous, by class.
var (
	openings    = []string{"door", "garage_door", "window", "opening"}
	openCovers  = []string{"door", "garage", "gate", "window"}
	dangers     = []string{"moisture", "smoke", "gas", "carbon_monoxide", "safety"}
	whereabouts = []string{"motion", "occupancy", "presence", "lock"}
)

func (t *thing) open() bool {
	return (t.is("binary_sensor", openings...) && t.State == "on") ||
		(t.is("cover", openCovers...) && t.State != "closed" && !t.unsaid())
}

func (t *thing) danger() bool {
	return (t.is("binary_sensor", dangers...) && t.State == "on") ||
		(t.is("alarm_control_panel") && t.State == "triggered") || (t.is("lock") && t.State == "jammed")
}

func (t *thing) unsaid() bool {
	return t.State == "unavailable" || t.State == "unknown" || t.State == ""
}

// personal: it says who is at home, or whether the house is locked.
func (t *thing) personal() bool {
	switch t.domain() {
	case "person", "device_tracker", "zone", "lock", "alarm_control_panel":
		return true
	}
	return t.is("binary_sensor", whereabouts...) || t.State == "home" || t.State == "not_home" ||
		// What is gone does not say what it was.
		t.gone
}

/* ----------------------------------------------------------- reading it all */

// read brings the entities, each with its room. Without the rooms there are still
// the entities.
func (r *reading) read(ctx context.Context) error {
	if err := r.get(ctx, "/api/states", nil, &r.things); err != nil {
		return err
	}
	// Something in front that does not let a WebSocket through never will: that there
	// are no rooms is kept too, for less.
	r.house, _ = remember(ctx, r.conn, keepPast, "house", func() (house, error) {
		h, err := remember(ctx, r.conn, keepRooms, "house", func() (house, error) { return r.readHouse(ctx) })
		if err != nil && ctx.Err() == nil {
			return house{}, nil
		}
		return h, err
	})
	guarded := r.c.Guest && !r.shows("guests")
	r.byID = make(map[string]*thing, len(r.things))
	r.things = slices.DeleteFunc(r.things, func(t *thing) bool {
		if t == nil || t.ID == "" {
			return true
		}
		t.reg, t.deg = r.house.entries[t.ID], cmp.Or(r.info.Units.Temperature, "°")
		t.room, _ = r.house.room(cmp.Or(t.reg.Room, r.house.devices[t.reg.Device].Room))
		t.name = cmp.Or(strings.TrimSpace(text(t.Attributes.Name)), t.ID)
		// Nothing past here knows of what a guest is not to be told.
		if guarded && t.personal() {
			return true
		}
		r.byID[t.ID] = t
		return false
	})
	return nil
}

// maxRows is the most things one tile lists.
const maxRows = 200

// chosen is what the widget is about, as its owner chose, named and ordered it.
func (r *reading) chosen() []*thing {
	var p services.Picked
	_ = json.Unmarshal([]byte(r.c.Values["entities"]), &p)
	guarded := r.c.Guest && !r.shows("guests")
	var out []*thing
	for _, id := range p.Order {
		t := r.byID[id]
		if t == nil {
			if guarded {
				continue
			}
			t = &thing{ID: id, State: "unavailable", name: id, gone: true}
		}
		if name := p.Names[id]; name != "" {
			named := *t
			named.name = name
			t = &named
		}
		if out = append(out, t); len(out) == maxRows {
			break
		}
	}
	return out
}

// usual is what a house is mostly looked at for, when nobody has chosen.
func (r *reading) usual() []*thing {
	rank := func(t *thing) int {
		switch {
		case t.group() || !t.plain():
			return 0
		case t.is("binary_sensor", openings...), t.is("cover", openCovers...):
			return 1
		case t.is("light"):
			return 2
		case t.is("sensor", "temperature"):
			return 3
		}
		return 0
	}
	var out []*thing
	for _, t := range r.things {
		if rank(t) > 0 {
			out = append(out, t)
		}
	}
	slices.SortStableFunc(out, func(a, b *thing) int {
		return cmp.Or(rank(a)-rank(b), strings.Compare(strings.ToLower(a.name), strings.ToLower(b.name)))
	})
	return out[:min(len(out), maxRows)]
}

/* --------------------------------------------------------------- what it says */

// Tones of a row.
const (
	fine, warn, bad, off = "ok", "warn", "bad", "off"
)

// words is what a state is called, and how a thing in it stands. What is not here
// is said as Home Assistant says it.
var words = map[string]struct{ key, tone string }{
	"on": {"on", fine}, "off": {"off", off},
	"open": {"open_state", fine}, "opening": {"opening", fine}, "closing": {"closing", fine}, "closed": {"closed", off},
	"unlocked": {"unlocked", fine}, "unlocking": {"unlocked", fine}, "locked": {"locked", off}, "locking": {"locked", off}, "jammed": {"jammed", bad},
	"home": {"home", fine}, "not_home": {"away", off},
	"armed_home": {"armed", fine}, "armed_away": {"armed", fine}, "armed_night": {"armed", fine}, "armed_vacation": {"armed", fine}, "armed_custom_bypass": {"armed", fine},
	"arming": {"arming", fine}, "pending": {"arming", fine}, "disarmed": {"disarmed", off}, "triggered": {"triggered", bad},
	"cleaning": {"cleaning", fine}, "mowing": {"mowing", fine}, "docked": {"docked", off}, "returning": {"returning", fine}, "error": {"error", bad},
	"playing": {"playing", fine}, "paused": {"paused", off}, "idle": {"idle", off}, "standby": {"idle", off},
	"unavailable": {"unavailable", warn}, "unknown": {"unknown", off}, "": {"unknown", off},
}

// pair is what on and off mean for a class of sensor.
func (t *thing) pair() (on, off string) {
	switch c := t.class(); {
	case slices.Contains(openings, c):
		return "open_state", "closed"
	case c == "lock":
		return "unlocked", "locked"
	case c == "connectivity" || c == "plug":
		return "connected", "disconnected"
	case c == "battery":
		return "low", "normal"
	case c == "" || c == "light" || c == "power" || c == "running" || c == "battery_charging" || c == "update":
		return "on", "off"
	}
	return "detected", "clear"
}

// says is what a thing says now, and its tone.
func (t *thing) says() (services.RowValue, string) {
	v := services.RowValue{Title: k("state")}
	word := func(key, tone string) (services.RowValue, string) {
		v.Text, v.Bad = k(key), tone == bad
		return v, tone
	}
	if t.is("scene") && !t.silent() {
		// What it says is when it was last launched, and nothing when it never was.
		v.Title = k("since")
		if at, err := time.Parse(time.RFC3339, t.State); err == nil {
			v.Value, v.Kind = ms(at), services.KindSince
		} else {
			v.Text = " "
		}
		return v, off
	}
	if t.unsaid() {
		w := words[t.State]
		return word(w.key, w.tone)
	}
	switch t.domain() {
	case "binary_sensor":
		yes, no := t.pair()
		if t.State != "on" {
			return word(no, off)
		}
		switch {
		case t.danger():
			return word(yes, bad)
		case t.class() == "battery" || t.class() == "problem":
			return word(yes, warn)
		}
		return word(yes, fine)
	case "light":
		if t.State == "on" {
			return word("light_on", fine)
		}
		return word("light_off", off)
	case "climate", "water_heater":
		tone := fine
		if t.State == "off" {
			tone = off
		}
		if now, ok := t.Attributes.Current.(float64); ok {
			v.Value, v.Unit, v.Decimals = services.Num(now), t.deg, tenths(now)
			if to, ok := t.Attributes.Target.(float64); ok && tone == fine {
				v.To, v.Decimals = &to, max(v.Decimals, tenths(to))
			}
			return v, tone
		}
	case "weather":
		if now, ok := t.Attributes.Target.(float64); ok {
			v.Value, v.Unit, v.Decimals = services.Num(now), t.deg, tenths(now)
			return v, fine
		}
	case "sensor":
		if t.class() == "timestamp" {
			if at, err := time.Parse(time.RFC3339, t.State); err == nil {
				v.Value, v.Kind = ms(at), services.KindMoment
				return v, fine
			}
		}
	}
	if n, ok := t.number(); ok {
		v.Value, v.Unit, v.Decimals = &n, t.unit(), t.decimals()
		return v, fine
	}
	if w, ok := words[t.State]; ok {
		return word(w.key, w.tone)
	}
	v.Text = clip(strings.ReplaceAll(t.State, "_", " "))
	return v, fine
}

// tenths is the decimals a temperature needs.
func tenths(v float64) int {
	if v == math.Trunc(v) {
		return 0
	}
	return 1
}

// clip keeps a text its integration wrote from filling the tile.
func clip(s string) string {
	if r := []rune(s); len(r) > 60 {
		return string(r[:59]) + "…"
	}
	return s
}

func ms(t time.Time) *float64 { return services.Num(float64(t.UnixMilli())) }

// row is a thing as a list says it.
func (r *reading) row(t *thing) services.Row {
	v, tone := t.says()
	out := services.Row{Name: t.name, Tone: tone, Act: r.offers(t), Values: []services.RowValue{v}}
	if r.shows("room") {
		out.After = t.room.Name
	}
	if t.is("scene") && !t.silent() {
		// Since when is all it says, and it goes where the others say theirs.
		out.Values = []services.RowValue{{Title: k("state"), Text: " "}}
		if r.shows("since") {
			out.Values = append(out.Values, v)
		}
	} else if r.shows("since") {
		since := services.RowValue{Title: k("since"), Text: " "}
		// How long a figure has been what it is says nothing: it is always just now.
		if at, ok := t.at(); ok && v.Value == nil {
			since.Text, since.Value, since.Kind = "", ms(at), services.KindSince
		}
		out.Values = append(out.Values, since)
	}
	return out
}

/* -------------------------------------------------------------- the settings */

// unseen are the kinds of entity that say nothing a tile could show.
var unseen = []string{"button", "input_button", "scene", "event", "tts", "stt", "conversation", "notify", "image", "camera", "ai_task", "assist_satellite", "wake_word", "remote", "update"}

// maxChoices is the most the settings list.
const maxChoices = 5000

func (r *reading) choices() []services.Choice {
	order := []string{"light", "switch", "scene", "binary_sensor", "cover", "climate", "lock", "alarm_control_panel", "person", "sensor"}
	rank := func(t *thing) int {
		n := slices.Index(order, t.domain())
		if n < 0 {
			n = len(order)
		}
		if !t.plain() {
			n += 100
		}
		return n
	}
	list := slices.Clone(r.things)
	list = slices.DeleteFunc(list, func(t *thing) bool { return slices.Contains(unseen, t.domain()) && r.control(t) == "" })
	slices.SortStableFunc(list, func(a, b *thing) int {
		return cmp.Or(rank(a)-rank(b), strings.Compare(strings.ToLower(a.name), strings.ToLower(b.name)))
	})
	out := []services.Choice{}
	for _, t := range list[:min(len(list), maxChoices)] {
		v, _ := t.says()
		if t.is("scene") {
			v = services.RowValue{Text: k("scene")}
		}
		out = append(out, services.Choice{Value: t.ID, Label: t.name, Note: t.room.Name, Says: &v})
	}
	return out
}
