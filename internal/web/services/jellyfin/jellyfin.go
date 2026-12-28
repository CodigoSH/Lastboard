// Package jellyfin is the Jellyfin service: who is watching what and how it is
// sent, what was added lately with its covers, the libraries, and how the server
// is, each in a view of its own.
//
// Everything goes through the server's own API with an API key, and only reads,
// but for the one action:
//
//	GET  /System/Info                     its version, whether it waits for a restart
//	GET  /Library/VirtualFolders          the libraries and the folders of each
//	GET  /Sessions                        what is playing
//	GET  /Items                           how many there are, and the newest
//	GET  /Users                           their names, and who was in today
//	GET  /System/ActivityLog/Entries      what was played, and when
//	GET  /System/Configuration            how long that log is kept
//	GET  /System/Info/Storage             the room left (10.11 or later)
//	GET  /ScheduledTasks                  its own chores
//	GET  /Items/{id}/Images/Primary       a cover; the server gives it without a key
//	POST /Library/Refresh                 looks for new content
//
// A key is always an administrator's. The token of an ordinary person is answered
// too, with their own sessions alone and no word that there are more: the
// libraries, which only an administrator is told of, are read first so that is said.
package jellyfin

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// clock is what time it is; the tests stop it.
var clock = time.Now

// k is a translation key of this service.
func k(name string) string { return "widget.service.jellyfin." + name }

// What the board already has a word for.
const (
	labelView     = "widget.service.pbs.view"
	labelSummary  = "widget.service.pbs.view_summary"
	labelServer   = "widget.service.pbs.view_server"
	labelRows     = "widget.service.pbs.group_rows"
	labelStatus   = "widget.service.pbs.status_option"
	labelDays     = "widget.service.pbs.days_14"
	labelWhen     = "widget.service.pbs.when"
	labelDuration = "widget.service.pbs.duration"
	labelFailed   = "widget.service.pbs.failed_when"
	labelDisk     = "widget.proxmox.disk"
	labelUsers    = "settings.users"
	labelKey      = "widget.api.key_apikey"
	labelRunning  = "docker.state_running"
	labelPaused   = "docker.state_paused"
	labelPauses   = "dockerpage.why_paused"
)

// The views, by the value of the field that chooses one.
const (
	viewSummary = "summary"
	viewPlaying = "playing"
	viewRecent  = "recent"
	viewLibrary = "library"
	viewServer  = "server"
)

func (adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		chart   = "widget.service.group_chart"
		lists   = "widget.service.group_lists"
		foot    = "widget.service.group_foot"
		actions = "widget.service.group_actions"
	)
	covers, privacy := k("group_covers"), k("group_privacy")
	opt := func(key, label, group string, views ...string) services.Option {
		return services.Option{Key: key, Label: label, Group: group, Default: true, Views: views}
	}
	return services.Schema{
		ID: "jellyfin", Name: "Jellyfin", Icon: "jellyfin", URLHint: "http://192.168.1.7:8096",
		Category: services.CategoryMedia, About: k("about"),
		Fields: []services.Field{
			{Key: "key", Kind: services.FieldSecret, Label: labelKey, Hint: k("key_hint")},
			{Key: "libraries", Kind: services.FieldPick, Label: k("libraries"), Hint: k("libraries_hint"), Ask: true},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: labelView, Group: labelView, Default: viewSummary, Choices: []services.Choice{
				{Value: viewSummary, Label: labelSummary}, {Value: viewPlaying, Label: k("playing")}, {Value: viewRecent, Label: k("view_recent")},
				{Value: viewLibrary, Label: k("view_library")}, {Value: viewServer, Label: labelServer},
			}},
		},
		Options: []services.Option{
			opt("playing", k("playing"), figures, viewSummary, viewPlaying),
			opt("converting", k("converting"), figures, viewSummary, viewPlaying),
			opt("rate", k("rate"), figures, viewSummary, viewPlaying),
			opt("movies", k("movies"), figures, viewSummary, viewLibrary),
			opt("series", k("series"), figures, viewSummary, viewLibrary),
			opt("episodes", k("episodes"), figures, viewLibrary),
			opt("songs", k("songs"), figures, viewSummary, viewLibrary),
			opt("plays", k("plays_option"), chart, viewSummary),
			opt("by_library", k("by_library"), lists, viewSummary, viewLibrary),
			opt("by_user", k("by_user"), lists, viewSummary),
			opt("space", k("space"), lists, viewLibrary),

			opt("progress", k("progress"), labelRows, viewPlaying),
			opt("method", k("method"), labelRows, viewPlaying),
			opt("last", k("last_option"), labelRows, viewPlaying),

			opt("caption", k("caption"), covers, viewRecent),
			opt("links", k("links"), covers, viewRecent),

			opt("tasks_failed", k("tasks_failed"), figures, viewServer),
			opt("disk", labelDisk, figures, viewServer),
			opt("today", k("users_today"), figures, viewServer),

			opt("titles", k("titles"), privacy, viewPlaying),
			opt("users", labelUsers, privacy, viewSummary, viewPlaying),
			opt("devices", k("devices"), privacy, viewPlaying),

			opt("status", labelStatus, foot),
			opt("version", "widget.service.version", foot),
			opt("link", "widget.service.link", foot),
			{Key: "act_scan", Label: k("scan"), Group: actions, Default: false},
		},
		Actions: []services.Action{{
			ID: "scan", Label: k("scan"), Icon: "play", Option: "act_scan", Busy: k("scanning"), Done: k("scan_done"),
		}},
		Refresh: []int{15, 30, 60, 300}, RefreshDefault: 30,
	}
}

/* ------------------------------------------------------------------ talking */

// conn is one widget's way to its server.
type conn struct {
	base string
	auth http.Header
}

func connect(c services.Config) (conn, error) {
	key := strings.TrimSpace(c.Secrets["key"])
	if key == "" {
		return conn{}, services.ErrAuthRequired
	}
	// What would close the quotes it goes in, or the header, is not a key.
	if strings.ContainsAny(key, "\"\\\r\n\x00") {
		return conn{}, services.ErrAuthRejected
	}
	// Not X-Emby-Token nor ?api_key=: the server no longer takes them from 12.0 on.
	return conn{base: c.URL, auth: http.Header{"Authorization": {`MediaBrowser Token="` + key + `"`}}}, nil
}

// errMissing is a path this version of the server does not have.
var errMissing = errors.New("missing")

// maxSessions is what the list of sessions may weigh: each carries the whole
// queue of who is listening, and a long one passes the usual limit by itself.
const maxSessions = 16 << 20

func (cn conn) call(ctx context.Context, r services.Request, into any) error {
	r.Header = cn.auth
	a, err := services.Call(ctx, cn.base, r)
	if err != nil {
		return err
	}
	switch {
	case a.Status >= 200 && a.Status < 300:
	case a.Status == http.StatusUnauthorized:
		return services.ErrAuthRejected
	case a.Status == http.StatusForbidden:
		return services.ErrReadOnly
	// While it starts it answers everything with a page that says so. A proxy in
	// front of a server that is down answers 503 too, with a page that is not its.
	case a.Status == http.StatusServiceUnavailable && bytes.Contains(a.Body, []byte("Jellyfin")):
		return services.ErrStarting
	case a.Status == http.StatusTooManyRequests || a.Status >= 500:
		return services.ErrUnreachable
	case a.Status == http.StatusNotFound:
		return errMissing
	default:
		return services.ErrUnsupported
	}
	if into != nil && json.Unmarshal(a.Body, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

func (cn conn) get(ctx context.Context, path string, q url.Values, into any) error {
	return cn.call(ctx, services.Request{Path: path, Query: q}, into)
}

/* ----------------------------------------------------------------- keeping */

// What changes slowly is kept for a while: a tile that asks every 15 seconds who
// is watching does not have the server count its films each time.
const (
	keepSlow  = 5 * time.Minute // counts, what was played
	keepQuick = time.Minute     // libraries, people, what is new
)

type kept struct {
	base, key, what string
	internetOnly    bool
}

type keeper struct{ slow, quick *util.TTLCache[kept, any] }

var keep = keeper{util.NewTTLCache[kept, any](keepSlow, 256), util.NewTTLCache[kept, any](keepQuick, 256)}

// remember brings what was read lately, or reads it. A failure is not kept.
func remember[T any](ctx context.Context, cn conn, in *util.TTLCache[kept, any], what string, read func() (T, error)) (T, error) {
	at := kept{cn.base, cn.auth.Get("Authorization"), what, util.IsInternetOnly(ctx)}
	if v, _, ok := in.Get(at); ok {
		return v.(T), nil
	}
	v, err := read()
	if err == nil {
		in.Put(at, v, nil)
	}
	return v, err
}

// together does several things at once and gives the first failure.
func together(fs ...func() error) error {
	errs := make([]error, len(fs))
	var wg sync.WaitGroup
	for i, f := range fs {
		wg.Go(func() { errs[i] = f() })
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil {
			return err
		}
	}
	return nil
}

/* ------------------------------------------------------------------ reading */

// reading is one reading under way.
type reading struct {
	conn
	c    services.Config
	s    services.Schema
	now  time.Time
	info struct {
		ID                string `json:"Id"`
		Version           string
		HasPendingRestart bool
	}
	all  []library // every one the server has
	libs []library // the ones the widget is about, as their owner named and ordered them
	view services.View
}

func (r *reading) shows(key string) bool { return r.c.Shows(r.s, key) }

// kpi adds a figure when its owner wants it.
func (r *reading) kpi(key string, f services.KPI) {
	if r.shows(key) {
		f.Key = key
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

// say puts the state in the foot, when its owner wants it there.
func (r *reading) say(st services.Status) {
	if !r.shows("status") {
		st.Text, st.Facts = "", nil
	}
	r.view.Status = st
}

func (a adapter) start(ctx context.Context, c services.Config) (*reading, error) {
	cn, err := connect(c)
	if err != nil {
		return nil, err
	}
	r := &reading{conn: cn, c: c, s: a.Schema(), now: clock()}
	// Asked every time, so a server that went away or a key that was revoked is
	// never answered for by what is kept.
	if err := r.get(ctx, "/System/Info", nil, &r.info); err != nil {
		return nil, err
	}
	r.all, err = remember(ctx, cn, keep.quick, "libraries", func() ([]library, error) { return r.libraries(ctx) })
	if err != nil {
		return nil, err
	}
	r.libs = r.chosen()
	return r, nil
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	r, err := a.start(ctx, c)
	if errors.Is(err, services.ErrReadOnly) {
		return services.View{Status: services.Status{Tone: "warn", Text: k("not_admin")}}, nil
	}
	if err != nil {
		return services.View{}, err
	}
	switch c.Value(r.s, services.FieldView) {
	case viewPlaying:
		err = r.playingView(ctx)
	case viewRecent:
		err = r.recentView(ctx)
	case viewLibrary:
		err = r.libraryView(ctx)
	case viewServer:
		err = r.serverView(ctx)
	default:
		err = r.summary(ctx)
	}
	if err != nil {
		return services.View{}, err
	}
	if r.shows("version") && r.info.Version != "" {
		r.view.Note = "v" + r.info.Version
	}
	if r.shows("link") {
		r.view.Link = c.URL
	}
	if r.shows("act_scan") {
		r.view.Actions = []string{"scan"}
	}
	return r.view, nil
}

// summary is how the server is at a glance: what is playing, what there is, and
// how much of it was watched.
func (r *reading) summary(ctx context.Context) error {
	var (
		now    []session
		n      counts
		played []play
		days   int
		people map[string]person
	)
	err := together(
		func() (err error) { now, err = r.sessions(ctx); return },
		func() (err error) { n, err = r.counts(ctx); return },
		func() (err error) {
			if r.shows("plays") || r.byUser() {
				played, days, err = r.played(ctx)
			}
			return
		},
		func() (err error) {
			if r.byUser() {
				people, err = r.people(ctx)
			}
			return
		},
	)
	if err != nil {
		return err
	}
	r.streams(now)
	r.figures(n, "movies", "series", "songs")
	if r.shows("plays") {
		r.view.Charts = append(r.view.Charts, r.playsChart(played, days))
	}
	if r.shows("by_library") {
		r.view.Lists = append(r.view.Lists, r.byLibrary(n))
	}
	if r.byUser() {
		if l := watchers(played, people); len(l.Items) > 0 {
			r.view.Lists = append(r.view.Lists, l)
		}
	}
	return nil
}

// byUser: who watches most says who watches, whatever else is chosen.
func (r *reading) byUser() bool { return r.shows("by_user") && r.shows("users") }

/* ------------------------------------------------------------------- acting */

// Act has the server look for what is new in its folders. It goes on by itself.
func (a adapter) Act(ctx context.Context, c services.Config, _, _ string) error {
	cn, err := connect(c)
	if err != nil {
		return err
	}
	return cn.call(ctx, services.Request{Method: http.MethodPost, Path: "/Library/Refresh"}, nil)
}

// Choices is the libraries of the server, each with how many titles it has.
func (a adapter) Choices(ctx context.Context, c services.Config) (map[string][]services.Choice, error) {
	// Every one of them is to choose from, the hidden ones too.
	c.Values = map[string]string{}
	r, err := a.start(ctx, c)
	if err != nil {
		return nil, err
	}
	n, err := r.counts(ctx)
	if err != nil {
		return nil, err
	}
	out := []services.Choice{}
	for _, l := range r.libs {
		out = append(out, services.Choice{Value: l.ID, Label: l.Name, Note: plain(n.titles[l.ID])})
	}
	return map[string][]services.Choice{"libraries": out}, nil
}

/* --------------------------------------------------------------------- days */

func day(t time.Time) time.Time {
	y, m, d := t.Date()
	return time.Date(y, m, d, 0, 0, 0, 0, t.Location())
}

func ms(t time.Time) *float64 { return services.Num(float64(t.UnixMilli())) }

// newestFirst sorts by a moment, the latest first.
func newestFirst[T any](list []T, at func(T) time.Time) {
	slices.SortStableFunc(list, func(a, b T) int { return cmp.Compare(at(b).UnixNano(), at(a).UnixNano()) })
}
