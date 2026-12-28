// Package adguard is the AdGuard Home service: its figures, its activity, its
// rankings and the state of its protection, and the buttons that pause it and
// switch its filters.
//
// Everything goes through AdGuard Home's own API, with the user and password
// its owner signs in with (Basic authentication):
//
//	GET  /control/status               protection, version, a pause's time left
//	GET  /control/stats                counts, hourly or daily series, rankings
//	GET  /control/filtering/status     the block lists and their rules
//	GET  /control/{safebrowsing,parental,safesearch}/status
//	POST /control/protection           {"enabled": false, "duration": ms}
//	POST /control/{safebrowsing,parental}/{enable,disable}   no body
//	PUT  /control/safesearch/settings  the whole settings object
package adguard

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// k is a translation key of this service.
func k(name string) string { return "widget.service.adguard." + name }

// How long protection can be paused for, in milliseconds; "0" has no end.
var pauses = []services.Choice{
	{Value: "30000", Label: k("for_30s")},
	{Value: "60000", Label: k("for_1m")},
	{Value: "600000", Label: k("for_10m")},
	{Value: "3600000", Label: k("for_1h")},
	{Value: "28800000", Label: k("for_8h")},
	{Value: "86400000", Label: k("for_24h")},
	{Value: "0", Label: k("for_ever"), Wide: true},
}

// The filters that are switched on and off, by action id.
var filters = []string{"safebrowsing", "parental", "safesearch"}

func (adapter) Schema() services.Schema {
	figures, chart, lists, foot, actions :=
		"widget.service.group_figures", "widget.service.group_chart", "widget.service.group_lists",
		"widget.service.group_foot", "widget.service.group_actions"
	filter := func(id string) services.Action {
		return services.Action{
			ID: id, Label: k(id), Toggle: true, Option: "act_filters",
			Confirm: &services.Confirm{Title: k(id + "_off_title"), Text: k(id + "_off_text"), Button: k("turn_off")},
			Busy:    k("switching"), Done: k("filters_done"),
		}
	}
	return services.Schema{
		ID: "adguard", Name: "AdGuard Home", Icon: "adguard-home", URLHint: "http://192.168.1.2:3000",
		Category: services.CategoryNetwork, About: k("about"),
		Fields: []services.Field{
			{Key: "username", Kind: services.FieldText, Label: "auth.username"},
			{Key: "password", Kind: services.FieldSecret, Label: "auth.password", Hint: k("password_hint")},
			{Key: "rows", Kind: services.FieldSelect, Label: "widget.service.rows", Group: lists, Default: "5",
				Choices: []services.Choice{{Value: "5", Label: "5"}, {Value: "10", Label: "10"}}},
		},
		Options: []services.Option{
			{Key: "queries", Label: k("queries"), Group: figures, Default: true},
			{Key: "blocked", Label: k("blocked"), Group: figures, Default: true},
			{Key: "share", Label: k("share"), Group: figures, Default: true},
			{Key: "latency", Label: k("latency_option"), Group: figures, Default: true},
			{Key: "safebrowsing", Label: k("safebrowsing"), Group: figures, Default: true},
			{Key: "parental", Label: k("parental"), Group: figures, Default: true},
			{Key: "safesearch", Label: k("safesearch"), Group: figures, Default: false},
			{Key: "chart", Label: k("chart_option"), Group: chart, Default: true},
			{Key: "top_blocked", Label: k("top_blocked"), Group: lists, Default: true},
			{Key: "top_clients", Label: k("top_clients"), Group: lists, Default: true},
			{Key: "top_queried", Label: k("top_queried"), Group: lists, Default: false},
			{Key: "upstreams", Label: k("upstreams_option"), Group: lists, Default: false},
			{Key: "status", Label: k("status_option"), Group: foot, Default: true},
			{Key: "lists_rules", Label: k("lists_rules"), Group: foot, Default: true},
			{Key: "version", Label: "widget.service.version", Group: foot, Default: true},
			{Key: "link", Label: "widget.service.link", Group: foot, Default: true},
			{Key: "act_pause", Label: k("pause_option"), Group: actions, Default: true},
			{Key: "act_filters", Label: k("filters_option"), Group: actions, Default: true},
		},
		Actions: []services.Action{
			{ID: "pause", Label: k("pause"), Icon: "pause", Choices: pauses, Menu: k("pause_menu"), Duration: true, Option: "act_pause",
				Confirm: &services.Confirm{Title: k("pause_title"), Text: k("pause_text"), Forever: k("pause_forever"), Button: k("pause_button")},
				Busy:    k("pausing"), Done: k("paused_done")},
			{ID: "resume", Label: k("resume"), Icon: "play", Accent: true, Option: "act_pause", Busy: k("resuming"), Done: k("resumed_done")},
			filter("safebrowsing"), filter("parental"), filter("safesearch"),
		},
		Refresh: []int{30, 60, 300}, RefreshDefault: 60, TogglesTitle: k("filters"),
	}
}

/* ------------------------------------------------------------------ talking */

// conn is one widget's way to its AdGuard Home.
type conn struct {
	base, user, password string
}

func connect(c services.Config) conn {
	return conn{base: c.URL, user: c.Values["username"], password: c.Secrets["password"]}
}

// call makes one request and returns the reply when it is a 2xx; any other
// status is the reason it is not, as the widget explains it.
func (cn conn) call(ctx context.Context, method, path string, body []byte) ([]byte, error) {
	r, err := services.Call(ctx, cn.base, services.Request{Method: method, Path: path, Body: body, User: cn.user, Password: cn.password})
	if err != nil {
		return nil, err
	}
	switch {
	case r.Status >= 200 && r.Status < 300:
		return r.Body, nil
	case r.Status == http.StatusUnauthorized || r.Status == http.StatusForbidden:
		if cn.user == "" && cn.password == "" {
			return nil, services.ErrAuthRequired
		}
		return nil, services.ErrAuthRejected
	case r.Status == http.StatusTooManyRequests || r.Status >= 500:
		// Busy or broken for now: not a sign of a version that cannot be read.
		return nil, services.ErrUnreachable
	case method == http.MethodGet:
		return nil, services.ErrUnsupported
	default:
		return nil, services.ErrRefused
	}
}

// get reads one JSON document. A reply that is not one, a page from something
// that is not AdGuard Home, is a service this adapter does not understand.
func (cn conn) get(ctx context.Context, path string, into any) error {
	b, err := cn.call(ctx, http.MethodGet, path, nil)
	if err != nil {
		return err
	}
	if json.Unmarshal(b, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

/* ------------------------------------------------------------------ reading */

type status struct {
	Version  string `json:"version"`
	Running  bool   `json:"running"`
	Enabled  bool   `json:"protection_enabled"`
	PausedMs int64  `json:"protection_disabled_duration"` // what is left of a pause
}

// ranking is AdGuard Home's list shape: [{"name": count}, …], in its order.
type ranking []map[string]float64

func (r ranking) items(rows int) []services.ListItem {
	out := []services.ListItem{}
	for _, entry := range r {
		// Each entry has one key; sorting keeps a malformed one stable.
		keys := make([]string, 0, len(entry))
		for name := range entry {
			keys = append(keys, name)
		}
		sort.Strings(keys)
		for _, name := range keys {
			if len(out) == rows {
				return out
			}
			out = append(out, services.ListItem{Label: name, Value: entry[name]})
		}
	}
	return out
}

type stats struct {
	TimeUnits   string    `json:"time_units"` // "hours" or "days"
	Queries     float64   `json:"num_dns_queries"`
	Blocked     float64   `json:"num_blocked_filtering"`
	SafeBrowse  float64   `json:"num_replaced_safebrowsing"`
	SafeSearch  float64   `json:"num_replaced_safesearch"`
	Parental    float64   `json:"num_replaced_parental"`
	AvgSeconds  float64   `json:"avg_processing_time"`
	QuerySeries []float64 `json:"dns_queries"`
	BlockSeries []float64 `json:"blocked_filtering"`
	TopBlocked  ranking   `json:"top_blocked_domains"`
	TopClients  ranking   `json:"top_clients"`
	TopQueried  ranking   `json:"top_queried_domains"`
	Upstreams   ranking   `json:"top_upstreams_responses"`
}

type filtering struct {
	Filters []struct {
		Enabled bool    `json:"enabled"`
		Rules   float64 `json:"rules_count"`
	} `json:"filters"`
}

type switched struct {
	Enabled bool `json:"enabled"`
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	s, cn := a.Schema(), connect(c)
	shows := func(key string) bool { return c.Shows(s, key) }

	var st status
	if err := cn.get(ctx, "/control/status", &st); err != nil {
		return services.View{}, err
	}
	var sx stats
	if err := cn.get(ctx, "/control/stats", &sx); err != nil {
		return services.View{}, err
	}
	now := time.Now()
	v := services.View{Toggles: map[string]bool{}}

	// Figures, in the order a tile keeps them: the details after the counts
	// only fill a full one.
	add := func(key string, kpi services.KPI) {
		if shows(key) {
			kpi.Key = key
			v.KPIs = append(v.KPIs, kpi)
		}
	}
	add("queries", services.KPI{Label: k("queries"), Value: services.Num(sx.Queries)})
	add("blocked", services.KPI{Label: k("blocked"), Value: services.Num(sx.Blocked), Tone: "accent"})
	share := services.KPI{Label: k("share"), Unit: "%", Decimals: 1, Full: true}
	if sx.Queries > 0 {
		share.Value = services.Num(100 * sx.Blocked / sx.Queries)
		share.Share = services.Num(sx.Blocked / sx.Queries)
	}
	add("share", share)
	add("latency", services.KPI{Label: k("latency"), Value: services.Num(sx.AvgSeconds * 1000), Unit: "ms"})
	add("safebrowsing", services.KPI{Label: k("safebrowsing_short"), Value: services.Num(sx.SafeBrowse), Full: true})
	add("parental", services.KPI{Label: k("parental_short"), Value: services.Num(sx.Parental), Full: true})
	add("safesearch", services.KPI{Label: k("safesearch_short"), Value: services.Num(sx.SafeSearch), Full: true})

	if len(sx.QuerySeries) > services.MaxPoints || len(sx.BlockSeries) > services.MaxPoints {
		return services.View{}, services.ErrUnsupported
	}
	if shows("chart") && len(sx.QuerySeries) > 0 {
		v.Charts = []services.Chart{activity(sx, now)}
	}

	rows, _ := strconv.Atoi(c.Value(s, "rows"))
	if rows <= 0 {
		rows = 5
	}
	list := func(key, title, tone string, r ranking) {
		if shows(key) {
			v.Lists = append(v.Lists, services.List{Key: key, Title: title, Tone: tone, Items: r.items(rows)})
		}
	}
	list("top_blocked", k("top_blocked"), "bad", sx.TopBlocked)
	list("top_clients", k("top_clients"), "", sx.TopClients)
	list("top_queried", k("top_queried"), "", sx.TopQueried)
	list("upstreams", k("upstreams"), "", sx.Upstreams)

	// The foot: protection on, paused (and for how long), or not running.
	switch {
	case !st.Running:
		v.Status = services.Status{Tone: "warn", Text: k("stopped")}
	case st.Enabled:
		v.Status = services.Status{Tone: "ok", Text: k("on")}
		v.Actions = append(v.Actions, "pause")
	default:
		v.Status = services.Status{Tone: "warn", Text: k("paused")}
		if st.PausedMs > 0 {
			v.Status.Until = now.UnixMilli() + st.PausedMs
		}
		v.Actions = append(v.Actions, "resume")
	}
	if st.Running && st.Enabled && shows("lists_rules") {
		var f filtering
		if err := cn.get(ctx, "/control/filtering/status", &f); err != nil {
			return services.View{}, err
		}
		var count, rules float64
		for _, l := range f.Filters {
			if l.Enabled {
				count++
				rules += l.Rules
			}
		}
		v.Status.Facts = []services.Fact{{Label: k("lists"), Value: count}, {Label: k("rules"), Value: rules}}
	}
	if !shows("status") {
		v.Status.Text, v.Status.Facts = "", nil
	}

	// The switches are only asked about when their menu can be shown.
	if shows("act_filters") {
		for _, id := range filters {
			var sw switched
			if err := cn.get(ctx, "/control/"+id+"/status", &sw); err != nil {
				return services.View{}, err
			}
			v.Toggles[id] = sw.Enabled
			v.Actions = append(v.Actions, id)
		}
	}
	if shows("version") {
		v.Note = st.Version
	}
	if shows("link") {
		v.Link = c.URL
	}
	return v, nil
}

// activity is the queries and the blocked ones over the stats period: one bar
// an hour over the last day, or one a day over a longer period, the last one
// being the hour or day under way.
func activity(sx stats, now time.Time) services.Chart {
	step, title := time.Hour, k("last_24h")
	if sx.TimeUnits == "days" {
		step, title = 24*time.Hour, k("by_day")
	}
	n := len(sx.QuerySeries)
	times := make([]int64, n)
	queries := make([]*float64, n)
	blocked := make([]*float64, n)
	last := now.Truncate(step)
	for i := range sx.QuerySeries {
		times[i] = last.Add(-time.Duration(n-1-i) * step).UnixMilli()
		queries[i] = services.Num(sx.QuerySeries[i])
		if i < len(sx.BlockSeries) {
			blocked[i] = services.Num(sx.BlockSeries[i])
		}
	}
	return services.Chart{Key: "activity", Kind: "bars", Title: title, Times: times, Series: []services.Series{
		{Label: k("queries"), Of: "queries", Points: queries},
		{Label: k("blocked_short"), Of: "blocked", Tone: "accent", Points: blocked},
	}}
}

/* ------------------------------------------------------------------ acting */

func (adapter) Act(ctx context.Context, c services.Config, action, value string) error {
	cn := connect(c)
	switch action {
	case "pause", "resume":
		body := map[string]any{"enabled": action == "resume"}
		if ms, _ := strconv.ParseInt(value, 10, 64); action == "pause" && ms > 0 {
			body["duration"] = ms
		}
		b, _ := json.Marshal(body)
		_, err := cn.call(ctx, http.MethodPost, "/control/protection", b)
		return err
	case "safebrowsing", "parental":
		verb := "disable"
		if value == "on" {
			verb = "enable"
		}
		// No body, and so no Content-Type: AdGuard Home refuses an empty JSON one.
		_, err := cn.call(ctx, http.MethodPost, "/control/"+action+"/"+verb, nil)
		return err
	case "safesearch":
		// The settings are written whole: what is read back, with only the
		// switch changed, so the engines its owner chose stay as they were.
		var settings map[string]any
		if err := cn.get(ctx, "/control/safesearch/status", &settings); err != nil {
			return err
		}
		// A service that answers nothing here is not the one this widget is for.
		if settings == nil {
			return services.ErrUnsupported
		}
		settings["enabled"] = value == "on"
		b, _ := json.Marshal(settings)
		_, err := cn.call(ctx, http.MethodPut, "/control/safesearch/settings", b)
		return err
	}
	return fmt.Errorf("adguard: no action %q", action)
}
