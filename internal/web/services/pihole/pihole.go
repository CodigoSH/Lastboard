// Package pihole is the Pi-hole service, from its version 6 on: its figures, its
// activity, its rankings, the state of its lists and what it warns of, and the
// buttons that pause the blocking and update the lists.
//
// Everything goes through Pi-hole's own API, with the password its owner signs in
// with or, better, an app password: it works with two-factor authentication too,
// and may not change Pi-hole's settings.
//
//	GET, POST /api/auth                 whether one has to sign in; a session for a password
//	GET, POST /api/dns/blocking         {"blocking": false, "timer": seconds}
//	GET  /api/stats/summary             the counts of the last 24 hours
//	GET  /api/history                   the same, every ten minutes
//	GET  /api/stats/top_{domains,clients}?blocked=   GET /api/stats/upstreams
//	GET  /api/lists   /api/info/{messages,version,system,sensors}
//	POST /api/action/gravity            downloads the lists again; it answers when done
package pihole

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// clock is the time, which the tests stop.
var clock = time.Now

// updateWait is how long the button waits for the lists. Pi-hole goes on with
// them whether or not anybody waits.
var updateWait = 80 * time.Second

// sessions are the ones open at every Pi-hole. It has room for 16, and once they
// are taken nobody signs in, its owner included.
var sessions services.Sessions

// k is a translation key of this service; dns one that it shares with the other
// one that blocks by DNS, and says the same with.
func k(name string) string   { return "widget.service.pihole." + name }
func dns(name string) string { return "widget.service.adguard." + name }

const (
	viewSummary = "summary"
	viewServer  = "server"

	labelStatus = "widget.service.pbs.status_option"
	labelWhen   = "widget.service.pbs.when"
	labelCPU    = "server_info.cpu"
	labelMemory = "server_info.memory"
	labelTemp   = "server_info.temperature"
)

// How long the blocking can be paused for, in milliseconds; "0" has no end.
var pauses = []services.Choice{
	{Value: "30000", Label: dns("for_30s")},
	{Value: "60000", Label: dns("for_1m")},
	{Value: "600000", Label: dns("for_10m")},
	{Value: "3600000", Label: dns("for_1h")},
	{Value: "28800000", Label: dns("for_8h")},
	{Value: "86400000", Label: dns("for_24h")},
	{Value: "0", Label: dns("for_ever"), Wide: true},
}

func (adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		chart   = "widget.service.group_chart"
		lists   = "widget.service.group_lists"
		rows    = "widget.service.pbs.group_rows"
		foot    = "widget.service.group_foot"
		actions = "widget.service.group_actions"
		view    = "widget.service.pbs.view"
	)
	opt := func(key, label, group string, on bool, views ...string) services.Option {
		return services.Option{Key: key, Label: label, Group: group, Default: on, Views: views}
	}
	return services.Schema{
		ID: "pihole", Name: "Pi-hole", Icon: "pi-hole", URLHint: "http://192.168.1.2",
		Category: services.CategoryNetwork, About: k("about"),
		Fields: []services.Field{
			{Key: "password", Kind: services.FieldSecret, Label: k("password"), Hint: k("password_hint"), Optional: true},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: view, Group: view, Default: viewSummary, Choices: []services.Choice{
				{Value: viewSummary, Label: "widget.service.pbs.view_summary"}, {Value: viewServer, Label: k("view_server")},
			}},
			{Key: "rows", Kind: services.FieldSelect, Label: "widget.service.rows", Group: lists, Default: "5", Views: []string{viewSummary},
				Choices: []services.Choice{{Value: "5", Label: "5"}, {Value: "10", Label: "10"}}},
		},
		Options: []services.Option{
			opt("queries", dns("queries"), figures, true, viewSummary),
			opt("blocked", dns("blocked"), figures, true, viewSummary),
			opt("share", dns("share"), figures, true, viewSummary),
			opt("domains", k("domains_option"), figures, true, viewSummary, viewServer),
			opt("clients", k("clients_option"), figures, true, viewSummary),
			opt("cached", k("cached_option"), figures, true, viewSummary),
			opt("updated", k("updated_option"), figures, true, viewServer),
			opt("cpu", labelCPU, figures, true, viewServer),
			opt("memory", labelMemory, figures, true, viewServer),
			opt("temp", labelTemp, figures, false, viewServer),
			opt("chart", dns("chart_option"), chart, true, viewSummary),
			opt("top_blocked", dns("top_blocked"), lists, true, viewSummary),
			opt("top_clients", dns("top_clients"), lists, true, viewSummary),
			opt("blocked_clients", k("blocked_clients"), lists, false, viewSummary),
			opt("top_queried", dns("top_queried"), lists, false, viewSummary),
			opt("upstreams", dns("upstreams_option"), lists, false, viewSummary),
			opt("messages", k("messages_option"), rows, true, viewServer),
			opt("adlists", k("adlists"), rows, true, viewServer),

			opt("guests", k("guests"), "widget.service.jellyfin.group_privacy", false),

			opt("status", dns("status_option"), foot, true),
			opt("version", "widget.service.version", foot, true),
			opt("link", "widget.service.link", foot, true),
			opt("act_pause", dns("pause_option"), actions, true),
			opt("act_update", k("update_option"), actions, true, viewServer),
		},
		Actions: []services.Action{
			{ID: "pause", Label: dns("pause"), Icon: "pause", Choices: pauses, Menu: dns("pause_menu"), Duration: true, Option: "act_pause",
				Confirm: &services.Confirm{Title: dns("pause_title"), Text: dns("pause_text"), Forever: dns("pause_forever"), Button: dns("pause_button")},
				Busy:    dns("pausing"), Done: dns("paused_done")},
			{ID: "resume", Label: dns("resume"), Icon: "play", Accent: true, Option: "act_pause", Busy: dns("resuming"), Done: dns("resumed_done")},
			// It says nothing when done: the tile does, and a long update may go on after it.
			{ID: "update", Label: k("update"), Icon: "play", Option: "act_update", Busy: k("updating")},
		},
		Refresh: []int{30, 60, 300}, RefreshDefault: 60,
	}
}

/* ------------------------------------------------------------------ talking */

var (
	// The password is good and Pi-hole wants a code besides.
	errTwoFactor = errors.New("a code is needed")
	// Every session Pi-hole has room for is taken.
	errSeats = errors.New("no session left")
)

// conn is one widget's way to its Pi-hole, with the session it was given.
type conn struct {
	base, password, session string
}

func connect(c services.Config) conn {
	// The address people know is the one of its pages.
	return conn{base: strings.TrimSuffix(c.URL, "/admin"), password: c.Secrets["password"]}
}

// open does something with a session.
func open(ctx context.Context, c services.Config, do func(cn conn) error) error {
	cn := connect(c)
	return sessions.With(ctx, cn.base, cn.password, cn.signIn, func(id string) error {
		in := cn
		in.session = id
		return do(in)
	})
}

type auth struct {
	Session struct {
		Valid bool
		SID   string
	}
	Error struct{ Key, Message string }
}

// signIn gives a session for the password; "" where there is no need of one.
func (cn conn) signIn(ctx context.Context) (string, error) {
	q := services.Request{Path: "/api/auth"}
	if cn.password != "" {
		q.Method = http.MethodPost
		q.Body, _ = json.Marshal(map[string]string{"password": cn.password})
	}
	r, err := services.Call(ctx, cn.base, q)
	if err != nil {
		return "", err
	}
	var a auth
	if json.Unmarshal(r.Body, &a) != nil {
		// A page, from something that is not Pi-hole or is an older one.
		if r.Status >= 500 {
			return "", services.ErrUnreachable
		}
		return "", services.ErrUnsupported
	}
	switch {
	case r.Status == http.StatusOK && a.Session.Valid:
		return a.Session.SID, nil
	case r.Status == http.StatusUnauthorized && cn.password == "":
		return "", services.ErrAuthRequired
	case r.Status == http.StatusUnauthorized || r.Status == http.StatusForbidden:
		return "", services.ErrAuthRejected
	case r.Status == http.StatusBadRequest && strings.Contains(a.Error.Message, "2FA"):
		return "", errTwoFactor
	case r.Status == http.StatusTooManyRequests && a.Error.Key == "api_seats_exceeded":
		return "", errSeats
	case r.Status == http.StatusTooManyRequests || r.Status >= 500:
		return "", services.ErrUnreachable
	}
	return "", services.ErrUnsupported
}

func (cn conn) call(ctx context.Context, q services.Request) ([]byte, error) {
	if cn.session != "" {
		q.Header = http.Header{"X-Ftl-Sid": {cn.session}}
	}
	q.Path = "/api" + q.Path
	r, err := services.Call(ctx, cn.base, q)
	if err != nil {
		return nil, err
	}
	switch {
	case r.Status >= 200 && r.Status < 300:
		return r.Body, nil
	case r.Status == http.StatusUnauthorized:
		return nil, services.ErrSession
	case r.Status == http.StatusForbidden && q.Method == http.MethodPost:
		return nil, services.ErrReadOnly
	case r.Status == http.StatusForbidden:
		return nil, services.ErrAuthRejected
	case r.Status == http.StatusTooManyRequests || r.Status >= 500:
		return nil, services.ErrUnreachable
	case q.Method == http.MethodPost:
		return nil, services.ErrRefused
	}
	return nil, services.ErrUnsupported
}

func (cn conn) get(ctx context.Context, path string, query url.Values, into any) error {
	b, err := cn.call(ctx, services.Request{Path: path, Query: query})
	if err != nil {
		return err
	}
	if json.Unmarshal(b, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

/* ------------------------------------------------------------------ reading */

// reading is one look at a Pi-hole for one widget.
type reading struct {
	conn
	c    services.Config
	s    services.Schema
	now  time.Time
	view services.View
}

func (r *reading) shows(key string) bool { return r.c.Shows(r.s, key) }

// private: it is read for a guest, and the owner did not say they may see the
// names of what is visited and of who does.
func (r *reading) private() bool { return r.c.Guest && !r.shows("guests") }

func (r *reading) kpi(key string, f services.KPI) {
	if r.shows(key) {
		f.Key = key
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	var v services.View
	err := open(ctx, c, func(cn conn) error {
		r := &reading{conn: cn, c: c, s: a.Schema(), now: clock()}
		err := r.read(ctx)
		v = r.view
		return err
	})
	switch {
	case errors.Is(err, errTwoFactor):
		return notice("two_factor"), nil
	case errors.Is(err, errSeats):
		return notice("seats"), nil
	case err != nil:
		return services.View{}, err
	}
	return v, nil
}

func notice(name string) services.View {
	return services.View{Notice: &services.Notice{Title: k(name), Text: k(name + "_text")}, Status: services.Status{Tone: "warn"}}
}

type blocking struct {
	Blocking string
	Timer    *float64 // the seconds left of a pause
}

func (r *reading) read(ctx context.Context) error {
	server := r.c.Value(r.s, services.FieldView) == viewServer
	part := r.summary
	if server {
		part = r.server
	}
	var state blocking
	var v versions
	err := services.Together(
		func() error { return r.get(ctx, "/dns/blocking", nil, &state) },
		func() error {
			if !r.shows("version") && !(server && r.shows("messages")) {
				return nil
			}
			return r.get(ctx, "/info/version", nil, &v)
		},
		func() error { return part(ctx) },
	)
	if err != nil {
		return err
	}
	if server {
		r.newVersion(v)
	}
	r.foot(state)
	if server && r.shows("act_update") {
		r.view.Actions = append(r.view.Actions, "update")
	}
	if r.shows("version") {
		r.view.Note = v.Version.Core.Local.Version
	}
	if r.shows("link") {
		// What is at its root is an error page.
		r.view.Link = r.base + "/admin/"
	}
	return nil
}

// foot says whether it is blocking, paused (and for how long) or not running.
func (r *reading) foot(state blocking) {
	said := r.view.Status.Text // that the names are hidden
	st := services.Status{Tone: "warn"}
	action := "resume"
	switch state.Blocking {
	case "enabled":
		st, action = services.Status{Tone: "ok", Text: cmp.Or(said, dns("on"))}, "pause"
	case "disabled":
		st.Text = dns("paused")
		if state.Timer != nil && *state.Timer > 0 {
			st.Until = r.now.Add(time.Duration(*state.Timer * float64(time.Second))).UnixMilli()
		}
	case "failed":
		st.Text, action = dns("stopped"), ""
	default:
		st.Text, action = k("unknown"), ""
	}
	if !r.shows("status") {
		st.Text, st.Until = "", 0
	}
	r.view.Status = st
	if action != "" && r.shows("act_pause") {
		r.view.Actions = append(r.view.Actions, action)
	}
}

/* ------------------------------------------------------------------- acting */

func (adapter) Act(ctx context.Context, c services.Config, action, value string) error {
	err := open(ctx, c, func(cn conn) error {
		switch action {
		case "pause", "resume":
			body := map[string]any{"blocking": action == "resume"}
			if ms, _ := strconv.ParseInt(value, 10, 64); action == "pause" && ms > 0 {
				body["timer"] = ms / 1000
			}
			b, _ := json.Marshal(body)
			_, err := cn.call(ctx, services.Request{Method: http.MethodPost, Path: "/dns/blocking", Body: b})
			return err
		case "update":
			ctx, cancel := context.WithTimeout(ctx, updateWait)
			defer cancel()
			_, err := cn.call(ctx, services.Request{Method: http.MethodPost, Path: "/action/gravity"})
			if errors.Is(err, services.ErrUnreachable) && errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return nil
			}
			return err
		}
		return fmt.Errorf("pihole: no action %q", action)
	})
	if errors.Is(err, errTwoFactor) || errors.Is(err, errSeats) {
		return services.ErrAuthRejected
	}
	return err
}
