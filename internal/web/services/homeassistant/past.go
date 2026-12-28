package homeassistant

import (
	"cmp"
	"context"
	"encoding/json"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

/* ------------------------------------------------------------------- chart */

// maxLines is how many sensors one chart draws and still can be read.
const maxLines = 4

// tones are the colours of the lines, in order.
var tones = [maxLines]string{"accent", "ram", "temp", "rx"}

// past is what a sensor said over a period: a point at each moment of the chart,
// nil where it did not answer, and its lowest, mean and highest.
type past struct {
	points         []*float64
	low, mean, top *float64
}

// measures: it is something with a figure, even while it does not answer.
func (t *thing) measures() bool {
	return !t.gone && slices.Contains([]string{"sensor", "number", "input_number"}, t.domain()) &&
		(t.unit() != "" || text(t.Attributes.Counts) != "")
}

func (r *reading) chartView(ctx context.Context) error {
	list, chosen := r.about()
	list = slices.DeleteFunc(list, func(t *thing) bool { return !t.measures() || (!chosen && t.unsaid()) })
	list = list[:min(len(list), maxLines)]
	if len(list) == 0 {
		key := "no_sensors"
		if chosen {
			key = "no_figures"
		}
		r.say(services.Status{Tone: warn, Text: k(key)})
		return nil
	}
	hours, _ := strconv.Atoi(r.c.Value(r.s, "span"))
	title := map[int]string{6: k("last_6h"), 24: labelDay, 168: labelWeek}[hours]
	if title == "" {
		hours, title = 24, labelDay
	}
	times := grid(r.now, hours)
	ids := make([]string, len(list))
	for i, t := range list {
		ids[i] = t.ID
	}
	what := strings.Join(append([]string{strconv.Itoa(hours), strconv.FormatInt(times[0].Unix(), 10)}, ids...), "|")
	said, err := remember(ctx, r.conn, keepPast, what, func() (map[string]past, error) { return r.readPast(ctx, ids, times) })
	if err != nil {
		return err
	}
	chart := services.Chart{Key: "history", Kind: "lines", Title: title, Fit: true}
	for _, at := range times {
		chart.Times = append(chart.Times, at.UnixMilli())
	}
	table := services.Table{Key: "minmax", Columns: []string{"widget.service.myspeed.min", "widget.service.myspeed.avg", "widget.service.myspeed.max"}}
	for i, t := range list {
		p := said[t.ID]
		f := services.KPI{Label: t.name, Unit: t.unit(), Decimals: t.decimals()}
		if v, ok := t.number(); ok {
			f.Value = &v
		}
		// As many as its lowest and highest need, unless Home Assistant says how many.
		if p.low != nil && t.reg.Decimals == nil {
			f.Decimals = max(f.Decimals, tenths(*p.low), tenths(*p.top))
		}
		if r.shows("now") {
			f.Key = t.ID
			r.view.KPIs = append(r.view.KPIs, f)
		}
		table.Rows = append(table.Rows, services.TableRow{Label: t.name, Unit: f.Unit, Decimals: f.Decimals, Values: []*float64{p.low, p.mean, p.top}})
		// Degrees and watts have no scale in common: the lines are of what the first one measures.
		if f.Unit == list[0].unit() {
			if p.points == nil {
				p.points = make([]*float64, len(times))
			}
			chart.Series = append(chart.Series, services.Series{Label: t.name, Tone: tones[i], Of: t.ID, Unit: f.Unit, Points: p.points})
		}
	}
	r.view.Charts = []services.Chart{chart}
	if r.shows("table") {
		r.view.Table = &table
	}
	r.foot(list)
	return nil
}

// grid is the moments of a chart. The last is the last whole step there was, so
// the chart moves once a step and not at each reading.
func grid(now time.Time, hours int) []time.Time {
	n := 96
	if hours > 96 {
		n = hours
	}
	step := time.Duration(hours) * time.Hour / time.Duration(n)
	last := now.Truncate(step)
	times := make([]time.Time, n+1)
	for i := range times {
		times[i] = last.Add(-time.Duration(n-i) * step)
	}
	return times
}

func stamp(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05Z") }

func (r *reading) readPast(ctx context.Context, ids []string, times []time.Time) (map[string]past, error) {
	out := map[string]past{}
	left := ids
	// A week said change by change can be millions of them. Home Assistant keeps
	// the mean of each hour of what it can.
	if times[1].Sub(times[0]) >= time.Hour {
		if hourly, err := r.hourly(ctx, ids, times); err == nil {
			out = hourly
			left = slices.DeleteFunc(slices.Clone(ids), func(id string) bool { _, ok := hourly[id]; return ok })
		}
	}
	if len(left) == 0 {
		return out, nil
	}
	var lists [][]struct {
		ID      string `json:"entity_id"`
		State   string `json:"state"`
		Changed string `json:"last_changed"`
	}
	if err := r.get(ctx, "/api/history/period/"+stamp(times[0]), url.Values{
		"filter_entity_id": {strings.Join(left, ",")}, "end_time": {stamp(times[len(times)-1])},
		"minimal_response": {""}, "no_attributes": {""}, "significant_changes_only": {"0"},
	}, &lists); err != nil {
		return nil, err
	}
	for _, l := range lists {
		var changes []change
		for _, x := range l {
			at, err := time.Parse(time.RFC3339, x.Changed)
			if err != nil {
				continue
			}
			c := change{at: at}
			if v, ok := figure(x.State); ok {
				c.value = &v
			}
			changes = append(changes, c)
		}
		if len(changes) > 0 {
			out[l[0].ID] = sum(changes, times)
		}
	}
	return out, nil
}

// change is what a sensor said from a moment on; nil, that it did not answer.
type change struct {
	at    time.Time
	value *float64
}

// sum is what those changes make of a chart. The mean counts each figure for as
// long as it lasted: a sensor that speaks when something moves would otherwise
// say more of what moved.
func sum(changes []change, times []time.Time) past {
	p := past{points: make([]*float64, len(times))}
	i := -1
	for n, at := range times {
		for i+1 < len(changes) && !changes[i+1].at.After(at) {
			i++
		}
		if i >= 0 {
			p.points[n] = changes[i].value
		}
	}
	from, end := times[0], times[len(times)-1]
	total, long := 0.0, 0.0
	for n, c := range changes {
		if c.value == nil {
			continue
		}
		if p.low == nil || *c.value < *p.low {
			p.low = c.value
		}
		if p.top == nil || *c.value > *p.top {
			p.top = c.value
		}
		until := end
		if n+1 < len(changes) {
			until = changes[n+1].at
		}
		if c.at.Before(from) {
			c.at = from
		}
		if d := until.Sub(c.at).Seconds(); d > 0 {
			total, long = total+*c.value*d, long+d
		}
	}
	p.mean = p.low
	if long > 0 {
		p.mean = services.Num(total / long)
	}
	return p
}

// hourly is the week of what Home Assistant keeps the hourly mean of.
func (r *reading) hourly(ctx context.Context, ids []string, times []time.Time) (map[string]past, error) {
	said, err := r.ask(ctx, map[string]any{
		"type": "recorder/statistics_during_period", "period": "hour", "statistic_ids": ids, "types": []string{"mean", "min", "max"},
		"start_time": stamp(times[0]), "end_time": stamp(times[len(times)-1]),
	})
	if err != nil {
		return nil, err
	}
	var by map[string][]struct {
		Start          float64
		Mean, Min, Max *float64
	}
	if said[0] == nil || json.Unmarshal(said[0], &by) != nil {
		return nil, services.ErrUnsupported
	}
	out := map[string]past{}
	for id, hours := range by {
		p := past{points: make([]*float64, len(times))}
		total, n := 0.0, 0.0
		for _, h := range hours {
			// The mean of an hour is known at the end of it.
			at := int(math.Round((h.Start-float64(times[0].UnixMilli()))/3600e3)) + 1
			if h.Mean == nil || h.Min == nil || h.Max == nil || at < 0 || at >= len(times) {
				continue
			}
			p.points[at] = h.Mean
			total, n = total+*h.Mean, n+1
			if p.low == nil || *h.Min < *p.low {
				p.low = h.Min
			}
			if p.top == nil || *h.Max > *p.top {
				p.top = h.Max
			}
		}
		// One that only counts (a meter) has no mean, and is read as the others.
		if n > 0 {
			p.mean = services.Num(total / n)
			out[id] = p
		}
	}
	return out, nil
}

/* ------------------------------------------------------------------ agenda */

type calendar struct {
	ID   string `json:"entity_id"`
	Name string `json:"name"`
}

// moment is when something starts or ends: a time, or a whole day.
type moment struct {
	Time string `json:"dateTime"`
	Date string `json:"date"`
}

func (m moment) at(zone *time.Location) (at time.Time, day, ok bool) {
	if m.Time != "" {
		at, err := time.Parse(time.RFC3339, m.Time)
		return at.In(zone), false, err == nil
	}
	at, err := time.ParseInLocation(time.DateOnly, m.Date, zone)
	return at, true, err == nil
}

type event struct {
	Start   moment `json:"start"`
	End     moment `json:"end"`
	Summary string `json:"summary"`

	calendar string
	from     time.Time
	day      bool
}

// maxCalendars is how many are looked at; atOnce, how many at the same time.
const maxCalendars, atOnce = 20, 5

func (r *reading) agendaView(ctx context.Context) error {
	var all []calendar
	if err := r.get(ctx, "/api/calendars", nil, &all); err != nil {
		return err
	}
	// Of the entities chosen, the calendars are the ones of the agenda.
	var p services.Picked
	_ = json.Unmarshal([]byte(r.c.Values["entities"]), &p)
	if slices.ContainsFunc(p.Order, func(id string) bool { return strings.HasPrefix(id, "calendar.") }) {
		all = slices.DeleteFunc(all, func(c calendar) bool { return !slices.Contains(p.Order, c.ID) })
	}
	all = all[:min(len(all), maxCalendars)]
	r.view.Rows = []services.Row{}
	if len(all) == 0 {
		r.say(services.Status{Tone: warn, Text: k("no_calendars")})
		return nil
	}

	// Calendars are often somebody else's server: they are not asked at each reading.
	lists, errs := make([][]event, len(all)), make([]error, len(all))
	var wg sync.WaitGroup
	turn := make(chan struct{}, atOnce)
	for i, c := range all {
		wg.Go(func() {
			turn <- struct{}{}
			defer func() { <-turn }()
			lists[i], errs[i] = remember(ctx, r.conn, keepPast, "calendar|"+c.ID, func() (out []event, err error) {
				err = r.get(ctx, "/api/calendars/"+url.PathEscape(c.ID), url.Values{"start": {stamp(r.now)}, "end": {stamp(r.now.AddDate(0, 0, 7))}}, &out)
				return out, err
			})
		})
	}
	wg.Wait()

	zone := r.now.Location()
	midnight := time.Date(r.now.Year(), r.now.Month(), r.now.Day()+1, 0, 0, 0, 0, zone)
	var events []event
	away := 0
	for i, c := range all {
		if errs[i] != nil {
			away++
			continue
		}
		for _, e := range lists[i] {
			var ok bool
			if e.from, e.day, ok = e.Start.at(zone); !ok {
				continue
			}
			// It was read a moment ago, and may be over by now.
			if to, _, ok := e.End.at(zone); ok && !to.After(r.now) {
				continue
			}
			e.calendar = cmp.Or(p.Names[c.ID], c.Name, c.ID)
			events = append(events, e)
		}
	}
	if away == len(all) {
		return errs[0]
	}
	slices.SortStableFunc(events, func(a, b event) int {
		return cmp.Or(a.from.Compare(b.from), strings.Compare(a.Summary, b.Summary))
	})

	today := 0
	var next *float64
	for _, e := range events {
		tone := off
		if e.from.Before(midnight) {
			today++
			tone = fine
		}
		starts := services.RowValue{Title: k("starts"), Value: ms(e.from), Kind: services.KindMoment}
		if e.day {
			// Its midday, which is the same day for whoever reads it from another time zone.
			starts.Value, starts.Kind = ms(e.from.Add(12*time.Hour)), services.KindDay
		}
		until := services.RowValue{Title: k("until"), Text: "widget.service.now"}
		if e.from.After(r.now) {
			until.Text, until.Value, until.Kind = "", ms(e.from), services.KindUntil
			if next == nil {
				next = until.Value
			}
		}
		if len(r.view.Rows) < maxRows {
			r.view.Rows = append(r.view.Rows, services.Row{Name: cmp.Or(clip(strings.TrimSpace(e.Summary)), e.calendar), After: e.calendar, Tone: tone, Values: []services.RowValue{starts, until}})
		}
	}
	r.view.KPIs = []services.KPI{{Key: "today", Label: labelToday, Value: services.Num(float64(today))}, {Key: "week", Label: labelWeek, Value: count(events)}}
	if next != nil {
		r.view.KPIs = append(r.view.KPIs, services.KPI{Key: "next", Label: labelNext, Value: next, Kind: services.KindUntil})
	}
	if away > 0 {
		r.say(services.Status{Tone: warn, Facts: []services.Fact{{Label: k("calendars_away"), Value: float64(away)}}})
		return nil
	}
	r.say(services.Status{Tone: fine, Facts: []services.Fact{{Label: k("calendars"), Value: float64(len(all))}}})
	return nil
}
