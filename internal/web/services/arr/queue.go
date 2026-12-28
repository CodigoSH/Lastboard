package arr

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// thing is a series or a movie.
type thing struct {
	ID     int
	Title  string
	Images []struct{ CoverType string }
}

// cover is the address of its poster, small. The other path it is known by gives a
// page to sign in with, as if it were the picture.
func (r *reading) cover(ctx context.Context, t thing) string {
	if !slices.ContainsFunc(t.Images, func(i struct{ CoverType string }) bool { return i.CoverType == "poster" }) {
		return ""
	}
	return services.PictureWith(ctx, r.base, fmt.Sprintf("/api/v3/mediacover/%d/poster-250.jpg", t.ID), nil, r.auth)
}

func (r *reading) face(ctx context.Context, t thing) string {
	if !r.shows("faces") {
		return ""
	}
	return r.cover(ctx, t)
}

type episode struct {
	ID, SeasonNumber, EpisodeNumber int
	Title                           string
	AirDateUtc                      time.Time
	HasFile                         bool
	Series                          thing
}

func (e episode) code() string { return fmt.Sprintf("S%d E%d", e.SeasonNumber, e.EpisodeNumber) }

// record is one of the queue: a download, or one episode of the several it brings.
type record struct {
	ID                    int
	DownloadID, Title     string
	Status                string
	TrackedDownloadStatus string
	TrackedDownloadState  string
	ErrorMessage          string
	StatusMessages        []struct{ Messages []string }
	Size, SizeLeft        float64
	TimeLeft              string
	Series, Movie         *thing
	Episode               *episode
}

// load is one download.
type load struct {
	record
	episodes []episode
}

// queue is what is being downloaded.
func (r *reading) queue(ctx context.Context) ([]load, error) {
	q := url.Values{"pageSize": {"1000"}}
	if r.films {
		q.Set("includeMovie", "true")
		q.Set("includeUnknownMovieItems", "true")
	} else {
		q.Set("includeSeries", "true")
		q.Set("includeEpisode", "true")
		q.Set("includeUnknownSeriesItems", "true")
	}
	var all struct{ Records []record }
	if err := r.get(ctx, "/queue", q, &all); err != nil {
		return nil, err
	}
	var out []load
	at := map[string]int{}
	for _, x := range all.Records {
		id := cmp.Or(x.DownloadID, "record "+strconv.Itoa(x.ID))
		n, known := at[id]
		if !known {
			n = len(out)
			at[id] = n
			out = append(out, load{record: x})
		}
		if x.Episode != nil {
			out[n].episodes = append(out[n].episodes, *x.Episode)
		}
	}
	slices.SortStableFunc(out, func(a, b load) int {
		return cmp.Or(cmp.Compare(a.place(), b.place()), cmp.Compare(a.left(), b.left()))
	})
	return out, nil
}

// thing is what it is for; without one it is a download the service cannot place.
func (l load) thing() thing { return *cmp.Or(l.Series, l.Movie, &thing{Title: l.Title}) }

// code says which episodes it brings.
func (l load) code() string {
	if len(l.episodes) == 0 {
		return ""
	}
	order := func(a, b episode) int {
		return cmp.Or(cmp.Compare(a.SeasonNumber, b.SeasonNumber), cmp.Compare(a.EpisodeNumber, b.EpisodeNumber))
	}
	first, last := slices.MinFunc(l.episodes, order), slices.MaxFunc(l.episodes, order)
	switch {
	case first.SeasonNumber != last.SeasonNumber:
		return fmt.Sprintf("S%d–S%d", first.SeasonNumber, last.SeasonNumber)
	case first.EpisodeNumber != last.EpisodeNumber:
		return fmt.Sprintf("%s–E%d", first.code(), last.EpisodeNumber)
	}
	return first.code()
}

// trouble is what went wrong with it, in a word and a tone; "" when nothing did.
func (l load) trouble() (word, tone string) {
	state := strings.ToLower(l.TrackedDownloadState)
	switch {
	case strings.EqualFold(l.Status, "failed"), state == "failed", state == "failedpending", strings.EqualFold(l.TrackedDownloadStatus, "error"):
		return k("failed"), "bad"
	case state == "importblocked", state == "importfailed", state == "importpending" && strings.EqualFold(l.TrackedDownloadStatus, "warning"):
		return k("not_imported"), "warn"
	case strings.EqualFold(l.TrackedDownloadStatus, "warning"), strings.EqualFold(l.Status, "warning"), strings.EqualFold(l.Status, "downloadClientUnavailable"):
		return k("stuck"), "warn"
	}
	return "", ""
}

// why is the reason, as the service writes it.
func (l load) why() string {
	if l.ErrorMessage != "" {
		return clip(l.ErrorMessage)
	}
	for _, s := range l.StatusMessages {
		if len(s.Messages) > 0 {
			return clip(s.Messages[0])
		}
	}
	return ""
}

// clip keeps a text of the service from filling the tile.
func clip(s string) string {
	if r := []rune(strings.TrimSpace(s)); len(r) > 120 {
		return string(r[:119]) + "…"
	}
	return strings.TrimSpace(s)
}

// left is how many seconds it still needs: "00:06:12", or "1.06:12:00" from a day on.
func (l load) left() float64 {
	days, clock, some := strings.Cut(l.TimeLeft, ".")
	if !some || strings.Contains(days, ":") {
		days, clock = "0", l.TimeLeft
	}
	clock, _, _ = strings.Cut(clock, ".")
	total, _ := strconv.ParseFloat(days, 64)
	for i, part := range strings.Split(clock, ":") {
		n, err := strconv.ParseFloat(part, 64)
		if err != nil || i > 2 {
			return 0
		}
		total = total*[]float64{24, 60, 60}[i] + n
	}
	return total
}

// place orders them: what went wrong, what is coming in, what waits.
func (l load) place() int {
	_, tone := l.trouble()
	switch {
	case tone == "bad":
		return 0
	case tone != "":
		return 1
	case l.does() == "":
		return 2
	}
	return 3
}

// does is what a download is doing, in a word; "" while it comes in, which is said
// with what it still needs.
func (l load) does() string {
	switch strings.ToLower(l.Status) {
	case "queued", "delay", "fallback":
		return k("queued")
	case "paused":
		return "widget.service.homeassistant.paused"
	case "completed":
		return k("importing")
	}
	return ""
}

func (r *reading) loadRow(ctx context.Context, l load) services.Row {
	t := l.thing()
	row := services.Row{Name: t.Title, After: l.code(), Tone: "ok", Face: r.face(ctx, t)}
	if word, tone := l.trouble(); word != "" {
		row.Tone = tone
		row.Values = []services.RowValue{{Title: labelStatus, Text: word, Bad: tone == "bad"}}
		return row
	}
	says := services.RowValue{Title: k("left"), Kind: services.KindSpan, Value: services.Num(l.left())}
	if word := l.does(); word != "" || *says.Value == 0 {
		says = services.RowValue{Title: labelStatus, Text: cmp.Or(word, k("coming_in"))}
		if word != "" && word != k("importing") {
			row.Tone = "off"
		}
	}
	row.Values = []services.RowValue{says}
	if l.Size > 0 {
		row.Progress = services.Num(max(0, min(100, 100*(l.Size-l.SizeLeft)/l.Size)))
	}
	return row
}

/* ---------------------------------------------------------- what goes wrong */

// check is one of the things the service warns of.
type check struct{ Source, Type, Message string }

// ofClients are the ones about a download client that does not answer.
func (c check) ofClients() bool {
	return c.Source == "DownloadClientCheck" || c.Source == "DownloadClientStatusCheck"
}

// client is a download client that does not work.
type client struct {
	name, why string
	silent    bool // it did not even answer
}

// state is everything that may need somebody.
type state struct {
	loads   []load
	checks  []check
	clients []client
}

func (r *reading) state(ctx context.Context) (state, error) {
	var s state
	err := services.Together(
		func() (err error) { s.loads, err = r.queue(ctx); return },
		func() error {
			var all []check
			if err := r.get(ctx, "/health", nil, &all); err != nil {
				return err
			}
			for _, c := range all {
				if t := strings.ToLower(c.Type); t == "warning" || t == "error" {
					s.checks = append(s.checks, c)
				}
			}
			return nil
		},
	)
	// With its download client down the queue is empty and nothing is said of it, not
	// even among the warnings, until it has been so for a while.
	if err == nil && len(s.loads) == 0 && !slices.ContainsFunc(s.checks, check.ofClients) {
		s.clients = r.clients(ctx)
	}
	return s, err
}

// blind: an empty queue is not that there is nothing to download.
func (s state) blind() bool {
	return len(s.loads) == 0 && (len(s.clients) > 0 || slices.ContainsFunc(s.checks, check.ofClients))
}

// troubled are the downloads that went wrong, and fine the others.
func (s state) troubled() (troubled, fine []load) {
	for _, l := range s.loads {
		if word, _ := l.trouble(); word != "" {
			troubled = append(troubled, l)
		} else {
			fine = append(fine, l)
		}
	}
	return
}

// The download clients are tried seldom: each time the service signs in to them, and
// one that has the password wrong would end up shut out. A slow one is not waited for
// as long as a reading.
var (
	clientsKept = util.NewTTLCache[place, []client](5*time.Minute, 256)
	clientsWait = 4 * time.Second
)

// clients are the ones that do not work. Not knowing is not a failure.
func (r *reading) clients(ctx context.Context) []client {
	at := r.place(ctx)
	if kept, _, ok := clientsKept.Get(at); ok {
		return kept
	}
	var all []struct {
		ID     int
		Enable bool
		Name   string
	}
	if r.get(ctx, "/downloadclient", nil, &all) != nil {
		return nil
	}
	all = slices.DeleteFunc(all, func(c struct {
		ID     int
		Enable bool
		Name   string
	}) bool {
		return !c.Enable
	})
	var out []client
	if len(all) > 0 {
		var tried []struct {
			ID                 int
			IsValid            bool
			ValidationFailures []struct{ ErrorMessage string }
		}
		short, cancel := context.WithTimeout(ctx, clientsWait)
		defer cancel()
		a, err := r.call(short, services.Request{Method: http.MethodPost, Path: "/downloadclient/testall"})
		switch {
		case ctx.Err() != nil:
			return nil
		case errors.Is(short.Err(), context.DeadlineExceeded):
			// Which one kept it waiting is only known when there is no other.
			if len(all) == 1 {
				out = []client{{name: all[0].Name, silent: true}}
			}
		case err != nil || json.Unmarshal(a.Body, &tried) != nil:
			return nil
		}
		for _, t := range tried {
			for _, c := range all {
				if t.ID == c.ID && !t.IsValid {
					bad := client{name: c.Name}
					if len(t.ValidationFailures) > 0 {
						bad.why = clip(t.ValidationFailures[0].ErrorMessage)
						bad.silent = strings.Contains(strings.ToLower(bad.why), "connect")
					}
					out = append(out, bad)
				}
			}
		}
	}
	clientsKept.Put(at, out, nil)
	return out
}

func (c client) word() string {
	if c.silent {
		return k("silent")
	}
	return k("failing")
}

// warnings are the rows of the clients that do not work and of what the service warns of.
func (s state) warnings(all bool) (out []services.Row) {
	for _, c := range s.clients {
		out = append(out, services.Row{Name: c.name, After: c.why, Tone: "bad", Values: []services.RowValue{{Title: labelStatus, Text: c.word(), Bad: true}}})
	}
	for _, c := range s.checks {
		if !all && !c.ofClients() {
			continue
		}
		row := services.Row{Name: clip(c.Message), Tone: "warn", Values: []services.RowValue{{Title: labelStatus, Text: k("warning")}}}
		if strings.EqualFold(c.Type, "error") {
			row.Tone, row.Values[0].Text, row.Values[0].Bad = "bad", "widget.service.homeassistant.error", true
		}
		out = append(out, row)
	}
	return
}

// foot says how everything is, or that it is there to whom may not know more.
func (r *reading) foot(s state) {
	troubled, _ := s.troubled()
	n := len(troubled) + len(s.checks) + len(s.clients)
	switch {
	case r.private():
		r.view.Status = services.Status{Tone: "ok", Text: k("connected")}
	case n == 0:
		r.view.Status = services.Status{Tone: "ok", Text: "attention.all_good"}
	case n == 1 && len(s.clients) == 1:
		st := services.Status{Tone: "warn", Text: k("client_failing"), Name: s.clients[0].name}
		if s.clients[0].silent {
			st.Text = k("client_silent")
		}
		r.view.Status = st
	default:
		r.view.Status = services.Status{Tone: "warn", Facts: []services.Fact{{Label: k("attention"), Value: float64(n)}}}
	}
}

// downloads is the view of the queue.
func (r *reading) downloads(ctx context.Context) error {
	if r.private() {
		r.notice("private_queue")
		return nil
	}
	s, err := r.state(ctx)
	if err != nil {
		return err
	}
	_, fine := s.troubled()
	r.view.Rows = append([]services.Row{}, s.warnings(false)...)
	for _, l := range s.loads[:min(len(s.loads), maxRows)] {
		row := r.loadRow(ctx, l)
		if word, _ := l.trouble(); word != "" {
			row.After = join(row.After, l.why())
		} else if r.shows("weight") && l.Size > 0 {
			row.Values = append(row.Values, services.RowValue{Title: labelSize, Kind: services.KindBytes, Value: services.Num(l.Size)})
		}
		r.view.Rows = append(r.view.Rows, row)
	}
	count := services.KPI{Key: "count", Label: k("downloading"), Mini: true}
	if !s.blind() {
		count.Value = services.Num(float64(len(fine)))
	}
	r.view.KPIs = []services.KPI{count}
	r.foot(s)
	if len(s.loads) == 0 && r.view.Status.Tone == "ok" {
		r.view.Status.Text = k("no_downloads")
	}
	r.feeds()
	return nil
}

func (r *reading) feeds() {
	if r.shows("act_feeds") {
		r.view.Actions = []string{actFeeds}
	}
}

func (r *reading) notice(name string) {
	r.view = services.View{Notice: &services.Notice{Title: k("private"), Text: k(name)}, Status: services.Status{Tone: "ok"}}
}

// join puts together what is said small beside a name.
func join(parts ...string) string {
	return strings.Join(slices.DeleteFunc(parts, func(s string) bool { return s == "" }), " · ")
}
