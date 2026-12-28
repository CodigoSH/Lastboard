package arr

import (
	"cmp"
	"context"
	"net/url"
	"slices"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

const (
	maxRows    = 100
	maxPosters = 24
	// In the summary each list is a glimpse; its own view has the rest.
	maxGlimpse = 5
)

func ms(t time.Time) *float64 { return services.Num(float64(t.UnixMilli())) }

/* ------------------------------------------------------------------ coming */

// release is something that comes out: an episode, or a movie somewhere.
type release struct {
	thing
	at   time.Time
	more string // the episode and its title
	code string
	how  string // where a movie comes out
	have bool
}

type movie struct {
	thing
	Year                                       int
	HasFile, IsAvailable, Monitored            bool
	SizeOnDisk                                 float64
	InCinemas, DigitalRelease, PhysicalRelease *time.Time
}

// today is the midnight today began at.
func (r *reading) today() time.Time {
	return time.Date(r.now.Year(), r.now.Month(), r.now.Day(), 0, 0, 0, 0, r.now.Location())
}

// day is the midnight a moment's day began at. A movie comes out on a date, which
// is written as its midnight in UTC, and is that date everywhere.
func (r *reading) day(x release) time.Time {
	at := x.at.In(r.now.Location())
	if r.films {
		at = x.at.UTC()
	}
	return time.Date(at.Year(), at.Month(), at.Day(), 0, 0, 0, 0, r.now.Location())
}

// calendar is what comes out from today on, for that many days.
func (r *reading) calendar(ctx context.Context, days int) ([]release, error) {
	from := r.today()
	until := from.AddDate(0, 0, days)
	// A movie's date may be a day apart in UTC: some more is asked for, and what is not of these days left out.
	q := url.Values{"start": {from.Add(-24 * time.Hour).UTC().Format(time.RFC3339)}, "end": {until.Add(24 * time.Hour).UTC().Format(time.RFC3339)}}
	var out []release
	add := func(x release) bool {
		d := r.day(x)
		if d.Before(from) || !d.Before(until) {
			return false
		}
		out = append(out, x)
		return true
	}
	if r.films {
		var all []movie
		if err := r.get(ctx, "/calendar", q, &all); err != nil {
			return nil, err
		}
		for _, m := range all {
			var dates []release
			for _, d := range []struct {
				at  *time.Time
				how string
			}{{m.InCinemas, k("cinemas")}, {m.DigitalRelease, k("digital")}, {m.PhysicalRelease, k("disc")}} {
				if d.at != nil {
					dates = append(dates, release{thing: m.thing, at: *d.at, how: d.how, have: m.HasFile})
				}
			}
			slices.SortStableFunc(dates, func(a, b release) int { return a.at.Compare(b.at) })
			// Each movie once, where it comes out first.
			for _, d := range dates {
				if add(d) {
					break
				}
			}
		}
	} else {
		q.Set("includeSeries", "true")
		var all []episode
		if err := r.get(ctx, "/calendar", q, &all); err != nil {
			return nil, err
		}
		for _, e := range all {
			add(release{thing: e.Series, at: e.AirDateUtc, code: e.code(), more: join(e.code(), e.Title), have: e.HasFile})
		}
	}
	slices.SortStableFunc(out, func(a, b release) int { return a.at.Compare(b.at) })
	return out, nil
}

// when says the day of the week and the time, or the date from a week on, where
// the day of the week would be taken for this one's.
func (r *reading) when(x release) services.RowValue {
	v := services.RowValue{Title: labelWhen, Kind: services.KindMoment, Value: ms(x.at)}
	day := r.day(x)
	if r.films || !day.Before(r.today().AddDate(0, 0, 7)) {
		// Its midday, which is the same day for whoever reads it from another time zone.
		v.Kind, v.Value = services.KindDate, ms(day.Add(12*time.Hour))
	}
	return v
}

func (r *reading) releaseRow(ctx context.Context, x release) services.Row {
	row := services.Row{Name: x.Title, After: x.more, Tone: "off", Face: r.face(ctx, x.thing), Values: []services.RowValue{r.when(x)}}
	if r.films {
		row.Values = append(row.Values, services.RowValue{Title: k("where"), Text: x.how})
	}
	if r.day(x).Equal(r.today()) || (x.have && !r.private()) {
		row.Tone = "ok"
	}
	return row
}

// soonest is the figure of a tile too small for the rest.
func (r *reading) soonest(all []release) {
	f := services.KPI{Key: "soonest", Label: k("soonest"), Mini: true}
	if len(all) > 0 {
		w := r.when(all[0])
		f.Kind, f.Value = w.Kind, w.Value
	}
	r.view.KPIs = []services.KPI{f}
}

func (r *reading) next(ctx context.Context) error {
	days, _ := strconv.Atoi(r.c.Value(r.s, "days"))
	if days != 14 && days != 30 {
		days = 7
	}
	all, err := r.calendar(ctx, days)
	if err != nil {
		return err
	}
	r.view.Rows = []services.Row{}
	for _, x := range all[:min(len(all), maxRows)] {
		row := r.releaseRow(ctx, x)
		if x.have && r.shows("have") && !r.private() {
			row.Mark = k("downloaded")
		}
		r.view.Rows = append(r.view.Rows, row)
	}
	r.soonest(all)
	r.view.Status = services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("ahead_" + strconv.Itoa(days)), Value: float64(len(all))}}}
	return nil
}

/* ------------------------------------------------------------------ covers */

func (r *reading) covers(ctx context.Context) error {
	recent := r.c.Value(r.s, "covers") == coversRecent
	if recent && r.private() {
		r.notice("private_queue")
		return nil
	}
	r.view.Posters = []services.Poster{}
	seen := map[int]bool{}
	add := func(t thing, p services.Poster) {
		if t.ID == 0 || seen[t.ID] || len(r.view.Posters) == maxPosters {
			return
		}
		seen[t.ID] = true
		p.Title, p.Image = t.Title, r.cover(ctx, t)
		if r.shows("caption") {
			p.Caption = t.Title
		} else {
			p.Says, p.At = nil, 0
		}
		r.view.Posters = append(r.view.Posters, p)
	}
	var s state
	var fill func() error
	if recent {
		fill = func() error { return r.recent(ctx, add) }
	} else {
		fill = func() error {
			all, err := r.calendar(ctx, 30)
			for _, x := range all {
				w := r.when(x)
				add(x.thing, services.Poster{Says: &w})
			}
			r.soonest(all)
			return err
		}
	}
	err := services.Together(fill, func() (err error) {
		if !r.private() {
			s, err = r.state(ctx)
		}
		return
	})
	if err != nil {
		return err
	}
	r.foot(s)
	if len(r.view.Posters) == 0 && r.view.Status.Tone == "ok" {
		r.view.Status.Text = k("nothing_ahead")
		if recent {
			r.view.Status.Text = k("nothing_recent")
		}
	}
	return nil
}

// imported is the kind of event, in the history of both, of a download that is in its place.
const imported = "3"

func (r *reading) recent(ctx context.Context, add func(thing, services.Poster)) error {
	q := url.Values{"pageSize": {"200"}, "sortKey": {"date"}, "sortDirection": {"descending"}, "eventType": {imported}}
	q.Set(map[bool]string{false: "includeSeries", true: "includeMovie"}[r.films], "true")
	var all struct {
		Records []struct {
			Date          time.Time
			Series, Movie *thing
		}
	}
	if err := r.get(ctx, "/history", q, &all); err != nil {
		return err
	}
	last := services.KPI{Key: "newest", Label: "widget.service.jellyfin.newest", Kind: services.KindSince, Mini: true}
	for _, x := range all.Records {
		if last.Value == nil {
			last.Value = ms(x.Date)
		}
		add(*cmp.Or(x.Series, x.Movie, &thing{}), services.Poster{At: x.Date.UnixMilli()})
	}
	r.view.KPIs = []services.KPI{last}
	return nil
}

/* ----------------------------------------------------------------- missing */

// library is what there is: how many series or movies, what they take, and the
// movies that are missing.
type library struct {
	count, size float64
	missing     []movie
}

// It is kept for longer than a reading: with thousands of movies it is several megabytes.
var libraryKept = util.NewTTLCache[place, library](2*time.Minute, 64)

func (r *reading) library(ctx context.Context) (library, error) {
	at := r.place(ctx)
	if kept, _, ok := libraryKept.Get(at); ok {
		return kept, nil
	}
	var out library
	if r.films {
		var all []movie
		if err := r.get(ctx, "/movie", url.Values{"excludeLocalCovers": {"true"}}, &all); err != nil {
			return out, err
		}
		out.count = float64(len(all))
		for _, m := range all {
			out.size += m.SizeOnDisk
			// Radarr counts as missing the ones that are not out yet, too.
			if m.Monitored && !m.HasFile && m.IsAvailable {
				out.missing = append(out.missing, m)
			}
		}
		slices.SortStableFunc(out.missing, func(a, b movie) int { return b.out(r.now).Compare(a.out(r.now)) })
	} else {
		var all []struct{ Statistics struct{ SizeOnDisk float64 } }
		if err := r.get(ctx, "/series", nil, &all); err != nil {
			return out, err
		}
		out.count = float64(len(all))
		for _, s := range all {
			out.size += s.Statistics.SizeOnDisk
		}
	}
	libraryKept.Put(at, out, nil)
	return out, nil
}

// out is since when a movie can be had: its first date at home, or the one in cinemas without it.
func (m movie) out(now time.Time) time.Time {
	var first time.Time
	for _, d := range []*time.Time{m.DigitalRelease, m.PhysicalRelease} {
		if d != nil && !d.After(now) && (first.IsZero() || d.Before(first)) {
			first = *d
		}
	}
	if first.IsZero() && m.InCinemas != nil && !m.InCinemas.After(now) {
		return *m.InCinemas
	}
	return first
}

// lost are the episodes that are missing, the latest first, and how many there are.
func (r *reading) lost(ctx context.Context, most int) ([]episode, float64, error) {
	var all struct {
		TotalRecords float64
		Records      []episode
	}
	err := r.get(ctx, "/wanted/missing", url.Values{"pageSize": {strconv.Itoa(most)}, "monitored": {"true"}, "includeSeries": {"true"},
		"sortKey": {"episodes.airDateUtc"}, "sortDirection": {"descending"}}, &all)
	return all.Records, all.TotalRecords, err
}

func (r *reading) missing(ctx context.Context) error {
	if r.private() {
		r.notice("private_missing")
		return nil
	}
	r.view.Rows = []services.Row{}
	add := func(t thing, id int, more string, since time.Time) {
		row := services.Row{Name: t.Title, After: more, Tone: "off", Face: r.face(ctx, t)}
		if !since.IsZero() {
			row.Values = []services.RowValue{{Title: k("since"), Kind: services.KindSince, Value: ms(since)}}
		}
		if r.shows("act_search") {
			row.Act = &services.RowAct{ID: actSearch, On: strconv.Itoa(id)}
		}
		r.view.Rows = append(r.view.Rows, row)
	}
	var total float64
	if r.films {
		all, err := r.library(ctx)
		if err != nil {
			return err
		}
		total = float64(len(all.missing))
		for _, m := range all.missing[:min(len(all.missing), maxRows)] {
			year := ""
			if m.Year > 0 {
				year = strconv.Itoa(m.Year)
			}
			add(m.thing, m.ID, year, m.out(r.now))
		}
	} else {
		all, n, err := r.lost(ctx, maxRows)
		if err != nil {
			return err
		}
		total = n
		for _, e := range all {
			add(e.Series, e.ID, join(e.code(), e.Title), e.AirDateUtc)
		}
	}
	r.view.KPIs = []services.KPI{{Key: "count", Label: k("missing"), Value: services.Num(total), Mini: true}}
	r.view.Status = services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("missing"), Value: total}}}
	if total == 0 {
		r.view.Status = services.Status{Tone: "ok", Text: k("nothing_missing")}
	} else if r.shows("act_search") {
		r.view.Actions = []string{actSearchAll}
	}
	return nil
}

/* ----------------------------------------------------------------- summary */

func (r *reading) summary(ctx context.Context) error {
	var (
		s       state
		coming  []release
		have    library
		missing float64
		folders []struct {
			Accessible bool
			FreeSpace  *float64
		}
	)
	// Movies are few: a month of them, of which the first week is counted.
	days := 7
	if r.films {
		days = 30
	}
	when := func(wanted bool, do func() error) func() error {
		if wanted {
			return do
		}
		return func() error { return nil }
	}
	err := services.Together(
		func() (err error) { s, err = r.state(ctx); return },
		when(r.shows("week") || r.shows("next"), func() (err error) { coming, err = r.calendar(ctx, days); return }),
		when(r.shows("library") || r.shows("size") || (r.films && r.shows("missing")), func() (err error) { have, err = r.library(ctx); return }),
		when(!r.films && r.shows("missing"), func() (err error) { _, missing, err = r.lost(ctx, 1); return }),
		when(r.shows("free"), func() error { return r.get(ctx, "/rootfolder", nil, &folders) }),
	)
	if err != nil {
		return err
	}
	troubled, fine := s.troubled()
	downloading := services.KPI{Label: k("downloading")}
	if !s.blind() {
		downloading.Value = services.Num(float64(len(fine)))
	}
	r.kpi("downloading", downloading)
	if r.films {
		missing = float64(len(have.missing))
	}
	r.kpi("missing", services.KPI{Label: k("missing"), Value: services.Num(missing)})
	week := 0
	for _, x := range coming {
		if r.day(x).Before(r.today().AddDate(0, 0, 7)) {
			week++
		}
	}
	r.kpi("week", services.KPI{Label: "widget.service.jellyfin.week", Value: services.Num(float64(week))})
	things := "widget.service.jellyfin.series"
	if r.films {
		things = "widget.service.jellyfin.movies"
	}
	r.kpi("library", services.KPI{Label: things, Value: services.Num(have.count), Full: true})
	r.kpi("size", services.KPI{Label: "widget.service.pbs.space_used", Kind: services.KindBytes, Value: services.Num(have.size), Full: true})
	free := services.KPI{Label: "widget.service.pbs.space_free", Kind: services.KindBytes, Full: true}
	for _, f := range folders {
		// Several may be on one disk: the one with the least is what there is.
		if f.Accessible && f.FreeSpace != nil && (free.Value == nil || *f.FreeSpace < *free.Value) {
			free.Value = f.FreeSpace
		}
	}
	r.kpi("free", free)

	add := func(group string, rows ...services.Row) {
		for _, row := range rows {
			row.Group = group
			r.view.Rows = append(r.view.Rows, row)
		}
	}
	// In columns only the name is seen, so the episode goes with it.
	named := func(l load) services.Row {
		row := r.loadRow(ctx, l)
		row.Name, row.After = join(row.Name, row.After), ""
		return row
	}
	r.view.Rows = []services.Row{}
	if r.shows("attention") && !r.private() {
		add(k("attention"), s.warnings(true)...)
		for _, l := range troubled {
			row := named(l)
			row.After = l.why()
			add(k("attention"), row)
		}
	} else {
		fine = s.loads
	}
	if r.shows("queue") && !r.private() {
		for _, l := range fine[:min(len(fine), maxGlimpse)] {
			add(k("downloading"), named(l))
		}
	}
	if r.shows("next") {
		for _, x := range coming[:min(len(coming), maxGlimpse)] {
			row := r.releaseRow(ctx, x)
			row.Name, row.After = join(x.Title, x.code), ""
			row.Values = row.Values[:1]
			add(k("next"), row)
		}
	}
	if len(r.view.Rows) == 0 {
		r.view.Rows = nil
	}
	r.foot(s)
	r.feeds()
	return nil
}
