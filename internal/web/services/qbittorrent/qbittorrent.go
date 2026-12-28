// Package qbittorrent is the qBittorrent service: how fast it goes, what is being
// downloaded and shared, what went wrong, and the buttons that pause and resume and
// that slow it down.
//
// Everything goes through the API of its web interface, with an API key or, where
// there is none, with the user and the password. The key may do almost anything, so
// what this package asks for is what decides what it does: it never adds or removes
// a torrent, and changes no setting.
//
//	POST /api/v2/auth/login                    a cookie for a user and a password
//	GET  /api/v2/sync/maindata                 every torrent, the categories and the state
//	GET  /api/v2/log/main                      why a torrent failed, which is only there
//	GET  /api/v2/app/version
//	POST /api/v2/transfer/{pause,resume}Session    everything, and what was stopped stays so
//	POST /api/v2/transfer/setSpeedLimitsMode   the alternative speed limits
//	POST /api/v2/torrents/{stop,start}         one; /pause and /resume before version 5
package qbittorrent

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// sessions are the ones open. It keeps 15, and a new one pushes out the oldest,
// whoever has it. Five wrong passwords shut out the address they come from for an
// hour, which behind a proxy may be the whole house: one is not tried over and over.
var sessions = services.Sessions{Patience: 5 * time.Minute}

// k is a translation key of this service.
func k(name string) string { return "widget.service.qbittorrent." + name }

const (
	viewSummary   = "summary"
	viewDownloads = "downloads"
	viewSharing   = "sharing"

	actPause  = "pause"
	actResume = "resume"
	actLimits = "limits"
	actStop   = "stop"
	actStart  = "start"

	labelStatus      = "widget.service.pbs.status_option"
	labelSize        = "widget.service.pbs.size"
	labelPause       = "widget.service.myspeed.pause"
	labelPausing     = "widget.service.myspeed.pausing"
	labelResume      = "widget.service.myspeed.resume"
	labelResuming    = "widget.service.myspeed.resuming"
	labelPaused      = "widget.service.homeassistant.paused"
	labelDownloads   = "widget.service.arr.downloads"
	labelDownloading = "widget.service.arr.downloading"
	labelAttention   = "widget.service.arr.attention"
)

func (adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		rows    = "widget.service.pbs.group_rows"
		foot    = "widget.service.group_foot"
		actions = "widget.service.group_actions"
		view    = "widget.service.pbs.view"
	)
	opt := func(key, label, group string, on bool, views ...string) services.Option {
		return services.Option{Key: key, Label: label, Group: group, Default: on, Views: views}
	}
	return services.Schema{
		ID: "qbittorrent", Name: "qBittorrent", Icon: "qbittorrent", URLHint: "http://192.168.1.2:8080",
		Category: services.CategoryMedia, About: k("about"),
		Fields: []services.Field{
			{Key: "key", Kind: services.FieldSecret, Label: "widget.api.key_apikey", Hint: k("key_hint"), Optional: true},
			{Key: "username", Kind: services.FieldText, Label: "auth.username", Optional: true},
			{Key: "password", Kind: services.FieldSecret, Label: "auth.password", Hint: k("password_hint"), Optional: true},
			{Key: "categories", Kind: services.FieldPick, Label: k("categories"), Hint: k("categories_hint"), Ask: true, Plain: true},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: view, Group: view, Default: viewSummary, Choices: []services.Choice{
				{Value: viewSummary, Label: "widget.service.pbs.view_summary"}, {Value: viewDownloads, Label: labelDownloads}, {Value: viewSharing, Label: k("sharing")},
			}},
		},
		Options: []services.Option{
			opt("down", k("down_option"), figures, true, viewSummary),
			opt("up", k("up_option"), figures, true, viewSummary),
			opt("downloading", labelDownloading, figures, true, viewSummary),
			opt("sharing", k("sharing"), figures, true, viewSummary),
			opt("free", "widget.api.label.freespace", figures, true, viewSummary),
			opt("ratio", k("ratio_option"), figures, false, viewSummary),
			opt("session", k("session_option"), figures, false, viewSummary),
			opt("attention", labelAttention, rows, true, viewSummary),
			opt("queue", labelDownloads, rows, true, viewSummary),
			opt("shared", k("shared_option"), rows, true, viewSummary),
			opt("speed", k("speed"), rows, true, viewDownloads, viewSharing),
			opt("weight", labelSize, rows, false, viewDownloads),
			opt("sent", k("sent_option"), rows, true, viewSharing),
			opt("still", k("still_option"), rows, true, viewSharing),

			opt("guests", k("guests"), "widget.service.jellyfin.group_privacy", false),

			opt("status", labelStatus, foot, true),
			opt("version", "widget.service.version", foot, true),
			opt("link", "widget.service.link", foot, true),
			opt("act_all", k("all_option"), actions, true, viewSummary, viewDownloads),
			opt("act_one", k("one_option"), actions, true, viewDownloads),
			opt("act_limits", k("limits"), actions, true, viewSummary, viewDownloads),
		},
		Actions: []services.Action{
			// None says anything when done: the tile does.
			{ID: actPause, Label: k("pause_all"), Icon: "pause", Option: "act_all", Busy: labelPausing,
				Confirm: &services.Confirm{Title: k("pause_title"), Text: k("pause_text"), Button: k("pause_all")}},
			{ID: actResume, Label: k("resume_all"), Icon: "play", Accent: true, Option: "act_all", Busy: labelResuming},
			{ID: actLimits, Label: k("limits"), Toggle: true, Option: "act_limits", Busy: "widget.service.adguard.switching"},
			{ID: actStop, Label: labelPause, Icon: "pause", Row: true, Option: "act_one", Busy: labelPausing},
			{ID: actStart, Label: labelResume, Icon: "play", Row: true, Option: "act_one", Busy: labelResuming},
		},
		Refresh: []int{10, 30, 60, 300}, RefreshDefault: 30, TogglesTitle: k("speed"),
	}
}

/* ------------------------------------------------------------------ talking */

var (
	// Too many wrong passwords came from this address.
	errBanned = errors.New("shut out for a while")
	// It does not take the name or the port it is asked by.
	errHost = errors.New("the address is not accepted")
)

// maxReply is what some 20,000 torrents take: 3,000 are 4.8 MB.
const maxReply = 32 << 20

// conn is one widget's way to its qBittorrent.
type conn struct {
	base string
	auth http.Header
	// cookie: the credential is a session, which ends.
	cookie bool
}

// open does something with whatever credential there is.
func open(ctx context.Context, c services.Config, do func(cn conn) error) error {
	cn := conn{base: c.URL}
	user, password := c.Values["username"], c.Secrets["password"]
	switch key := c.Secrets["key"]; {
	case key != "":
		cn.auth = http.Header{"Authorization": {"Bearer " + key}}
		return do(cn)
	case password == "":
		// It may ask nothing of the addresses its owner trusts.
		return do(cn)
	}
	return sessions.With(ctx, cn.base, user+"\x00"+password, func(ctx context.Context) (string, error) { return cn.signIn(ctx, user, password) },
		func(id string) error {
			in := cn
			if in.cookie = id != ""; in.cookie {
				in.auth = http.Header{"Cookie": {id}}
			}
			return do(in)
		})
}

var asForm = http.Header{"Content-Type": {"application/x-www-form-urlencoded"}}

// signIn gives the cookie of a session; "" where nobody has to sign in.
func (cn conn) signIn(ctx context.Context, user, password string) (string, error) {
	form := url.Values{"username": {cmp.Or(user, "admin")}, "password": {password}}
	r, err := services.Call(ctx, cn.base, services.Request{Method: http.MethodPost, Path: "/api/v2/auth/login", Header: asForm, Body: []byte(form.Encode())})
	switch {
	case err != nil:
		return "", err
	case r.Status == http.StatusForbidden:
		return "", errBanned
	case r.Status == http.StatusUnauthorized:
		// The same is said of an address it does not take, but then to everybody.
		if r, err := services.Call(ctx, cn.base, services.Request{Path: "/api/v2/app/version"}); err == nil && r.Status == http.StatusUnauthorized {
			return "", errHost
		}
		return "", services.ErrAuthRejected
	case r.Status >= 500:
		return "", services.ErrUnreachable
	// Before version 5.2 a wrong password is a 200 that says so.
	case r.Status == http.StatusOK && strings.HasPrefix(string(r.Body), "Fails"):
		return "", services.ErrAuthRejected
	case r.Status != http.StatusNoContent && r.Status != http.StatusOK:
		return "", services.ErrUnsupported
	}
	for _, c := range (&http.Response{Header: r.Header}).Cookies() {
		// "SID", or "QBT_SID_8080".
		if strings.Contains(c.Name, "SID") {
			return c.Name + "=" + c.Value, nil
		}
	}
	return "", nil
}

// call gives the status besides the answer, for whoever has something to read in a 404.
func (cn conn) call(ctx context.Context, q services.Request) (services.Reply, error) {
	q.Path, q.Max, q.Header = "/api/v2"+q.Path, maxReply, cn.auth.Clone()
	if q.Body != nil {
		if q.Header == nil {
			q.Header = http.Header{}
		}
		q.Header.Set("Content-Type", asForm.Get("Content-Type"))
	}
	r, err := services.Call(ctx, cn.base, q)
	switch {
	case err != nil:
		return r, err
	case r.Status == http.StatusUnauthorized:
		return r, errHost
	case r.Status == http.StatusForbidden && cn.cookie:
		return r, services.ErrSession
	case r.Status == http.StatusForbidden && cn.auth == nil:
		return r, services.ErrAuthRequired
	case r.Status == http.StatusForbidden:
		return r, services.ErrAuthRejected
	case r.Status >= 500:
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

// post does something, by the first of the names it is known by that there is.
func (cn conn) post(ctx context.Context, form url.Values, paths ...string) error {
	for _, path := range paths {
		r, err := cn.call(ctx, services.Request{Method: http.MethodPost, Path: path, Body: []byte(form.Encode())})
		switch {
		case err != nil:
			return err
		case r.Status == http.StatusOK || r.Status == http.StatusNoContent:
			return nil
		case r.Status != http.StatusNotFound:
			return services.ErrRefused
		}
	}
	return services.ErrRefused
}

/* ------------------------------------------------------------------ reading */

// reading is one look at a qBittorrent for one widget.
type reading struct {
	conn
	c    services.Config
	s    services.Schema
	all  everything
	view services.View
}

func (r *reading) shows(key string) bool { return r.c.Shows(r.s, key) }

// private: it is read for a guest, and the owner did not say they may see the
// names of what is downloaded and shared.
func (r *reading) private() bool { return r.c.Guest && !r.shows("guests") }

func (r *reading) kpi(key string, f services.KPI) {
	if r.shows(key) {
		f.Key = key
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

func (r *reading) notice(tone, title, text string) {
	r.view = services.View{Notice: &services.Notice{Title: title, Text: text}, Status: services.Status{Tone: tone}}
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	r := &reading{c: c, s: a.Schema()}
	err := open(ctx, c, func(cn conn) error {
		r.conn, r.view = cn, services.View{}
		return r.read(ctx)
	})
	switch {
	case errors.Is(err, errBanned):
		r.notice("warn", k("banned"), k("banned_text"))
	case errors.Is(err, errHost):
		r.notice("warn", k("host"), k("host_text"))
	case err != nil:
		return services.View{}, err
	}
	return r.view, nil
}

func (r *reading) read(ctx context.Context) error {
	version := ""
	err := services.Together(
		func() (err error) { r.all, err = r.everything(ctx); return },
		func() error {
			if !r.shows("version") {
				return nil
			}
			a, err := r.call(ctx, services.Request{Path: "/app/version"})
			if v := strings.TrimSpace(string(a.Body)); err == nil && a.Status == http.StatusOK && len(v) < 20 {
				version = v
			}
			return err
		},
	)
	if err != nil {
		return err
	}
	switch r.c.Value(r.s, services.FieldView) {
	case viewDownloads:
		r.downloads(ctx)
	case viewSharing:
		r.sharing()
	default:
		r.summary()
	}
	if r.view.Notice != nil {
		return nil
	}
	r.view.Note = version
	if r.shows("link") {
		r.view.Link = r.base
	}
	if !r.shows("status") {
		r.view.Status = services.Status{Tone: r.view.Status.Tone}
	}
	return nil
}

// Choices is the categories, each with how many torrents it has.
func (a adapter) Choices(ctx context.Context, c services.Config) (map[string][]services.Choice, error) {
	// Every one of them is to choose from, the hidden ones too.
	c.Values = map[string]string{"username": c.Values["username"]}
	var all everything
	err := open(ctx, c, func(cn conn) (err error) {
		all, err = (&reading{conn: cn, c: c, s: a.Schema()}).everything(ctx)
		return err
	})
	if errors.Is(err, errBanned) || errors.Is(err, errHost) {
		return nil, services.ErrAuthRejected
	}
	if err != nil {
		return nil, err
	}
	return map[string][]services.Choice{"categories": all.choices()}, nil
}

/* ------------------------------------------------------------------- acting */

func (adapter) Act(ctx context.Context, c services.Config, action, value string) error {
	return act(ctx, c, func(cn conn) error {
		switch action {
		// Not /torrents/stop for all: resuming would start what was stopped before too.
		case actPause:
			return cn.post(ctx, url.Values{}, "/transfer/pauseSession")
		case actResume:
			return cn.post(ctx, url.Values{}, "/transfer/resumeSession")
		case actLimits:
			mode := map[string]string{"on": "1", "off": "0"}[value]
			if mode == "" {
				return services.ErrRefused
			}
			return cn.post(ctx, url.Values{"mode": {mode}}, "/transfer/setSpeedLimitsMode")
		}
		return fmt.Errorf("qbittorrent: no action %q", action)
	})
}

// tries and look are how many times, and how often, a torrent is looked at to see
// that it did as it was told, which the tests shorten.
var tries, look = 10, 300 * time.Millisecond

// ActOn stops or starts one torrent, if it is one that this widget shows.
func (a adapter) ActOn(ctx context.Context, c services.Config, action, on, _ string) error {
	return act(ctx, c, func(cn conn) error {
		r := &reading{conn: cn, c: c, s: a.Schema()}
		all, err := r.everything(ctx)
		if err != nil {
			return err
		}
		t, known := all.Torrents[on]
		if !known || action == "" || t.offers() != action {
			return services.ErrRefused
		}
		// It says 200 whatever comes of it.
		form := url.Values{"hashes": {on}}
		if action == actStop {
			err = cn.post(ctx, form, "/torrents/stop", "/torrents/pause")
		} else {
			err = cn.post(ctx, form, "/torrents/start", "/torrents/resume")
		}
		for range tries {
			if err != nil {
				return err
			}
			var now []torrent
			if err = cn.get(ctx, "/torrents/info", url.Values{"hashes": {on}}, &now); err == nil && len(now) == 1 && now[0].offers() != action {
				return nil
			}
			select {
			case <-ctx.Done():
				return services.ErrUnreachable
			case <-time.After(look):
			}
		}
		return cmp.Or(err, services.ErrNoChange)
	})
}

// act is open, for what cannot say why with a tile of its own.
func act(ctx context.Context, c services.Config, do func(cn conn) error) error {
	err := open(ctx, c, do)
	if errors.Is(err, errBanned) || errors.Is(err, errHost) {
		return services.ErrAuthRejected
	}
	return err
}
