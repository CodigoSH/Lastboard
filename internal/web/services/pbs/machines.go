package pbs

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

const (
	// maxSpaces is the most namespaces a widget reads, each a request. A larger
	// server is read a datastore at a time.
	maxSpaces = 150
	// maxDetailed is the most machines whose snapshots are asked for, each a
	// request the server answers by opening every one of that machine's backups.
	maxDetailed = 40
	// maxRows is the most rows a tile is sent.
	maxRows = 100
	// detailsTime is how long the names may take: what has not come by then is
	// said by its number, and the reading is not lost for it.
	detailsTime = 4 * time.Second
)

// where a group of backups is.
type spot struct{ store, ns string }

// group is a machine as the server keeps it: its backups in one namespace of
// one datastore.
type group struct {
	Type  string  `json:"backup-type"` // "vm", "ct" or "host"
	ID    string  `json:"backup-id"`
	Last  float64 `json:"last-backup"` // the last one that ended well, in seconds
	Count float64 `json:"backup-count"`

	store, ns string
	given     string // the name its owner gave it here
	// Of its last backup, when it was asked for.
	comment  string
	size     *float64
	verified string // "ok", "failed", or "" when nobody has checked
	asked    bool
	failedAt float64 // when a backup made after the last good one failed, in seconds
}

func (g group) key() string   { return g.store + ":" + g.ns + ":" + g.Type + "/" + g.ID }
func (g group) short() string { return g.Type + " " + g.ID }

// name is what its owner calls it, or the name the hypervisor put in the
// backup's notes, or its number.
func (g group) name() string { return cmp.Or(g.given, g.comment, g.ID) }

func (g group) broken() bool { return g.failedAt > 0 || g.verified == "failed" }

// late says whether its last backup is older than its owner puts up with.
func (r *reading) late(g group) bool {
	hours, err := strconv.Atoi(r.c.Value(r.s, "late"))
	if err != nil || hours <= 0 {
		hours = 36
	}
	return float64(r.now.Unix())-g.Last > float64(hours)*3600
}

// where says which datastore and namespace a machine is in, when the ones shown
// are in more than one.
func (r *reading) where(g group) string {
	switch {
	case r.spread && g.ns != "":
		return g.store + "/" + g.ns
	case r.spread:
		return g.store
	}
	return g.ns
}

// groups reads every machine of the widget's datastores, in every namespace:
// one that is not shown still tells whose a failed backup may be.
func (r *reading) groups(ctx context.Context) ([]group, error) {
	var stores []store
	for _, s := range r.stores {
		if !s.away() {
			stores = append(stores, s)
		}
	}
	spaces := make([][]spot, len(stores))
	errs := make([]error, len(stores))
	each(len(stores), func(i int) {
		var list []struct {
			NS string `json:"ns"`
		}
		errs[i] = r.get(ctx, "/admin/datastore/"+url.PathEscape(stores[i].Name)+"/namespace", nil, &list)
		for _, n := range list {
			spaces[i] = append(spaces[i], spot{stores[i].Name, n.NS})
		}
	})
	if err := unseen(errs); err != nil {
		return nil, err
	}
	r.spaces = slices.Concat(spaces...)
	if len(r.spaces) > maxSpaces {
		return nil, services.ErrUnsupported
	}
	found := make([][]group, len(r.spaces))
	errs = make([]error, len(r.spaces))
	each(len(r.spaces), func(i int) {
		at := r.spaces[i]
		var list []group
		errs[i] = r.get(ctx, "/admin/datastore/"+url.PathEscape(at.store)+"/groups", nsQuery(at.ns), &list)
		for _, g := range list {
			g.store, g.ns = at.store, at.ns
			found[i] = append(found[i], g)
		}
	})
	if err := unseen(errs); err != nil {
		return nil, err
	}
	out := slices.Concat(found...)
	slices.SortStableFunc(out, func(a, b group) int {
		// Numbers as numbers: 99 before 100.
		return cmp.Or(cmp.Compare(len(a.ID), len(b.ID)), cmp.Compare(a.ID, b.ID))
	})
	return out, nil
}

// unseen is the first error that is not the token's: what it may not see is
// left out, and a server that does not answer is no reading.
func unseen(errs []error) error {
	for _, err := range errs {
		if err != nil && !errors.Is(err, services.ErrReadOnly) {
			return err
		}
	}
	return nil
}

func nsQuery(ns string) url.Values {
	if ns == "" {
		return nil
	}
	return url.Values{"ns": {ns}}
}

// details asks for the last backup of each machine: its name, its size and
// whether it was checked. What cannot be had is left unsaid.
func (r *reading) details(ctx context.Context, groups []group) {
	ctx, cancel := context.WithTimeout(ctx, detailsTime)
	defer cancel()
	each(min(len(groups), maxDetailed), func(i int) {
		g := &groups[i]
		if g.asked {
			return
		}
		q := url.Values{"backup-type": {g.Type}, "backup-id": {g.ID}}
		if g.ns != "" {
			q.Set("ns", g.ns)
		}
		var list []struct {
			Time         float64  `json:"backup-time"`
			Comment      string   `json:"comment"`
			Size         *float64 `json:"size"`
			Verification struct {
				State string `json:"state"`
			} `json:"verification"`
		}
		if r.get(ctx, "/admin/datastore/"+url.PathEscape(g.store)+"/snapshots", q, &list) != nil {
			return
		}
		g.asked = true
		for _, s := range list {
			if s.Time == g.Last {
				g.comment, g.size, g.verified = s.Comment, s.Size, s.Verification.State
			}
		}
	})
}

// machines is the machines the widget shows, as their owner named and ordered
// them, with the backups that failed since the last good one.
func (r *reading) machines(ctx context.Context, ran tasks) ([]group, error) {
	all, err := r.groups(ctx)
	if err != nil {
		return nil, err
	}
	// A failed backup says the datastore and the machine, and not the namespace:
	// where the same number is in two of them it is nobody's here, and it is
	// still counted and listed among the tasks.
	owners := map[string][]int{}
	for i, g := range all {
		at := g.store + ":" + g.Type + "/" + g.ID
		owners[at] = append(owners[at], i)
	}
	for _, t := range ran.list {
		if own := owners[t.ID]; t.Type == "backup" && t.failed() && len(own) == 1 {
			g := &all[own[0]]
			if t.Start > g.Last && t.Start > g.failedAt {
				g.failedAt = t.Start
			}
		}
	}
	var picked services.Picked
	_ = json.Unmarshal([]byte(r.c.Values["machines"]), &picked)
	chosen := r.c.Value(r.s, "ns")
	out := slices.DeleteFunc(all, func(g group) bool {
		return !within(chosen, g.ns) || slices.Contains(picked.Hidden, g.key())
	})
	r.spread = spread(out)
	place := map[string]int{}
	for i, key := range picked.Order {
		place[key] = i - len(picked.Order)
	}
	for i := range out {
		out[i].given = picked.Names[out[i].key()]
	}
	slices.SortStableFunc(out, func(a, b group) int { return cmp.Compare(place[a.key()], place[b.key()]) })
	return out, nil
}

// spread says whether some machines are in one datastore and some in another.
func spread(groups []group) bool {
	return slices.ContainsFunc(groups, func(g group) bool { return g.store != groups[0].store })
}

// standing is how the machines are: what the foot and the figures say of them.
type standing struct {
	last   *float64 // the newest backup, in ms
	late   int
	fine   int
	failed *float64 // nil when the token may not see the tasks
}

func (r *reading) standing(groups []group, ran tasks) standing {
	var s standing
	for _, g := range groups {
		if g.Last > 0 && (s.last == nil || g.Last*1000 > *s.last) {
			s.last = services.Num(g.Last * 1000)
		}
		switch {
		case r.late(g):
			s.late++
		case !g.broken():
			s.fine++
		}
	}
	if ran.seen {
		n := 0.0
		for _, t := range ran.list {
			if t.failed() && t.Start >= float64(r.now.Add(-24*time.Hour).Unix()) {
				n++
			}
		}
		s.failed = services.Num(n)
	}
	return s
}

// sayMachines puts in the foot what is wrong with the backups, or that nothing is.
func (r *reading) sayMachines(groups []group, s standing) {
	st := services.Status{Tone: "ok", Text: k("all_fine")}
	if len(groups) == 0 {
		st.Text = k("no_backups")
	}
	if s.late > 0 {
		st.Facts = append(st.Facts, services.Fact{Label: k("late"), Value: float64(s.late)})
	}
	if s.failed != nil && *s.failed > 0 {
		st.Facts = append(st.Facts, services.Fact{Label: k("failed"), Value: *s.failed})
	}
	if len(st.Facts) > 0 {
		st.Tone, st.Text = "warn", ""
	}
	if slices.ContainsFunc(r.stores, store.away) {
		st = services.Status{Tone: "warn", Text: k("store_away"), Facts: st.Facts}
	}
	r.say(st)
	if s.failed == nil {
		r.view.Status = services.Status{Tone: "warn", Text: k("no_tasks"), Facts: r.view.Status.Facts}
	}
}

/* ------------------------------------------------------------------ summary */

// days is how many days the bars of the summary go back.
const days = 14

// oldestRows is the most machines the summary lists by age.
const oldestRows = 10

func (r *reading) summary(ctx context.Context) error {
	from := day(r.now).AddDate(0, 0, 1-days)
	ran, err := r.tasks(ctx, from, "")
	if err != nil {
		return err
	}
	groups, err := r.machines(ctx, ran)
	if err != nil {
		return err
	}
	st := r.standing(groups, ran)
	percent, part := share(r.stores)
	lateTone := ""
	if st.late > 0 {
		lateTone = "accent"
	}
	r.kpi("last", services.KPI{Label: k("last"), Value: st.last, Kind: services.KindSince})
	r.kpi("late_count", services.KPI{Label: k("late"), Value: services.Num(float64(st.late)), Tone: lateTone})
	r.kpi("used", services.KPI{Label: k("used"), Value: percent, Kind: services.KindPercent, Share: part})
	r.kpi("failed", services.KPI{Label: k("failed"), Value: st.failed})
	r.kpi("count", services.KPI{Label: labelMachines, Value: services.Num(float64(len(groups))), Full: true})
	r.kpi("dedup", services.KPI{Label: k("dedup"), Value: dedup(r.stores), Kind: services.KindTimes, Decimals: 1, Full: true})

	if r.shows("days") && ran.seen && len(groups) > 0 {
		r.view.Charts = []services.Chart{perDay(ran, from)}
	}
	if r.shows("oldest") {
		old := slices.DeleteFunc(slices.Clone(groups), func(g group) bool { return g.Last <= 0 || r.daysSince(g) < 1 })
		slices.SortStableFunc(old, func(a, b group) int { return cmp.Compare(a.Last, b.Last) })
		old = old[:min(len(old), oldestRows)]
		r.details(ctx, old)
		l := services.List{Key: "oldest", Title: k("oldest"), Tone: "bad"}
		for _, g := range old {
			label := g.name()
			if label == g.ID {
				label = g.short()
			}
			// The same machine in two datastores is told apart by where it is.
			if twice := func(o group) bool { return o.Type == g.Type && o.ID == g.ID && o.key() != g.key() }; slices.ContainsFunc(old, twice) {
				label += " · " + r.where(g)
			}
			l.Items = append(l.Items, services.ListItem{Label: label, Value: r.daysSince(g)})
		}
		if len(l.Items) > 0 {
			r.view.Lists = append(r.view.Lists, l)
		}
	}
	if r.shows("by_store") {
		l := services.List{Key: "by_store", Title: k("by_store_title"), Max: 100}
		for _, s := range r.stores {
			if s.Total > 0 {
				l.Items = append(l.Items, services.ListItem{Label: s.Name, Value: float64(int(s.share() + 0.5))})
			}
		}
		slices.SortStableFunc(l.Items, func(a, b services.ListItem) int { return cmp.Compare(b.Value, a.Value) })
		if len(l.Items) > 0 {
			r.view.Lists = append(r.view.Lists, l)
		}
	}
	r.sayMachines(groups, st)
	return nil
}

// daysSince is how many whole days ago its last backup was.
func (r *reading) daysSince(g group) float64 {
	return float64(int((float64(r.now.Unix()) - g.Last) / 86400))
}

// perDay counts the backups of each day and the ones that failed. A day the
// list of tasks does not reach whole is unknown, not quiet.
func perDay(ran tasks, from time.Time) services.Chart {
	good, bad := make([]*float64, days), make([]*float64, days)
	times := make([]int64, days)
	for i := range days {
		d := from.AddDate(0, 0, i)
		// Noon: the same day on the clock of whoever looks, or nearly always.
		times[i] = d.Add(12 * time.Hour).UnixMilli()
		if float64(d.Unix()) >= ran.whole {
			good[i], bad[i] = services.Num(0), services.Num(0)
		}
	}
	for _, t := range ran.list {
		if t.Type != "backup" || t.running() {
			continue
		}
		start := day(time.Unix(int64(t.Start), 0).In(from.Location()))
		for i := range days {
			if good[i] == nil || !from.AddDate(0, 0, i).Equal(start) {
				continue
			}
			if t.failed() {
				*bad[i]++
			} else {
				*good[i]++
			}
		}
	}
	return services.Chart{Key: "days", Kind: "bars", Title: k("days_14"), Times: times, Series: []services.Series{
		{Label: k("backups"), Points: good}, {Label: k("failed"), Tone: "accent", Points: bad},
	}}
}

/* ----------------------------------------------------------------- machines */

func (r *reading) machinesView(ctx context.Context) error {
	ran, err := r.tasks(ctx, r.now.AddDate(0, 0, -days), "")
	if err != nil {
		return err
	}
	groups, err := r.machines(ctx, ran)
	if err != nil {
		return err
	}
	first := func() {
		if !r.shows("row_first") {
			return
		}
		rank := func(g group) int {
			switch {
			case g.broken():
				return 0
			case r.late(g):
				return 1
			}
			return 2
		}
		slices.SortStableFunc(groups, func(a, b group) int {
			if by := cmp.Compare(rank(a), rank(b)); by != 0 || rank(a) != 1 {
				return by
			}
			// Of the late ones, the one that has waited longest.
			return cmp.Compare(a.Last, b.Last)
		})
	}
	first()
	r.details(ctx, groups)
	// A backup that did not pass its check is known only now.
	first()

	st := r.standing(groups, ran)
	percent, part := share(r.stores)
	failedTone := ""
	if st.failed != nil && *st.failed > 0 {
		failedTone = "accent"
	}
	r.view.KPIs = []services.KPI{
		{Key: "fine", Label: k("fine"), Value: services.Num(float64(st.fine)), Of: services.Num(float64(len(groups)))},
		{Key: "last", Label: k("last"), Value: st.last, Kind: services.KindSince},
		{Key: "used", Label: k("used"), Value: percent, Kind: services.KindPercent, Share: part},
		{Key: "failed", Label: k("failed"), Value: st.failed, Tone: failedTone},
	}
	r.view.Rows = []services.Row{}
	for _, g := range groups[:min(len(groups), maxRows)] {
		r.view.Rows = append(r.view.Rows, r.row(g))
	}
	r.sayMachines(groups, st)
	return nil
}

func (r *reading) row(g group) services.Row {
	row := services.Row{Name: g.name(), Before: g.short(), After: r.where(g), Tone: "ok"}
	if row.Name == g.ID {
		row.Before = g.Type
	}
	since := func(s float64) *float64 { return services.Num(s * 1000) }
	switch {
	case g.verified == "failed":
		row.Tone, row.Note = "bad", &services.RowValue{Title: k("verification"), Text: k("verify_failed")}
		return row
	case g.failedAt > 0:
		row.Tone, row.Note = "bad", &services.RowValue{Title: k("last"), Text: k("failed_when"), Value: since(g.failedAt), Kind: services.KindSince}
		return row
	case r.late(g):
		row.Tone, row.Note = "warn", &services.RowValue{Title: k("last"), Value: since(g.Last), Kind: services.KindSince}
		return row
	}
	if r.shows("row_last") {
		row.Values = append(row.Values, services.RowValue{Title: k("last"), Value: since(g.Last), Kind: services.KindSince})
	}
	if r.shows("row_size") {
		row.Values = append(row.Values, services.RowValue{Title: k("size"), Value: g.size, Kind: services.KindBytes})
	}
	if r.shows("row_verified") {
		v := services.RowValue{Title: k("verification")}
		switch {
		case g.verified == "ok":
			v.Text = k("verified")
		case g.asked:
			v.Text = k("unverified")
		}
		row.Values = append(row.Values, v)
	}
	if r.shows("row_count") {
		row.Values = append(row.Values, services.RowValue{Title: k("copies"), Value: services.Num(g.Count)})
	}
	return row
}
