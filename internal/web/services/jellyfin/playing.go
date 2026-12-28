package jellyfin

import (
	"cmp"
	"context"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// tick is how the server counts time, ten million a second.
const tick = 1e7

// session is somebody signed in from somewhere; the ones with an item are watching it.
type session struct {
	ID        string `json:"Id"`
	User      string `json:"UserName"`
	Device    string `json:"DeviceName"`
	Item      *item  `json:"NowPlayingItem"`
	PlayState struct {
		Position float64 `json:"PositionTicks"`
		Paused   bool    `json:"IsPaused"`
		Method   string  `json:"PlayMethod"`
	}
	Transcoding *struct {
		Bitrate float64
		Reasons []string `json:"TranscodeReasons"`
	} `json:"TranscodingInfo"`
}

// converted says whether the server is making another version of it to send. One
// that only changes the container is sent as it is.
func (s session) converted() bool { return s.PlayState.Method == "Transcode" && s.Transcoding != nil }

// rate is how much it takes to send it, in bits a second; 0 when that is not known.
func (s session) rate() float64 {
	if s.converted() {
		return s.Transcoding.Bitrate
	}
	sum := 0.0
	for _, m := range s.Item.MediaStreams {
		if m.Type == "Video" || m.Type == "Audio" {
			sum += m.BitRate
		}
	}
	return sum
}

// why is what the player could not take, in the order that says most.
func (s session) why() string {
	for _, w := range []struct{ part, key string }{
		{"Subtitle", "why_subtitles"}, {"Bitrate", "why_rate"}, {"Resolution", "why_rate"}, {"Audio", "why_audio"}, {"Video", "why_video"}, {"Container", "why_container"},
	} {
		if slices.ContainsFunc(s.Transcoding.Reasons, func(r string) bool { return strings.Contains(r, w.part) }) {
			return k(w.key)
		}
	}
	return k("how")
}

// sessions is what is playing now, in an order that does not change at each reading.
func (r *reading) sessions(ctx context.Context) ([]session, error) {
	var all []session
	if err := r.call(ctx, services.Request{Path: "/Sessions", Max: maxSessions}, &all); err != nil {
		return nil, err
	}
	all = slices.DeleteFunc(all, func(s session) bool { return s.Item == nil || !r.shown(s.Item.Path) })
	slices.SortFunc(all, func(a, b session) int {
		if a.PlayState.Paused != b.PlayState.Paused {
			if a.PlayState.Paused {
				return 1
			}
			return -1
		}
		return cmp.Or(cmp.Compare(a.User, b.User), cmp.Compare(a.Device, b.Device), cmp.Compare(a.ID, b.ID))
	})
	return all, nil
}

// streams puts the figures of what is playing and says it in the foot.
func (r *reading) streams(now []session) {
	playing, paused, converting, rate := 0.0, 0.0, 0.0, 0.0
	known := false
	for _, s := range now {
		if s.PlayState.Paused {
			paused++
			continue
		}
		playing++
		if s.converted() {
			converting++
		}
		if v := s.rate(); v > 0 {
			rate += v
			known = true
		}
	}
	tone := ""
	if playing > 0 {
		tone = "accent"
	}
	r.kpi("playing", services.KPI{Label: k("playing"), Value: services.Num(playing), Tone: tone})
	r.kpi("converting", services.KPI{Label: k("converting"), Value: services.Num(converting)})
	bits := services.KPI{Label: k("rate"), Unit: "Mb/s"}
	if known || playing == 0 {
		mb := rate / 1e6
		bits.Value = services.Num(mb)
		if mb > 0 && mb < 10 {
			bits.Decimals = 1
		}
	}
	r.kpi("rate", bits)

	st := services.Status{Tone: "ok", Text: k("idle")}
	if len(now) > 0 {
		st = services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("playing"), Value: playing}}}
		if paused > 0 {
			st.Facts = append(st.Facts, services.Fact{Label: labelPauses, Value: paused})
		}
	}
	r.say(st)
}

// kinds is what is said of a thing whose title is not to be shown.
var kinds = map[string]string{
	"Movie": "kind_movie", "Episode": "kind_episode", "Audio": "kind_music", "AudioBook": "kind_book", "Book": "kind_book",
	"TvChannel": "kind_tv", "Program": "kind_tv", "LiveTvChannel": "kind_tv", "LiveTvProgram": "kind_tv",
}

// row is a thing of the list, with what may be said of it. What may not is left
// out here: it never reaches the page.
func (r *reading) row(ctx context.Context, i item, user, device string) services.Row {
	var out services.Row
	if r.shows("titles") {
		out.Name = i.Name
		if i.Type == "Episode" && i.Series != "" {
			out.Name = join(i.Series, i.episode())
		}
		out.Face = r.cover(ctx, i, 72)
	} else if key, known := kinds[i.Type]; known {
		out.Label = k(key)
	} else {
		out.Label = k("kind_video")
	}
	if !r.shows("users") {
		user = ""
	}
	if !r.shows("devices") {
		device = ""
	}
	out.After = join(user, device)
	return out
}

const maxRows = 60

func (r *reading) playingView(ctx context.Context) error {
	now, err := r.sessions(ctx)
	if err != nil {
		return err
	}
	r.streams(now)
	r.view.Rows = []services.Row{}
	if len(now) == 0 {
		if r.shows("last") {
			return r.lastWatched(ctx)
		}
		return nil
	}
	for _, s := range now[:min(len(now), maxRows)] {
		row := r.row(ctx, *s.Item, s.User, s.Device)
		row.Tone = "ok"
		how := services.RowValue{Title: k("how"), Text: k("direct")}
		switch {
		case s.PlayState.Paused:
			row.Tone, how.Text = "off", labelPaused
		case s.converted():
			how = services.RowValue{Title: s.why(), Text: k("converted")}
		}
		// A pause is said in any case: without it, it would pass for playing.
		if r.shows("method") || s.PlayState.Paused {
			row.Values = append(row.Values, how)
		}
		// A channel has no end to be on the way to.
		if s.Item.Ticks > 0 {
			at := min(s.PlayState.Position, s.Item.Ticks)
			if r.shows("progress") {
				row.Progress = services.Num(math.Round(at / s.Item.Ticks * 100))
				row.Values = append(row.Values, services.RowValue{Title: k("progress"), Value: services.Num(at / tick), Of: services.Num(s.Item.Ticks / tick), Kind: services.KindMinutes})
			}
		}
		r.view.Rows = append(r.view.Rows, row)
	}
	return nil
}

/* --------------------------------------------------------------- what was seen */

// play is one time somebody began to watch or listen to something.
type play struct {
	Type string
	Item string    `json:"ItemId"`
	User string    `json:"UserId"`
	At   time.Time `json:"Date"`
}

const (
	chartDays = 14
	// maxPlays is how many entries of the log are asked for: some 300 bytes each.
	maxPlays = 4000
	// maxTitles is how many titles are looked up at once.
	maxTitles = 100
)

// played is what was played in the last days, the newest first, and how many days
// that covers: the log may be kept for less, or have more than was asked for.
func (r *reading) played(ctx context.Context) ([]play, int, error) {
	type log struct {
		plays []play
		days  int
	}
	from := day(r.now).AddDate(0, 0, 1-chartDays)
	got, err := remember(ctx, r.conn, keep.slow, "played", func() (log, error) {
		out := log{days: chartDays}
		var doc struct {
			Items            []play
			TotalRecordCount int
		}
		if err := r.get(ctx, "/System/ActivityLog/Entries", url.Values{
			"minDate": {from.UTC().Format(time.RFC3339)}, "hasUserId": {"true"}, "limit": {strconv.Itoa(maxPlays)},
		}, &doc); err != nil {
			return out, err
		}
		var kept struct{ ActivityLogRetentionDays *int }
		if err := r.get(ctx, "/System/Configuration", nil, &kept); err != nil {
			return out, err
		}
		if n := kept.ActivityLogRetentionDays; n != nil && *n > 0 {
			out.days = min(out.days, *n)
		}
		newestFirst(doc.Items, func(p play) time.Time { return p.At })
		if n := len(doc.Items); n > 0 && n < doc.TotalRecordCount {
			// The day it was cut in is not whole: the count begins the next one.
			whole := day(doc.Items[n-1].At.In(r.now.Location())).AddDate(0, 0, 1)
			out.days = min(out.days, int(math.Round(day(r.now).Sub(whole).Hours()/24))+1)
		}
		for _, p := range doc.Items {
			if p.Type == "VideoPlayback" || p.Type == "AudioPlayback" {
				out.plays = append(out.plays, p)
			}
		}
		return out, nil
	})
	if err != nil {
		return nil, 0, err
	}
	plays := got.plays
	if r.hides() {
		// Which library each was in is not in the log.
		about, err := r.titles(ctx, plays)
		if err != nil {
			return nil, 0, err
		}
		plays = slices.DeleteFunc(slices.Clone(plays), func(p play) bool { return !r.known(about, p) })
	}
	return plays, max(1, got.days), nil
}

// known says whether what was played may be shown. One the server no longer has
// could have been in a library that is left out.
func (r *reading) known(about map[string]item, p play) bool {
	i, has := about[p.Item]
	return has && r.shown(i.Path)
}

// titles looks up what was played.
func (r *reading) titles(ctx context.Context, plays []play) (map[string]item, error) {
	var ids []string
	seen := map[string]bool{}
	for _, p := range plays {
		if p.Item != "" && !seen[p.Item] {
			seen[p.Item] = true
			ids = append(ids, p.Item)
		}
	}
	slices.Sort(ids)
	out := map[string]item{}
	for some := range slices.Chunk(ids, maxTitles) {
		list := strings.Join(some, ",")
		doc, err := remember(ctx, r.conn, keep.slow, "titles/"+list, func() (doc items, err error) {
			err = r.get(ctx, "/Items", url.Values{"ids": {list}, "fields": {"Path"}, "enableUserData": {"false"}, "enableTotalRecordCount": {"false"},
				"enableImageTypes": {"Primary"}, "imageTypeLimit": {"1"}}, &doc)
			return
		})
		if err != nil {
			return nil, err
		}
		for _, i := range doc.Items {
			out[i.ID] = i
		}
	}
	return out, nil
}

// maxLast is how many of the last things watched are listed when nobody is.
const maxLast = 10

func (r *reading) lastWatched(ctx context.Context) error {
	plays, _, err := r.played(ctx)
	if err != nil {
		return err
	}
	// The same person going back to the same thing is one.
	var last []play
	for _, p := range plays {
		if len(last) == maxLast {
			break
		}
		if !slices.ContainsFunc(last, func(q play) bool { return q.Item == p.Item && q.User == p.User }) {
			last = append(last, p)
		}
	}
	if len(last) == 0 {
		return nil
	}
	var (
		about  map[string]item
		people map[string]person
	)
	if err := services.Together(
		func() (err error) { about, err = r.titles(ctx, last); return },
		func() (err error) {
			if r.shows("users") {
				people, err = r.people(ctx)
			}
			return
		},
	); err != nil {
		return err
	}
	for _, p := range last {
		i, has := about[p.Item]
		if !has {
			continue
		}
		row := r.row(ctx, i, people[p.User].Name, "")
		row.Tone = "off"
		row.Values = []services.RowValue{{Title: k("seen"), Value: ms(p.At), Kind: services.KindSince}}
		r.view.Rows = append(r.view.Rows, row)
	}
	return nil
}

func (r *reading) playsChart(plays []play, days int) services.Chart {
	from := day(r.now).AddDate(0, 0, 1-days)
	points, times := make([]*float64, days), make([]int64, days)
	for i := range points {
		points[i], times[i] = services.Num(0), from.AddDate(0, 0, i).UnixMilli()
	}
	for _, p := range plays {
		// By rounding: a day the clocks change has 23 hours, or 25.
		if i := int(math.Round(day(p.At.In(r.now.Location())).Sub(from).Hours() / 24)); i >= 0 && i < days {
			*points[i]++
		}
	}
	title := labelDays
	if days != chartDays {
		title = k("plays_option")
	}
	return services.Chart{Key: "plays", Kind: "bars", Title: title, Times: times,
		Series: []services.Series{{Label: k("plays"), Tone: "accent", Points: points}}}
}

/* ------------------------------------------------------------------- people */

type person struct {
	ID   string `json:"Id"`
	Name string
	Last time.Time `json:"LastActivityDate"`
}

func (r *reading) people(ctx context.Context) (map[string]person, error) {
	return remember(ctx, r.conn, keep.quick, "people", func() (map[string]person, error) {
		var all []person
		if err := r.get(ctx, "/Users", nil, &all); err != nil {
			return nil, err
		}
		out := map[string]person{}
		for _, p := range all {
			out[p.ID] = p
		}
		return out, nil
	})
}

const maxWatchers = 5

// watchers is who began to watch or listen to most.
func watchers(plays []play, people map[string]person) services.List {
	n := map[string]float64{}
	for _, p := range plays {
		if who, known := people[p.User]; known {
			n[who.Name]++
		}
	}
	l := services.List{Key: "by_user", Title: k("by_user"), Items: []services.ListItem{}}
	for name, v := range n {
		l.Items = append(l.Items, services.ListItem{Label: name, Value: v})
	}
	slices.SortFunc(l.Items, func(a, b services.ListItem) int { return cmp.Compare(a.Label, b.Label) })
	highest(l.Items)
	l.Items = l.Items[:min(len(l.Items), maxWatchers)]
	return l
}
