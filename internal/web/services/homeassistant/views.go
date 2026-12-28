package homeassistant

import (
	"cmp"
	"slices"
	"strings"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

/* ---------------------------------------------------------------- the foot */

// foot says what matters most of what the tile is about: something dangerous,
// how many do not answer, or that all of them do.
func (r *reading) foot(about []*thing) {
	silent := 0
	for _, t := range about {
		if t.danger() {
			r.say(services.Status{Tone: warn, Text: where(t)})
			return
		}
		if t.silent() {
			silent++
		}
	}
	if silent > 0 {
		r.say(services.Status{Tone: warn, Facts: []services.Fact{{Label: k("silent"), Value: float64(silent)}}})
		return
	}
	r.say(services.Status{Tone: fine, Text: k("all_answer")})
}

// where is a thing with its room, unless its name already says it.
func where(t *thing) string {
	if t.room.Name == "" || strings.Contains(strings.ToLower(t.name), strings.ToLower(t.room.Name)) {
		return t.name
	}
	return t.name + ": " + t.room.Name
}

/* ------------------------------------------------------------ what there is */

func byName(a, b *thing) int {
	return strings.Compare(strings.ToLower(a.name), strings.ToLower(b.name))
}

func (r *reading) pick(is func(*thing) bool) []*thing {
	var out []*thing
	for _, t := range r.things {
		if is(t) {
			out = append(out, t)
		}
	}
	slices.SortStableFunc(out, byName)
	return out
}

func (r *reading) dangers() []*thing {
	return r.pick(func(t *thing) bool { return !t.reg.Hidden && t.danger() })
}

// silents is what does not answer. A device that is away takes everything it
// measures with it: it is said once, by its own name.
func (r *reading) silents() []*thing {
	var out []*thing
	of := map[string]int{} // by device, where it is in out
	for _, t := range r.pick(func(t *thing) bool {
		return t.silent() && t.plain() && !t.group() && !slices.Contains(unseen, t.domain())
	}) {
		at, again := of[t.reg.Device]
		if t.reg.Device == "" || !again {
			of[t.reg.Device] = len(out)
			out = append(out, t)
			continue
		}
		d := r.house.devices[t.reg.Device]
		if name := cmp.Or(d.Given, d.Name); name != "" {
			whole := *out[at]
			whole.name = name
			out[at] = &whole
		}
	}
	return out
}

// lowBattery is the charge under which a battery is worth a line.
const lowBattery = 20

func (r *reading) batteries() []*thing {
	return r.pick(func(t *thing) bool {
		if t.reg.Hidden {
			return false
		}
		if t.is("sensor", "battery") {
			v, ok := t.number()
			return ok && v < lowBattery
		}
		return t.is("binary_sensor", "battery") && t.State == "on"
	})
}

func count[T any](list []T) *float64 { return services.Num(float64(len(list))) }

/* ----------------------------------------------------------------- summary */

func (r *reading) homeView() {
	lights := r.pick(func(t *thing) bool { return t.is("light") && t.plain() && !t.group() && t.State == "on" })
	open := r.pick(func(t *thing) bool { return t.plain() && !t.group() && t.open() })
	people := r.pick(func(t *thing) bool { return t.is("person") })
	silent := r.silents()

	on := services.KPI{Label: k("lights"), Value: count(lights)}
	if len(lights) > 0 {
		on.Tone = "accent"
	}
	r.kpi("lights", on)
	r.kpi("open", services.KPI{Label: k("open"), Value: count(open)})
	if len(people) > 0 {
		in := r.pick(func(t *thing) bool { return t.is("person") && t.State == "home" })
		r.kpi("people", services.KPI{Label: k("home"), Value: count(in), Of: count(people)})
	}
	if len(silent) > 0 {
		r.kpi("silent", services.KPI{Label: k("silent"), Value: count(silent)})
	}

	dangers := r.dangers()
	r.view.Rows = []services.Row{}
	add := func(option string, list []*thing) {
		if !r.shows(option) {
			return
		}
		for _, t := range list {
			// What is dangerous has had its line, or its owner wants none.
			if len(r.view.Rows) < maxRows && (option == "l_danger" || !t.danger()) {
				r.view.Rows = append(r.view.Rows, r.row(t))
			}
		}
	}
	add("l_danger", dangers)
	add("l_open", open)
	add("l_locks", r.pick(func(t *thing) bool { return t.is("lock") && t.plain() && !t.silent() }))
	add("l_lights", lights)
	add("l_climate", r.pick(func(t *thing) bool { return t.is("climate") && t.plain() && !t.unsaid() && t.State != "off" }))
	add("l_locks", r.pick(func(t *thing) bool { return t.is("alarm_control_panel") && t.plain() && !t.silent() }))
	r.foot(append(dangers, silent...))
}

/* ---------------------------------------------------------------- entities */

// about is what the tile is of: what its owner chose, or what a house is mostly
// looked at for.
func (r *reading) about() (list []*thing, chosen bool) {
	if list = r.chosen(); len(list) > 0 {
		return list, true
	}
	return r.usual(), false
}

// tell has the first two said as figures, for a tile with no room for rows.
func (r *reading) tell(list []*thing) {
	for _, t := range list {
		if len(r.view.KPIs) == 2 {
			return
		}
		// A scene says nothing of the house.
		if t.is("scene") {
			continue
		}
		v, _ := t.says()
		f := services.KPI{Key: t.ID, Label: t.name, Value: v.Value, Unit: v.Unit, Decimals: v.Decimals, Kind: v.Kind, Mini: true}
		if v.Value == nil {
			f.Text = v.Text
		}
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

func (r *reading) entitiesView() {
	list, chosen := r.about()
	r.tell(list)
	r.view.Rows = []services.Row{}
	for _, t := range list {
		r.view.Rows = append(r.view.Rows, r.row(t))
	}
	r.controlsFoot(list, chosen)
}

/* ----------------------------------------------------------------- by room */

// temperature is a room's: of the sensor its owner said, or of the first in it.
func (r *reading) temperature(at room) *thing {
	if t := r.byID[at.Temperature]; t != nil {
		return t
	}
	for _, t := range r.things {
		if t.room.ID == at.ID && t.is("sensor", "temperature") && t.plain() && !t.silent() {
			return t
		}
	}
	return nil
}

func (r *reading) roomsView() {
	list, chosen := r.about()
	in := map[string][]*thing{}
	var order []room
	for _, t := range list {
		if in[t.room.ID] == nil {
			order = append(order, t.room)
		}
		in[t.room.ID] = append(in[t.room.ID], t)
	}
	// As their owner ordered what is in them, or by name; what is in no room, last.
	slices.SortStableFunc(order, func(a, b room) int {
		switch {
		case a.ID == "":
			return 1
		case b.ID == "":
			return -1
		case chosen:
			return 0
		}
		return strings.Compare(strings.ToLower(a.Name), strings.ToLower(b.Name))
	})
	var warm []*thing
	r.view.Rows = []services.Row{}
	for _, at := range order {
		var temp *thing
		if at.ID != "" && r.shows("room_temp") {
			temp = r.temperature(at)
		}
		first := len(r.view.Rows)
		for _, t := range in[at.ID] {
			// Said at the side of the room, there is no need of it again.
			if !chosen && temp != nil && t.ID == temp.ID && len(in[at.ID]) > 1 {
				continue
			}
			v, tone := t.says()
			r.view.Rows = append(r.view.Rows, services.Row{Name: t.name, Tone: tone, Act: r.offers(t), Group: cmp.Or(at.Name, k("no_room")), Values: []services.RowValue{v}})
		}
		if temp != nil {
			v, _ := temp.says()
			r.view.Rows[first].GroupNote = &v
			named := *temp
			named.name = at.Name
			warm = append(warm, &named)
		}
	}
	if len(warm) == 0 {
		warm = list
	}
	r.tell(warm)
	if !r.house.known {
		r.say(services.Status{Tone: warn, Text: k("no_rooms")})
		return
	}
	r.controlsFoot(list, chosen)
}

/* ------------------------------------------------------------------ alerts */

func (r *reading) alertsView() {
	dangers := r.dangers()
	r.view.Rows = []services.Row{}
	put := func(t *thing, v services.RowValue, tone string, since bool) {
		if len(r.view.Rows) == maxRows {
			return
		}
		when := services.RowValue{Title: k("since"), Text: " "}
		if at, ok := t.at(); ok && since {
			when.Text, when.Value, when.Kind = "", ms(at), services.KindSince
		}
		r.view.Rows = append(r.view.Rows, services.Row{Name: t.name, After: t.room.Name, Tone: tone, Values: []services.RowValue{v, when}})
	}
	for _, t := range dangers {
		v, tone := t.says()
		put(t, v, tone, true)
	}
	for _, t := range r.pick(func(t *thing) bool { return !t.reg.Hidden && t.is("binary_sensor", "problem") && t.State == "on" }) {
		v, tone := t.says()
		put(t, v, tone, true)
	}
	// What its owner does not want counted is not listed either.
	var silent []*thing
	if r.shows("silent") {
		silent = r.silents()
		f := services.KPI{Label: k("silent"), Value: count(silent)}
		if len(silent) > 0 {
			f.Tone = "accent"
		}
		r.kpi("silent", f)
		for _, t := range silent {
			v, tone := t.says()
			put(t, v, tone, true)
		}
	}
	if r.shows("battery") {
		low := r.batteries()
		r.kpi("battery", services.KPI{Label: k("battery"), Value: count(low)})
		for _, t := range low {
			v, _ := t.says()
			v.Title = k("battery")
			put(t, v, warn, false)
		}
	}
	if r.shows("updates") {
		news := r.pick(func(t *thing) bool { return t.is("update") && t.State == "on" && !t.reg.Hidden })
		r.kpi("updates", services.KPI{Label: labelUpdates, Value: count(news)})
		for _, t := range news {
			put(t, services.RowValue{Title: k("new_version"), Text: cmp.Or(clip(text(t.Attributes.Latest)), " ")}, off, false)
		}
	}
	if len(r.view.Rows) == 0 {
		r.say(services.Status{Tone: fine, Text: k("nothing_wrong")})
		return
	}
	r.foot(append(dangers, silent...))
}
