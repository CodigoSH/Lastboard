//go:build servicepreview

// Package servicepreview registers two made-up services shaped like a DNS
// filter and a speed test, with invented figures and no network, so the
// service widget can be looked at in a browser before a real service is
// reachable. Only a build with the servicepreview tag has it: the binary that
// ships never does.
package servicepreview

import (
	"context"
	"math"
	"strconv"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() {
	services.Register(&dns{toggles: map[string]bool{"safebrowsing": true}})
	services.Register(&speed{})
}

var mu sync.Mutex

/* ------------------------------------------------------------- DNS filter */

type dns struct {
	pausedUntil int64
	forever     bool
	toggles     map[string]bool
}

func (*dns) Schema() services.Schema {
	durations := []services.Choice{
		{Value: "30000", Label: "30 s"}, {Value: "60000", Label: "1 min"}, {Value: "600000", Label: "10 min"},
		{Value: "3600000", Label: "1 h"}, {Value: "28800000", Label: "8 h"}, {Value: "86400000", Label: "24 h"},
		{Value: "0", Label: "Until resumed", Wide: true},
	}
	return services.Schema{
		ID: "preview-dns", Name: "Preview DNS", Icon: "adguard-home", URLHint: "http://192.168.1.2:3000",
		Fields: []services.Field{
			{Key: "credentials", Kind: services.FieldSecret, Label: "User and password", Hint: "Stored on the server, sent only to this address."},
			{Key: "rows", Kind: services.FieldSelect, Label: "Rows per list", Group: "Lists", Default: "5",
				Choices: []services.Choice{{Value: "5", Label: "5"}, {Value: "10", Label: "10"}}},
		},
		Options: []services.Option{
			{Key: "queries", Label: "Queries", Group: "Figures", Default: true},
			{Key: "blocked", Label: "Blocked", Group: "Figures", Default: true},
			{Key: "share", Label: "% blocked", Group: "Figures", Default: true},
			{Key: "latency", Label: "Average response", Group: "Figures", Default: true},
			{Key: "chart", Label: "Activity over 24 h", Group: "Chart", Default: true},
			{Key: "top_blocked", Label: "Most blocked", Group: "Lists", Default: true},
			{Key: "top_clients", Label: "Busiest clients", Group: "Lists", Default: true},
			{Key: "act_pause", Label: "Pause protection", Group: "Actions", Default: true},
			{Key: "act_filters", Label: "Filters", Group: "Actions", Default: true},
		},
		Actions: []services.Action{
			{ID: "pause", Label: "Pause", Icon: "pause", Choices: durations, Menu: "Pause for", Duration: true, Option: "act_pause",
				Confirm: &services.Confirm{Title: "Pause {name}?", Text: "Ads come back until {until}.", Forever: "Ads come back until you resume.", Button: "Pause {choice}"},
				Busy:    "Pausing", Done: "{name} paused"},
			{ID: "resume", Label: "Resume", Icon: "play", Accent: true, Option: "act_pause", Busy: "Resuming", Done: "{name} resumed"},
			{ID: "safebrowsing", Label: "Safe browsing", Toggle: true, Option: "act_filters"},
			{ID: "parental", Label: "Parental control", Toggle: true, Option: "act_filters"},
			{ID: "safesearch", Label: "Safe search", Toggle: true, Option: "act_filters"},
		},
		Refresh: []int{30, 60, 300}, RefreshDefault: 60, TogglesTitle: "Filters",
	}
}

func (d *dns) Read(_ context.Context, c services.Config) (services.View, error) {
	mu.Lock()
	defer mu.Unlock()
	s := d.Schema()
	now := time.Now()
	hourly := make([]*float64, 24)
	blocked := make([]*float64, 24)
	times := make([]int64, 24)
	for i := range hourly {
		v := 900 + 700*math.Sin(float64(i)/3.8) + float64(i*37%200)
		hourly[i] = services.Num(math.Round(v))
		blocked[i] = services.Num(math.Round(v * 0.21))
		times[i] = now.Add(time.Duration(i-23) * time.Hour).UnixMilli()
	}
	rows := 5
	if c.Value(s, "rows") == "10" {
		rows = 10
	}
	domains := []string{"doubleclick.net", "app-measurement.com", "graph.facebook.com", "ads.youtube.com", "telemetry.microsoft.com",
		"tracking.example.org", "pixel.ads.net", "metrics.icloud.com", "analytics.tiktok.com", "very-long-subdomain.of.an.advertising-network.example.com"}
	clients := []string{"pc-salon", "iphone-ana", "tv-dormitorio", "192.168.1.44", "nas", "portatil", "tablet", "consola", "impresora", "router"}
	list := func(names []string, top float64) []services.ListItem {
		out := make([]services.ListItem, 0, rows)
		for i := 0; i < rows; i++ {
			out = append(out, services.ListItem{Label: names[i], Value: math.Round(top / float64(i+1))})
		}
		return out
	}
	var kpis []services.KPI
	add := func(key string, k services.KPI) {
		if c.Shows(s, key) {
			k.Key = key
			kpis = append(kpis, k)
		}
	}
	add("queries", services.KPI{Label: "Queries", Value: services.Num(48213)})
	add("blocked", services.KPI{Label: "Blocked", Value: services.Num(10144), Tone: "accent"})
	add("share", services.KPI{Label: "% blocked", Value: services.Num(21.0), Unit: "%", Decimals: 1, Share: services.Num(0.21)})
	add("latency", services.KPI{Label: "Response", Value: services.Num(14), Unit: "ms"})

	v := services.View{KPIs: kpis, Note: "v0.107.57", Link: c.URL, Toggles: map[string]bool{}}
	if c.Shows(s, "chart") {
		v.Charts = []services.Chart{{Key: "activity", Kind: "bars", Title: "Last 24 h", Times: times,
			Series: []services.Series{{Label: "Queries", Points: hourly}, {Label: "Blocked", Tone: "accent", Points: blocked}}}}
	}
	if c.Shows(s, "top_blocked") {
		v.Lists = append(v.Lists, services.List{Key: "top_blocked", Title: "Most blocked", Tone: "bad", Items: list(domains, 2140)})
	}
	if c.Shows(s, "top_clients") {
		v.Lists = append(v.Lists, services.List{Key: "top_clients", Title: "Busiest clients", Items: list(clients, 18330)})
	}
	paused := d.forever || d.pausedUntil > now.UnixMilli()
	if paused {
		v.Status = services.Status{Tone: "warn", Text: "Protection paused", Until: d.pausedUntil}
		v.Actions = []string{"resume"}
	} else {
		v.Status = services.Status{Tone: "ok", Text: "Protection on", Facts: []services.Fact{{Label: "Lists", Value: 6}, {Label: "Rules", Value: 312540}}}
		v.Actions = []string{"pause"}
	}
	for _, id := range []string{"safebrowsing", "parental", "safesearch"} {
		v.Toggles[id] = d.toggles[id]
		v.Actions = append(v.Actions, id)
	}
	return v, nil
}

func (d *dns) Act(_ context.Context, _ services.Config, action, value string) error {
	time.Sleep(2 * time.Second)
	mu.Lock()
	defer mu.Unlock()
	switch action {
	case "pause":
		ms, _ := strconv.ParseInt(value, 10, 64)
		d.forever = ms == 0
		d.pausedUntil = time.Now().UnixMilli() + ms
	case "resume":
		d.forever, d.pausedUntil = false, 0
	default:
		d.toggles[action] = value == "on"
	}
	return nil
}

/* -------------------------------------------------------------- speed test */

type speed struct{ paused bool }

func (*speed) Schema() services.Schema {
	return services.Schema{
		ID: "preview-speed", Name: "Preview Speed", Icon: "myspeed", URLHint: "http://192.168.1.9:5216",
		Fields: []services.Field{
			{Key: "password", Kind: services.FieldSecret, Label: "Password", Optional: true, Hint: "Empty if it has no password."},
			{Key: "period", Kind: services.FieldSelect, Label: "Period", Group: "Period", Default: "7d",
				Choices: []services.Choice{{Value: "1d", Label: "24 h"}, {Value: "7d", Label: "7 days"}, {Value: "30d", Label: "30 days"}}},
		},
		Options: []services.Option{
			{Key: "down", Label: "Download", Group: "Last test", Default: true},
			{Key: "up", Label: "Upload", Group: "Last test", Default: true},
			{Key: "ping", Label: "Ping", Group: "Last test", Default: true},
			{Key: "chart", Label: "Download and upload chart", Group: "Period", Default: true},
			{Key: "table", Label: "Minimum, average and maximum", Group: "Period", Default: true},
			{Key: "runs", Label: "Tests and failures", Group: "Period", Default: true},
			{Key: "act_run", Label: "Test now", Group: "Actions", Default: true},
			{Key: "act_pause", Label: "Pause and resume tests", Group: "Actions", Default: true},
		},
		Actions: []services.Action{
			{ID: "run", Label: "Test now", Icon: "play", Accent: true, Option: "act_run", Busy: "Testing", Done: "{name}: test finished"},
			{ID: "pause", Label: "Pause", Icon: "pause", Option: "act_pause",
				Confirm: &services.Confirm{Title: "Pause the tests of {name}?", Text: "No test runs until you resume.", Button: "Pause"}, Done: "{name}: tests paused"},
			{ID: "resume", Label: "Resume", Icon: "play", Option: "act_pause", Done: "{name}: tests resumed"},
		},
		Refresh: []int{60, 300, 900}, RefreshDefault: 300,
	}
}

func (sp *speed) Read(_ context.Context, c services.Config) (services.View, error) {
	mu.Lock()
	defer mu.Unlock()
	s := sp.Schema()
	now := time.Now()
	n := 7 * 24
	times := make([]int64, n)
	down := make([]*float64, n)
	up := make([]*float64, n)
	marks := make([]bool, 0, 48)
	for i := 0; i < n; i++ {
		times[i] = now.Add(time.Duration(i-n+1) * time.Hour).UnixMilli()
		if i%41 == 17 {
			continue // a failed test: a gap, not a zero
		}
		down[i] = services.Num(math.Round(560 + 80*math.Sin(float64(i)/6)))
		up[i] = services.Num(math.Round(52 + 6*math.Cos(float64(i)/5)))
	}
	for i := 0; i < 48; i++ {
		marks = append(marks, i%17 != 9)
	}
	var kpis []services.KPI
	if c.Shows(s, "down") {
		kpis = append(kpis, services.KPI{Key: "down", Label: "Download", Value: services.Num(587.4), Unit: "Mb/s", Decimals: 1, Arrow: "down"})
	}
	if c.Shows(s, "up") {
		kpis = append(kpis, services.KPI{Key: "up", Label: "Upload", Value: services.Num(51.2), Unit: "Mb/s", Decimals: 1, Arrow: "up"})
	}
	if c.Shows(s, "ping") {
		kpis = append(kpis, services.KPI{Key: "ping", Label: "Ping", Value: services.Num(9), Unit: "ms"})
	}
	v := services.View{KPIs: kpis, Note: "v1.0.9", Link: c.URL}
	if c.Shows(s, "chart") {
		v.Charts = []services.Chart{{Key: "speed", Kind: "lines", Title: "Last 7 days", Times: times,
			Series: []services.Series{{Label: "Download", Tone: "accent", Points: down}, {Label: "Upload", Tone: "ok", Points: up}}}}
	}
	if c.Shows(s, "table") {
		v.Table = &services.Table{Key: "minmax", Columns: []string{"Min", "Avg", "Max"}, Rows: []services.TableRow{
			{Label: "Download", Unit: "Mb/s", Values: []*float64{services.Num(402), services.Num(561), services.Num(641)}},
			{Label: "Upload", Unit: "Mb/s", Values: []*float64{services.Num(41), services.Num(51), services.Num(58)}},
			{Label: "Ping", Unit: "ms", Values: []*float64{services.Num(7), services.Num(9), nil}},
		}}
	}
	if c.Shows(s, "runs") {
		v.Runs = &services.Runs{Title: "Tests", Total: 168, Failed: 4, Marks: marks}
	}
	if sp.paused {
		v.Status = services.Status{Tone: "warn", Text: "Tests paused"}
		v.Actions = []string{"resume"}
	} else {
		v.Status = services.Status{Tone: "ok", Text: "Tests running", At: now.Add(-42 * time.Minute).UnixMilli()}
		v.Actions = []string{"run", "pause"}
	}
	return v, nil
}

func (sp *speed) Act(_ context.Context, _ services.Config, action, _ string) error {
	time.Sleep(3 * time.Second)
	mu.Lock()
	defer mu.Unlock()
	switch action {
	case "pause":
		sp.paused = true
	case "resume":
		sp.paused = false
	}
	return nil
}
