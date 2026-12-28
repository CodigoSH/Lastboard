// Package arr is Sonarr and Radarr, which are one program told apart by what they
// look after, series or movies, and share an API: what is coming, what is being
// downloaded, what is missing, what went wrong, and the buttons that search.
//
// Everything goes through the API of its version 3, which later ones keep, with the
// key of Settings → General. There is only that key and it may do anything, so what
// this package asks for is what decides what it does: it reads, checks the feeds and
// searches. It never deletes, removes a download or changes a setting.
//
//	GET  /api/v3/system/status          which of the two it is, and its version
//	GET  /api/v3/queue                  the downloads; a season is one record per episode
//	GET  /api/v3/calendar?start=&end=   what comes out
//	GET  /api/v3/wanted/missing         the episodes that are missing
//	GET  /api/v3/{series,movie}         the whole library
//	GET  /api/v3/{health,rootfolder,history,downloadclient}
//	GET  /api/v3/mediacover/{id}/poster-250.jpg
//	POST /api/v3/downloadclient/testall whether the download clients answer
//	POST /api/v3/command                {"name": "RssSync"}; GET /command/{id} is how it goes
package arr

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

func init() {
	services.Register(sonarr)
	services.Register(radarr)
}

// adapter is one of the two.
type adapter struct {
	id, name, port string
	films          bool
}

var (
	sonarr = adapter{id: "sonarr", name: "Sonarr", port: "8989"}
	radarr = adapter{id: "radarr", name: "Radarr", port: "7878", films: true}
)

// clock is the time, which the tests stop.
var clock = time.Now

// k is a translation key of these services.
func k(name string) string { return "widget.service.arr." + name }

// of is the key of what the two say of their own things: an episode, a movie.
func (a adapter) of(name string) string {
	if a.films {
		return k(name + "_movies")
	}
	return k(name + "_episodes")
}

const (
	viewSummary = "summary"
	viewNext    = "next"
	viewCovers  = "covers"
	viewQueue   = "queue"
	viewMissing = "missing"

	coversNext   = "next"
	coversRecent = "recent"

	actFeeds     = "feeds"
	actSearchAll = "search_all"
	actSearch    = "search"

	labelStatus = "widget.service.pbs.status_option"
	labelWhen   = "widget.service.pbs.when"
	labelSize   = "widget.service.pbs.size"
)

func (a adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		rows    = "widget.service.pbs.group_rows"
		covers  = "widget.service.jellyfin.group_covers"
		foot    = "widget.service.group_foot"
		actions = "widget.service.group_actions"
		view    = "widget.service.pbs.view"
	)
	opt := func(key, label, group string, on bool, views ...string) services.Option {
		return services.Option{Key: key, Label: label, Group: group, Default: on, Views: views}
	}
	things, days := "widget.service.jellyfin.series", "7"
	if a.films {
		// A movie is known months before, and one week is often empty.
		things, days = "widget.service.jellyfin.movies", "30"
	}
	return services.Schema{
		ID: a.id, Name: a.name, Icon: a.id, URLHint: "http://192.168.1.2:" + a.port,
		Category: services.CategoryMedia, About: a.of("about"),
		Fields: []services.Field{
			{Key: "key", Kind: services.FieldSecret, Label: "widget.api.key_apikey", Hint: k("key_hint")},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: view, Group: view, Default: viewSummary, Choices: []services.Choice{
				{Value: viewSummary, Label: "widget.service.pbs.view_summary"}, {Value: viewNext, Label: k("next")},
				{Value: viewCovers, Label: covers}, {Value: viewQueue, Label: k("downloads")}, {Value: viewMissing, Label: k("missing_view")},
			}},
			{Key: "days", Kind: services.FieldSelect, Label: k("days"), Group: rows, Default: days, Views: []string{viewNext},
				Choices: []services.Choice{{Value: "7", Label: "7"}, {Value: "14", Label: "14"}, {Value: "30", Label: "30"}}},
			{Key: "covers", Kind: services.FieldSelect, Label: k("which"), Group: covers, Default: coversNext, Views: []string{viewCovers},
				Choices: []services.Choice{{Value: coversNext, Label: k("next")}, {Value: coversRecent, Label: k("recent")}}},
		},
		Options: []services.Option{
			opt("downloading", k("downloading"), figures, true, viewSummary),
			opt("missing", k("missing_view"), figures, true, viewSummary),
			opt("week", "widget.service.jellyfin.week", figures, true, viewSummary),
			opt("library", things, figures, true, viewSummary),
			opt("size", k("size_option"), figures, false, viewSummary),
			opt("free", "widget.api.label.freespace", figures, true, viewSummary),
			opt("attention", k("attention"), rows, true, viewSummary),
			opt("queue", k("downloads"), rows, true, viewSummary),
			opt("next", k("next"), rows, true, viewSummary),
			opt("faces", k("faces"), rows, true, viewSummary, viewNext, viewQueue, viewMissing),
			opt("have", k("have"), rows, true, viewNext),
			opt("weight", labelSize, rows, true, viewQueue),
			opt("caption", k("caption"), covers, true, viewCovers),

			opt("guests", k("guests"), "widget.service.jellyfin.group_privacy", false),

			opt("status", labelStatus, foot, true),
			opt("version", "widget.service.version", foot, true),
			opt("link", "widget.service.link", foot, true),
			opt("act_feeds", k("feeds"), actions, true, viewSummary, viewQueue),
			opt("act_search", k("search_option"), actions, true, viewMissing),
		},
		Actions: []services.Action{
			// It says nothing when done: the tile does, with what it found among the downloads.
			{ID: actFeeds, Label: k("feeds"), Icon: "play", Option: "act_feeds", Busy: k("feeds_busy")},
			{ID: actSearchAll, Label: k("search_all"), Icon: "search", Option: "act_search", Busy: k("searching"), Done: k("search_done"),
				Confirm: &services.Confirm{Title: k("search_all_title"), Text: a.of("search_all_text"), Button: k("search_all")}},
			{ID: actSearch, Label: k("search"), Icon: "search", Row: true, Option: "act_search", Busy: k("searching"), Done: k("search_done")},
		},
		Refresh: []int{30, 60, 300}, RefreshDefault: 60,
	}
}

/* ------------------------------------------------------------------ talking */

// maxReply is what a library of 4,000 movies takes (7.8 MB), with room to spare.
const maxReply = 32 << 20

// conn is one widget's way to its service.
type conn struct {
	base string
	auth http.Header
}

func connect(c services.Config) conn {
	return conn{base: c.URL, auth: http.Header{"X-Api-Key": {c.Secrets["key"]}}}
}

// call gives the status besides the answer, for whoever has something to read in a 400.
func (cn conn) call(ctx context.Context, q services.Request) (services.Reply, error) {
	if cn.auth.Get("X-Api-Key") == "" {
		return services.Reply{}, services.ErrAuthRequired
	}
	q.Path, q.Header, q.Max = "/api/v3"+q.Path, cn.auth, maxReply
	r, err := services.Call(ctx, cn.base, q)
	switch {
	case err != nil:
		return r, err
	case r.Status == http.StatusUnauthorized || r.Status == http.StatusForbidden:
		return r, services.ErrAuthRejected
	case r.Status == http.StatusTooManyRequests || r.Status >= 500:
		return r, services.ErrUnreachable
	}
	return r, nil
}

func (cn conn) get(ctx context.Context, path string, query url.Values, into any) error {
	r, err := cn.call(ctx, services.Request{Path: path, Query: query})
	if err != nil {
		return err
	}
	// Another program answers with a page of its own.
	if r.Status != http.StatusOK || json.Unmarshal(r.Body, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

// place is one service seen with one key and one reach, for what is kept longer
// than a reading. The key is hashed, as in the cache of readings.
type place struct {
	base         string
	key          [sha256.Size]byte
	internetOnly bool
}

func (cn conn) place(ctx context.Context) place {
	return place{cn.base, sha256.Sum256([]byte(cn.auth.Get("X-Api-Key"))), util.IsInternetOnly(ctx)}
}

/* ------------------------------------------------------------------ reading */

// reading is one look at a service for one widget.
type reading struct {
	adapter
	conn
	c    services.Config
	s    services.Schema
	now  time.Time
	view services.View
}

func (r *reading) shows(key string) bool { return r.c.Shows(r.s, key) }

// private: it is read for a guest, and the owner did not say they may see the
// names of what is downloaded and of what is missing.
func (r *reading) private() bool { return r.c.Guest && !r.shows("guests") }

func (r *reading) kpi(key string, f services.KPI) {
	if r.shows(key) {
		f.Key = key
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	r := &reading{adapter: a, conn: connect(c), c: c, s: a.Schema(), now: clock()}
	view := c.Value(r.s, services.FieldView)
	part := map[string]func(context.Context) error{
		viewNext: r.next, viewCovers: r.covers, viewQueue: r.downloads, viewMissing: r.missing,
	}[view]
	if part == nil {
		part = r.summary
	}
	// Which of the two it is goes first: each answers most of what is asked of the other.
	var about struct{ AppName, Version string }
	if err := r.get(ctx, "/system/status", nil, &about); err != nil {
		return services.View{}, err
	}
	if about.AppName != a.name {
		return services.View{}, services.ErrUnsupported
	}
	if err := part(ctx); err != nil {
		return services.View{}, err
	}
	if r.view.Notice != nil {
		return r.view, nil
	}
	if r.shows("version") {
		// "4.0.20.3014": the last number is the build's.
		r.view.Note = "v" + strings.Join(strings.SplitN(about.Version, ".", 4)[:min(3, strings.Count(about.Version, ".")+1)], ".")
	}
	if r.shows("link") {
		r.view.Link = r.base
	}
	if !r.shows("status") {
		r.view.Status = services.Status{Tone: r.view.Status.Tone}
	}
	return r.view, nil
}

/* ------------------------------------------------------------------- acting */

// searchWait is how long a search is waited for. It goes on whether or not anybody
// waits; look is how often it is asked about, which the tests shorten.
var searchWait, look = 75 * time.Second, 500 * time.Millisecond

func (a adapter) Act(ctx context.Context, c services.Config, action, _ string) error {
	switch action {
	case actFeeds:
		return connect(c).command(ctx, map[string]any{"name": "RssSync"})
	case actSearchAll:
		if a.films {
			return connect(c).command(ctx, map[string]any{"name": "MissingMoviesSearch"})
		}
		return connect(c).command(ctx, map[string]any{"name": "MissingEpisodeSearch", "monitored": true})
	}
	return fmt.Errorf("%s: no action %q", a.id, action)
}

// ActOn searches for one episode or movie, if it is one that is missing.
func (a adapter) ActOn(ctx context.Context, c services.Config, action, on, _ string) error {
	id, err := strconv.Atoi(on)
	if err != nil || id <= 0 || action != actSearch {
		return services.ErrRefused
	}
	cn := connect(c)
	path, body := "/episode/", map[string]any{"name": "EpisodeSearch", "episodeIds": []int{id}}
	if a.films {
		path, body = "/movie/", map[string]any{"name": "MoviesSearch", "movieIds": []int{id}}
	}
	r, err := cn.call(ctx, services.Request{Path: path + strconv.Itoa(id)})
	if err != nil {
		return err
	}
	var it struct{ HasFile, Monitored bool }
	if r.Status != http.StatusOK || json.Unmarshal(r.Body, &it) != nil || it.HasFile || !it.Monitored {
		return services.ErrRefused
	}
	return cn.command(ctx, body)
}

// grabbed is how many a search sent to be downloaded, which it only says in words.
var grabbed = regexp.MustCompile(`(\d+) reports? downloaded`)

// command asks for something and waits until it is done.
func (cn conn) command(ctx context.Context, body map[string]any) error {
	b, _ := json.Marshal(body)
	r, err := cn.call(ctx, services.Request{Method: http.MethodPost, Path: "/command", Body: b})
	if err != nil {
		return err
	}
	var is struct {
		ID              int
		Status, Message string
	}
	if r.Status >= 300 || json.Unmarshal(r.Body, &is) != nil || is.ID == 0 {
		return services.ErrRefused
	}
	ctx, cancel := context.WithTimeout(ctx, searchWait)
	defer cancel()
	path := "/command/" + strconv.Itoa(is.ID)
	for {
		switch is.Status {
		case "completed":
			if n := grabbed.FindStringSubmatch(is.Message); n != nil && n[1] == "0" {
				return services.ErrNothing
			}
			return nil
		case "failed", "aborted", "cancelled", "orphaned":
			return services.ErrRefused
		}
		select {
		case <-ctx.Done():
			return nil
		case <-time.After(look):
		}
		// A look that fails is not the last one, unless the key stopped being good.
		if err := cn.get(ctx, path, nil, &is); errors.Is(err, services.ErrAuthRejected) {
			return err
		}
	}
}
