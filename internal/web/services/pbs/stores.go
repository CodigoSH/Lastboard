package pbs

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// maxStores is the most datastores a widget reads. A server has a handful.
const maxStores = 100

// store is a datastore as /status/datastore-usage tells it. A token that sees
// only a namespace is told its name and nothing of its space.
type store struct {
	Name  string  `json:"store"`
	Total float64 `json:"total"`
	Used  float64 `json:"used"`
	Avail float64 `json:"avail"`
	// Error: why the server cannot use it; Mount: a removable one may not be in.
	Error string `json:"error"`
	Mount string `json:"mount-status"`
	// Full: when it will be, by how it has grown. In the past when it has not.
	Full    float64    `json:"estimated-full-date"`
	History []*float64 `json:"history"`
	Start   int64      `json:"history-start"`
	Delta   int64      `json:"history-delta"`
	GC      struct {
		Index float64 `json:"index-data-bytes"`
		Disk  float64 `json:"disk-bytes"`
	} `json:"gc-status"`
}

// away says whether the server cannot reach it now.
func (s store) away() bool { return s.Error != "" || s.Mount == "notmounted" }

func (s store) share() float64 {
	if s.Total <= 0 {
		return 0
	}
	return s.Used / s.Total * 100
}

// space is how much the datastores take and have together. Two on the same disk
// each tell the whole disk's, which is counted once.
func space(stores []store) (used, avail, total float64) {
	type disk struct{ total, avail float64 }
	seen := map[disk]bool{}
	for _, s := range stores {
		d := disk{s.Total, s.Avail}
		if s.Total <= 0 || seen[d] {
			continue
		}
		seen[d] = true
		used, avail, total = used+s.Used, avail+s.Avail, total+s.Total
	}
	return used, avail, total
}

// dedup is how many times over the space on disk the backups would take, as the
// last garbage collection of each counted it; nil when none has run.
func dedup(stores []store) *float64 {
	var index, disk float64
	for _, s := range stores {
		index, disk = index+s.GC.Index, disk+s.GC.Disk
	}
	if index <= 0 || disk <= 0 {
		return nil
	}
	return services.Num(index / disk)
}

func share(stores []store) (percent, part *float64) {
	used, _, total := space(stores)
	if total <= 0 {
		return nil, nil
	}
	return services.Num(used / total * 100), services.Num(used / total)
}

// crowded is from how much of a datastore in use the foot says so, as every
// meter of the board turns amber.
const crowded = 80

// readings is how many points of the month a line keeps: one every six hours.
const readings = 120

// tones tell the lines of a chart apart; the fullest datastores have them.
var tones = []string{"accent", "ok", "tx", "rx"}

// space draws the datastores: how much they take, how it has gone, and what
// their garbage collections did.
func (r *reading) space(ctx context.Context) error {
	used, avail, total := space(r.stores)
	bytes := func(v float64) *float64 {
		if total <= 0 {
			return nil
		}
		return services.Num(v)
	}
	percent, part := share(r.stores)
	r.kpi("space_used", services.KPI{Label: k("space_used"), Value: bytes(used), Kind: services.KindBytes})
	r.kpi("space_free", services.KPI{Label: k("space_free"), Value: bytes(avail), Kind: services.KindBytes})
	r.kpi("space_share", services.KPI{Label: k("used"), Value: percent, Kind: services.KindPercent, Share: part})
	r.kpi("space_dedup", services.KPI{Label: k("dedup"), Value: dedup(r.stores), Kind: services.KindTimes, Decimals: 1, Full: true})
	var full *float64
	for _, s := range r.stores {
		if s.Full > float64(r.now.Unix()) && (full == nil || s.Full*1000 < *full) {
			full = services.Num(s.Full * 1000)
		}
	}
	r.kpi("space_full", services.KPI{Label: k("full_in"), Value: full, Kind: services.KindUntil, Full: true})

	byShare := slices.Clone(r.stores)
	slices.SortStableFunc(byShare, func(a, b store) int { return cmp.Compare(b.share(), a.share()) })
	if r.shows("space_chart") {
		r.view.Charts = usage(byShare)
	}
	if r.shows("space_table") {
		t := &services.Table{Key: "space_table", Columns: []string{k("used"), k("space_used"), k("space_free"), k("dedup_short")},
			Kinds: []services.Kind{services.KindPercent, services.KindBytes, services.KindBytes, services.KindTimes}}
		for _, s := range byShare {
			row := services.TableRow{Label: s.Name, Values: []*float64{nil, nil, nil, dedup([]store{s})}}
			if s.Total > 0 {
				row.Values[0], row.Values[1], row.Values[2] = services.Num(s.share()), services.Num(s.Used), services.Num(s.Avail)
			}
			t.Rows = append(t.Rows, row)
		}
		r.view.Table = t
	}
	if r.shows("space_gc") {
		ran, err := r.tasks(ctx, r.now.AddDate(0, 0, -30), "garbage_collection")
		if err != nil {
			return err
		}
		runs := &services.Runs{Title: k("gc_period")}
		for _, t := range slices.Backward(ran.list) {
			if t.running() {
				continue
			}
			runs.Total++
			if t.failed() {
				runs.Failed++
			}
			runs.Marks = append(runs.Marks, !t.failed())
		}
		if len(runs.Marks) > 30 {
			runs.Marks = runs.Marks[len(runs.Marks)-30:]
		}
		if runs.Total > 0 {
			r.view.Runs = runs
		}
	}

	st := services.Status{Tone: "ok", Text: k("stores_fine")}
	for _, s := range byShare {
		if s.share() >= crowded {
			st.Tone, st.Text = "warn", ""
			st.Facts = append(st.Facts, services.Fact{Label: s.Name, Value: s.share(), Kind: services.KindPercent})
		}
	}
	if slices.ContainsFunc(r.stores, store.away) {
		st = services.Status{Tone: "warn", Text: k("store_away")}
	}
	r.say(st)
	if total <= 0 && !slices.ContainsFunc(r.stores, store.away) {
		// A token for one namespace sees its machines and not the space.
		r.view.Status = services.Status{Tone: "warn", Text: k("no_space")}
	}
	return nil
}

// usage is the month of each datastore, the fullest first.
func usage(stores []store) []services.Chart {
	c := services.Chart{Key: "space_chart", Kind: "lines", Title: k("days_30")}
	for _, s := range stores {
		if len(c.Series) == len(tones) {
			break
		}
		// The month is the same for all of them; a server that says otherwise is not drawn on one axis.
		if len(s.History) < 2 || s.Delta <= 0 || (c.Times != nil && (len(s.History)+step(s)-1)/step(s) != len(c.Times)) {
			continue
		}
		n := step(s)
		var points []*float64
		var times []int64
		for i := 0; i < len(s.History); i += n {
			points = append(points, average(s.History[i:min(i+n, len(s.History))], 100))
			times = append(times, (s.Start+int64(i)*s.Delta)*1000)
		}
		// A server just set up has one reading, or none: there is no line in that.
		if known := slices.DeleteFunc(slices.Clone(points), func(p *float64) bool { return p == nil }); len(known) < 2 {
			continue
		}
		c.Times = times
		c.Series = append(c.Series, services.Series{Label: s.Name, Unit: "%", Tone: tones[len(c.Series)], Points: points})
	}
	if len(c.Series) == 0 {
		return nil
	}
	return []services.Chart{c}
}

func step(s store) int { return max(1, len(s.History)/readings) }

// average is the mean of the readings there are, times a factor, to one decimal;
// nil when there is none.
func average(points []*float64, times float64) *float64 {
	var sum float64
	var n int
	for _, p := range points {
		if p != nil {
			sum, n = sum+*p, n+1
		}
	}
	if n == 0 {
		return nil
	}
	return services.Num(float64(int(sum/float64(n)*times*10+0.5)) / 10)
}

/* ----------------------------------------------------------------- choosing */

// rootNamespace stands for the namespace without a name, whose own name is empty:
// in the settings that means all of them.
const rootNamespace = "/"

// within says whether a namespace is the chosen one or under it. The root is
// only itself: everything is under it, and that is what choosing none is for.
func within(chosen, ns string) bool {
	switch chosen {
	case "":
		return true
	case rootNamespace:
		return ns == ""
	}
	return ns == chosen || strings.HasPrefix(ns, chosen+"/")
}

// Choices are the datastores the token sees and, of the chosen one or of all,
// their namespaces and machines.
func (a adapter) Choices(ctx context.Context, c services.Config) (map[string][]services.Choice, error) {
	r, err := a.start(ctx, c)
	if err != nil {
		return nil, err
	}
	out := map[string][]services.Choice{"store": {}, "ns": {}, "machines": {}}
	for _, s := range r.all {
		out["store"] = append(out["store"], services.Choice{Value: s.Name, Label: s.Name})
	}
	groups, err := r.groups(ctx)
	if err != nil {
		return nil, err
	}
	var spaces []string
	for _, ns := range r.spaces {
		if !slices.Contains(spaces, ns.ns) {
			spaces = append(spaces, ns.ns)
		}
	}
	slices.Sort(spaces)
	for _, ns := range spaces {
		if ns == "" {
			out["ns"] = append(out["ns"], services.Choice{Value: rootNamespace, Label: k("root")})
			continue
		}
		out["ns"] = append(out["ns"], services.Choice{Value: ns, Label: ns})
	}
	groups = slices.DeleteFunc(groups, func(g group) bool { return !within(c.Value(r.s, "ns"), g.ns) })
	r.spread = spread(groups)
	r.details(ctx, groups)
	for _, g := range groups {
		label, note := g.name(), []string{g.short()}
		if label == g.ID {
			note[0] = g.Type
		}
		if where := r.where(g); where != "" {
			note = append(note, where)
		}
		out["machines"] = append(out["machines"], services.Choice{Value: g.key(), Label: label, Note: strings.Join(note, " · ")})
	}
	return out, nil
}

// day is the start of the day t is in, on the server's clock.
func day(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, t.Location())
}
