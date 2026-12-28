// Package homeassistant is the Home Assistant service: how the house is at a
// glance, the entities somebody picked, by room, the past of its sensors, what
// needs looking at and what is coming, each in a view of its own.
//
// Everything is read with a long-lived access token. An ordinary person's does:
// none of this is an administrator's. Nothing is changed unless its owner asks
// for controls, and then only what controls.go lets through.
//
//	GET /api/config                 its version, its time zone, whether it is up
//	GET /api/states                 every entity the token's person may read
//	GET /api/history/period/{from}  what some of them said since
//	GET /api/calendars[/{id}]       the calendars, and what is in one
//	POST /api/services/{light,switch,scene}/…  a light, a plug, a scene
//	/api/websocket                  the rooms and what is in each, and the hourly
//	                                averages: the rest of the API does not say them
//
// While it starts it answers 200 with the few entities it has so far, so whether
// it is up is asked before the entities are.
package homeassistant

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// clock is what time it is; the tests stop it.
var clock = time.Now

// k is a translation key of this service.
func k(name string) string { return "widget.service.homeassistant." + name }

// What the board already has a word for.
const (
	labelView    = "widget.service.pbs.view"
	labelSummary = "widget.service.pbs.view_summary"
	labelRows    = "widget.service.pbs.group_rows"
	labelStatus  = "widget.service.pbs.status_option"
	labelUpdates = "widget.service.pbs.updates"
	labelNext    = "widget.service.pbs.next"
	labelPeriod  = "widget.service.myspeed.period"
	labelTable   = "widget.service.myspeed.table_option"
	labelDay     = "widget.service.myspeed.last_24h"
	labelWeek    = "widget.service.myspeed.days_7"
	labelChart   = "widget.service.group_chart"
	labelAlerts  = "settings.alerts"
	labelVersion = "widget.service.version"
	labelToday   = "widget.service.today"
)

// The views, by the value of the field that chooses one.
const (
	viewHome     = "home"
	viewEntities = "entities"
	viewRooms    = "rooms"
	viewChart    = "chart"
	viewAlerts   = "alerts"
	viewAgenda   = "agenda"
)

func (adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		foot    = "widget.service.group_foot"
	)
	opt := func(key, label, group string, views ...string) services.Option {
		return services.Option{Key: key, Label: label, Group: group, Default: true, Views: views}
	}
	return services.Schema{
		ID: "homeassistant", Name: "Home Assistant", Icon: "home-assistant", URLHint: "http://192.168.1.8:8123",
		Category: services.CategoryHome, About: k("about"),
		Fields: []services.Field{
			{Key: "key", Kind: services.FieldSecret, Label: k("token"), Hint: k("token_hint")},
			{Key: "entities", Kind: services.FieldPick, Label: k("entities"), Hint: k("entities_hint"), Ask: true, Few: true},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: labelView, Group: labelView, Default: viewHome, Choices: []services.Choice{
				{Value: viewHome, Label: labelSummary}, {Value: viewEntities, Label: k("entities")}, {Value: viewRooms, Label: k("view_rooms")},
				{Value: viewChart, Label: labelChart}, {Value: viewAlerts, Label: labelAlerts}, {Value: viewAgenda, Label: k("view_agenda")},
			}},
			{Key: "span", Kind: services.FieldSelect, Label: labelPeriod, Group: labelPeriod, Default: "24", Views: []string{viewChart}, Choices: []services.Choice{
				{Value: "6", Label: k("last_6h")}, {Value: "24", Label: labelDay}, {Value: "168", Label: labelWeek},
			}},
		},
		Options: []services.Option{
			opt("lights", k("lights_option"), figures, viewHome),
			opt("open", k("open_option"), figures, viewHome),
			opt("people", k("people_option"), figures, viewHome),
			opt("silent", k("silent"), figures, viewHome, viewAlerts),
			opt("battery", k("battery"), figures, viewAlerts),
			opt("updates", labelUpdates, figures, viewAlerts),
			opt("now", k("now"), figures, viewChart),
			opt("table", labelTable, k("group_table"), viewChart),

			opt("l_danger", k("danger"), labelRows, viewHome),
			opt("l_open", k("open"), labelRows, viewHome),
			opt("l_lights", k("lights"), labelRows, viewHome),
			opt("l_locks", k("locks"), labelRows, viewHome),
			opt("l_climate", k("climate"), labelRows, viewHome),
			{Key: "controls", Label: k("controls"), Group: k("group_controls"), Default: false, Views: controlViews},
			opt("room", k("room"), labelRows, viewHome, viewEntities),
			opt("since", k("since"), labelRows, viewHome, viewEntities),
			opt("room_temp", k("room_temp"), labelRows, viewRooms),

			opt("status", labelStatus, foot),
			opt("version", labelVersion, foot),
			opt("link", "widget.service.link", foot),
			{Key: "guests", Label: k("guests"), Group: k("group_guests"), Default: false, Views: []string{viewHome, viewEntities, viewRooms, viewAlerts}},
		},
		Actions: controlActions(),
		Refresh: []int{10, 30, 60, 300}, RefreshDefault: 30,
	}
}

/* ------------------------------------------------------------------ talking */

// conn is one widget's way to its Home Assistant.
type conn struct{ base, token string }

// maxStates is what the answers may weigh: a house of five thousand entities
// takes 2.4 MB to say, and a day of a meter that talks every second, 6.
const maxStates = 24 << 20

// refused remembers for a while the tokens that were turned down: each attempt
// leaves a warning in Home Assistant, and one set to ban whoever insists would
// ban the server.
var refused = util.NewTTLCache[conn, struct{}](5*time.Minute, 256)

func connect(c services.Config) (conn, error) {
	cn := conn{c.URL, strings.TrimSpace(c.Secrets["key"])}
	if cn.token == "" {
		return cn, services.ErrAuthRequired
	}
	if strings.ContainsAny(cn.token, "\r\n\x00") {
		return cn, services.ErrAuthRejected
	}
	if _, _, was := refused.Get(cn); was {
		return cn, services.ErrAuthRejected
	}
	return cn, nil
}

func (cn conn) call(ctx context.Context, q services.Request) (services.Reply, error) {
	q.Max, q.Header = maxStates, http.Header{"Authorization": {"Bearer " + cn.token}}
	return services.Call(ctx, cn.base, q)
}

func (cn conn) get(ctx context.Context, path string, q url.Values, into any) error {
	a, err := cn.call(ctx, services.Request{Path: path, Query: q})
	if err != nil {
		return err
	}
	switch {
	case a.Status == http.StatusOK:
	case a.Status == http.StatusUnauthorized, a.Status == http.StatusForbidden:
		refused.Put(cn, struct{}{}, nil)
		return services.ErrAuthRejected
	case a.Status == http.StatusTooManyRequests || a.Status >= 500:
		return services.ErrUnreachable
	default:
		return services.ErrUnsupported
	}
	if json.Unmarshal(a.Body, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

// ask says things over the WebSocket and gives what each was answered, in order;
// what Home Assistant would not say is nil.
func (cn conn) ask(ctx context.Context, what ...map[string]any) ([]json.RawMessage, error) {
	// Something in front of it that does not let it through is not worth the whole reading.
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	s, err := services.Dial(ctx, cn.base, "/api/websocket")
	if err != nil {
		return nil, err
	}
	defer s.Close()
	var m struct {
		ID      int
		Type    string
		Success bool
		Result  json.RawMessage
	}
	if err := s.Receive(&m); err != nil {
		return nil, err
	}
	if m.Type != "auth_required" {
		return nil, services.ErrUnsupported
	}
	if err := s.Send(map[string]string{"type": "auth", "access_token": cn.token}); err != nil {
		return nil, err
	}
	if err := s.Receive(&m); err != nil {
		return nil, err
	}
	if m.Type != "auth_ok" {
		return nil, services.ErrAuthRejected
	}
	out := make([]json.RawMessage, len(what))
	for i, w := range what {
		w["id"] = i + 1
		if err := s.Send(w); err != nil {
			return nil, err
		}
		for {
			m.ID, m.Type, m.Success, m.Result = 0, "", false, nil
			if err := s.Receive(&m); err != nil {
				return nil, err
			}
			if m.ID == i+1 && m.Type == "result" {
				break
			}
		}
		if m.Success {
			out[i] = m.Result
		}
	}
	return out, nil
}

/* ----------------------------------------------------------------- keeping */

type kept struct {
	conn
	what         string
	internetOnly bool
}

// What changes slowly is kept for a while: the rooms of a house, and its past.
var (
	keepRooms = util.NewTTLCache[kept, any](5*time.Minute, 128)
	keepPast  = util.NewTTLCache[kept, any](time.Minute, 128)
)

// remember brings what was read lately, or reads it. A failure is not kept.
func remember[T any](ctx context.Context, cn conn, in *util.TTLCache[kept, any], what string, read func() (T, error)) (T, error) {
	at := kept{cn, what, util.IsInternetOnly(ctx)}
	if v, _, ok := in.Get(at); ok {
		return v.(T), nil
	}
	v, err := read()
	if err == nil {
		in.Put(at, v, nil)
	}
	return v, err
}

/* ------------------------------------------------------------------ reading */

// reading is one reading under way.
type reading struct {
	conn
	c    services.Config
	s    services.Schema
	now  time.Time
	info struct {
		Version string
		State   string
		Zone    string                       `json:"time_zone"`
		Units   struct{ Temperature string } `json:"unit_system"`
	}
	house  house
	things []*thing
	byID   map[string]*thing
	picks  map[string]bool // what its owner chose, once asked
	view   services.View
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
	if err := r.get(ctx, "/api/config", nil, &r.info); err != nil {
		return nil, err
	}
	switch r.info.State {
	case "RUNNING":
	case "":
		return nil, services.ErrUnsupported
	default:
		return nil, services.ErrStarting
	}
	if zone, err := time.LoadLocation(r.info.Zone); err == nil && r.info.Zone != "" {
		r.now = r.now.In(zone)
	}
	return r, nil
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	r, err := a.start(ctx, c)
	if err != nil {
		return services.View{}, err
	}
	view := c.Value(r.s, services.FieldView)
	if view == viewAgenda {
		err = r.agendaView(ctx)
	} else if err = r.read(ctx); err == nil {
		switch view {
		case viewEntities:
			r.entitiesView()
		case viewRooms:
			r.roomsView()
		case viewChart:
			err = r.chartView(ctx)
		case viewAlerts:
			r.alertsView()
		default:
			r.homeView()
		}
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
	return r.view, nil
}

// Act: there is nothing it does to the whole house. See ActOn.
func (adapter) Act(context.Context, services.Config, string, string) error {
	return services.ErrUnsupported
}

// Choices is every entity there is to choose from, with its room and how it is.
func (a adapter) Choices(ctx context.Context, c services.Config) (map[string][]services.Choice, error) {
	r, err := a.start(ctx, c)
	if err != nil {
		return nil, err
	}
	if err := r.read(ctx); err != nil {
		return nil, err
	}
	return map[string][]services.Choice{"entities": r.choices()}, nil
}
