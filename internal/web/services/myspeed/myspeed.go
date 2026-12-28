// Package myspeed is the MySpeed service: the last speed test, the tests of a
// period drawn and summed up, whether the automatic tests run, and the buttons
// that run one now and pause or resume them.
//
// Everything goes through MySpeed's own API, with its password in the
// "password" header when it has one:
//
//	GET  /api/config                    whether the password gives full access (viewMode)
//	GET  /api/speedtests?hours=&limit=  the tests of a period, newest first
//	GET  /api/speedtests/status         {paused, running}
//	GET  /api/info/version              {local, remote}
//	POST /api/speedtests/run            answers once the test is over
//	POST /api/speedtests/pause          {"resumeIn": -1}: until resumed
//	POST /api/speedtests/continue
//
// Speeds come in Mb/s and times in ms. A wrong password, where MySpeed lets
// anybody look, is not refused: the reply only says viewMode, so that is how
// a wrong one is told from a right one.
package myspeed

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// k is a text of this service in the page's language tables.
func k(name string) string { return "widget.service.myspeed." + name }

// periods are the choices of the period field, in hours.
var periods = map[string]int{"1d": 24, "7d": 168, "30d": 720}

// marks is how many of the latest tests the strip under the chart shows.
const marks = 48

func (adapter) Schema() services.Schema {
	last, period, foot, actions := k("group_last"), k("group_period"), "widget.service.group_foot", "widget.service.group_actions"
	return services.Schema{
		ID: "myspeed", Name: "MySpeed", Icon: "myspeed", URLHint: "http://192.168.1.9:5216",
		Category: services.CategoryNetwork, About: k("about"),
		Fields: []services.Field{
			{Key: "password", Kind: services.FieldSecret, Label: k("password"), Hint: k("password_hint"), Optional: true},
			{Key: "period", Kind: services.FieldSelect, Label: k("period"), Group: period, Default: "7d",
				Choices: []services.Choice{{Value: "1d", Label: k("last_24h")}, {Value: "7d", Label: k("days_7")}, {Value: "30d", Label: k("days_30")}}},
		},
		Options: []services.Option{
			{Key: "down", Label: k("down"), Group: last, Default: true},
			{Key: "up", Label: k("up"), Group: last, Default: true},
			{Key: "ping", Label: k("ping"), Group: last, Default: true},
			{Key: "jitter", Label: k("jitter"), Group: last, Default: true},
			{Key: "chart", Label: k("chart_option"), Group: period, Default: true},
			{Key: "chart_ping", Label: k("chart_ping_option"), Group: period},
			{Key: "table", Label: k("table_option"), Group: period, Default: true},
			{Key: "runs", Label: k("runs_option"), Group: period, Default: true},
			{Key: "when", Label: k("when_option"), Group: foot, Default: true},
			{Key: "status", Label: k("status_option"), Group: foot, Default: true},
			{Key: "version", Label: "widget.service.version", Group: foot, Default: true},
			{Key: "link", Label: "widget.service.link", Group: foot, Default: true},
			{Key: "act_run", Label: k("run"), Group: actions, Default: true},
			{Key: "act_pause", Label: k("pause_option"), Group: actions, Default: true},
		},
		Actions: []services.Action{
			{ID: "run", Label: k("run"), Icon: "play", Option: "act_run", Busy: k("testing"), Done: k("run_done")},
			{ID: "pause", Label: k("pause"), Icon: "pause", Option: "act_pause",
				Confirm: &services.Confirm{Title: k("pause_title"), Text: k("pause_text"), Button: k("pause")},
				Busy:    k("pausing"), Done: k("paused_done")},
			{ID: "resume", Label: k("resume"), Icon: "play", Accent: true, Option: "act_pause", Busy: k("resuming"), Done: k("resumed_done")},
		},
		Refresh: []int{60, 300, 900}, RefreshDefault: 300,
	}
}

/* --------------------------------------------------------------- the calls */

type conn struct{ base, password string }

func connect(c services.Config) conn { return conn{base: c.URL, password: c.Secrets["password"]} }

// call makes one request and returns the reply when it is a 2xx; any other
// status is the reason it is not, as the widget explains it.
func (cn conn) call(ctx context.Context, method, path string, query url.Values, body []byte) ([]byte, error) {
	req := services.Request{Method: method, Path: path, Query: query, Body: body}
	if cn.password != "" {
		req.Header = http.Header{"Password": {cn.password}}
	}
	r, err := services.Call(ctx, cn.base, req)
	if err != nil {
		return nil, err
	}
	switch {
	case r.Status >= 200 && r.Status < 300:
		return r.Body, nil
	case r.Status == http.StatusUnauthorized || r.Status == http.StatusForbidden:
		if cn.password == "" {
			return nil, services.ErrAuthRequired
		}
		return nil, services.ErrAuthRejected
	case r.Status == http.StatusTooManyRequests || r.Status >= 500:
		// Busy or broken for now: not a sign of a version that cannot be read.
		return nil, services.ErrUnreachable
	case method == http.MethodGet:
		return nil, services.ErrUnsupported
	default:
		// 410: paused, or no test provider chosen; 409: one is running.
		return nil, services.ErrRefused
	}
}

// get reads one JSON document. A reply that is not one, a page from something
// that is not MySpeed, is a service this adapter does not understand.
func (cn conn) get(ctx context.Context, path string, query url.Values, into any) error {
	b, err := cn.call(ctx, http.MethodGet, path, query, nil)
	if err != nil {
		return err
	}
	if json.Unmarshal(b, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

/* ------------------------------------------------------------------ reading */

type settings struct {
	ViewMode *bool `json:"viewMode"` // true: the password gives a look, not the buttons
}

type state struct {
	Paused  bool `json:"paused"`
	Running bool `json:"running"`
}

type test struct {
	Ping     float64  `json:"ping"`
	Jitter   *float64 `json:"jitter"` // not sent by every version
	Download float64  `json:"download"`
	Upload   float64  `json:"upload"`
	Error    *string  `json:"error"`
	Created  string   `json:"created"`
	at       int64
}

// failed: MySpeed keeps a failed test with its error, and -1 for each figure.
func (t test) failed() bool {
	return (t.Error != nil && *t.Error != "") || t.Download < 0 || t.Upload < 0
}

// speed is a figure in Mb/s: whole above 100, with a tenth below.
func speed(label, arrow string, v *float64) services.KPI {
	d := 0
	if v != nil && *v < 100 {
		d = 1
	}
	return services.KPI{Label: label, Value: v, Unit: "Mb/s", Decimals: d, Arrow: arrow}
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	s := a.Schema()
	shows := func(key string) bool { return c.Shows(s, key) }
	cn := connect(c)

	var cf settings
	if err := cn.get(ctx, "/api/config", nil, &cf); err != nil {
		return services.View{}, err
	}
	if cf.ViewMode == nil {
		return services.View{}, services.ErrUnsupported
	}
	// Where anybody may look, MySpeed takes a wrong password as no password.
	if *cf.ViewMode && cn.password != "" {
		return services.View{}, services.ErrAuthRejected
	}
	var st state
	if err := cn.get(ctx, "/api/speedtests/status", nil, &st); err != nil {
		return services.View{}, err
	}
	hours, ok := periods[c.Value(s, "period")]
	if !ok {
		hours = periods["7d"]
	}
	var tests []test
	q := url.Values{"hours": {strconv.Itoa(hours)}, "limit": {strconv.Itoa(services.MaxPoints)}}
	if err := cn.get(ctx, "/api/speedtests", q, &tests); err != nil {
		return services.View{}, err
	}
	if len(tests) > services.MaxPoints {
		return services.View{}, services.ErrUnsupported
	}
	for i := range tests {
		t, err := time.Parse(time.RFC3339, tests[i].Created)
		if err != nil {
			return services.View{}, services.ErrUnsupported
		}
		tests[i].at = t.UnixMilli()
	}
	sort.SliceStable(tests, func(i, j int) bool { return tests[i].at < tests[j].at })

	var latest *test
	for i := len(tests) - 1; i >= 0; i-- {
		if !tests[i].failed() {
			latest = &tests[i]
			break
		}
	}
	var down, up, ping, jitter *float64
	if latest != nil {
		down, up, ping, jitter = services.Num(latest.Download), services.Num(latest.Upload), services.Num(latest.Ping), latest.Jitter
	}

	v := services.View{}
	add := func(key string, kpi services.KPI) {
		if shows(key) {
			kpi.Key = key
			v.KPIs = append(v.KPIs, kpi)
		}
	}
	add("down", speed(k("down"), "down", down))
	add("up", speed(k("up"), "up", up))
	add("ping", services.KPI{Label: k("ping"), Value: ping, Unit: "ms"})
	// A version that does not measure jitter has no place for it.
	if latest == nil || jitter != nil {
		add("jitter", services.KPI{Label: k("jitter"), Value: jitter, Unit: "ms", Decimals: 1, Full: true})
	}

	title := map[int]string{24: k("last_24h"), 168: k("days_7"), 720: k("days_30")}[hours]
	if shows("chart") && len(tests) > 0 {
		ch := services.Chart{Key: "speed", Kind: "lines", Title: title}
		dn := services.Series{Label: k("down"), Of: "down", Tone: "ok", Unit: "Mb/s"}
		upl := services.Series{Label: k("up"), Of: "up", Tone: "accent", Unit: "Mb/s"}
		pg := services.Series{Label: k("ping"), Of: "ping", Unit: "ms"}
		for _, t := range tests {
			ch.Times = append(ch.Times, t.at)
			if t.failed() {
				// A failed test is a gap in the line, not a fall to zero.
				dn.Points, upl.Points, pg.Points = append(dn.Points, nil), append(upl.Points, nil), append(pg.Points, nil)
				continue
			}
			dn.Points = append(dn.Points, services.Num(t.Download))
			upl.Points = append(upl.Points, services.Num(t.Upload))
			pg.Points = append(pg.Points, services.Num(t.Ping))
		}
		ch.Series = []services.Series{dn, upl}
		if shows("chart_ping") {
			ch.Series = append(ch.Series, pg)
		}
		v.Charts = []services.Chart{ch}
	}
	if shows("table") {
		v.Table = &services.Table{Key: "minmax", Columns: []string{k("min"), k("avg"), k("max")}, Rows: []services.TableRow{
			{Label: "↓", Unit: "Mb/s", Values: spread(tests, func(t test) float64 { return t.Download })},
			{Label: "↑", Unit: "Mb/s", Values: spread(tests, func(t test) float64 { return t.Upload })},
			{Label: k("ping"), Unit: "ms", Values: spread(tests, func(t test) float64 { return t.Ping })},
		}}
	}
	if shows("runs") {
		r := &services.Runs{Title: k("runs"), Total: len(tests), Marks: []bool{}}
		for i, t := range tests {
			if t.failed() {
				r.Failed++
			}
			if i >= len(tests)-marks {
				r.Marks = append(r.Marks, !t.failed())
			}
		}
		v.Runs = r
	}

	switch {
	case st.Running:
		v.Status = services.Status{Tone: "busy", Text: k("testing")}
	case st.Paused:
		v.Status = services.Status{Tone: "warn", Text: k("paused")}
		v.Actions = []string{"resume"}
	default:
		v.Status = services.Status{Tone: "ok"}
		v.Actions = []string{"run", "pause"}
	}
	if !shows("status") {
		v.Status.Text = ""
	}
	// When the last test was, while the tests run as they should: paused or
	// busy, the state is the news.
	if latest != nil && shows("when") && !st.Running && !st.Paused {
		v.Status.At = latest.at
	}
	// The buttons need the whole password: with a look only, there are none.
	if *cf.ViewMode {
		v.Actions = nil
	}
	if shows("version") {
		var ver struct {
			Local string `json:"local"`
		}
		// Older versions do not say: the widget goes without it.
		if cn.get(ctx, "/api/info/version", nil, &ver) == nil && ver.Local != "" {
			v.Note = "v" + ver.Local
		}
	}
	if shows("link") {
		v.Link = c.URL
	}
	return v, nil
}

// spread is the lowest, the mean and the highest of a figure over the tests
// that did not fail; nothing when none did.
func spread(tests []test, of func(test) float64) []*float64 {
	var lo, hi, sum float64
	n := 0
	for _, t := range tests {
		if t.failed() {
			continue
		}
		x := of(t)
		if n == 0 || x < lo {
			lo = x
		}
		if n == 0 || x > hi {
			hi = x
		}
		sum += x
		n++
	}
	if n == 0 {
		return []*float64{nil, nil, nil}
	}
	return []*float64{services.Num(lo), services.Num(sum / float64(n)), services.Num(hi)}
}

/* ------------------------------------------------------------------ acting */

func (adapter) Act(ctx context.Context, c services.Config, action, _ string) error {
	cn := connect(c)
	var path string
	var body []byte
	switch action {
	case "run":
		path = "/api/speedtests/run"
	case "pause":
		path, body = "/api/speedtests/pause", []byte(`{"resumeIn":-1}`)
	case "resume":
		path = "/api/speedtests/continue"
	default:
		return fmt.Errorf("myspeed: no action %q", action)
	}
	_, err := cn.call(ctx, http.MethodPost, path, nil, body)
	return err
}
