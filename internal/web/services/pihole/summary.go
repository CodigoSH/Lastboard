package pihole

import (
	"cmp"
	"context"
	"net/url"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

type counts struct {
	Queries struct {
		Total, Blocked, Cached float64
		Percent                float64 `json:"percent_blocked"`
	}
	Clients struct{ Active float64 }
	Gravity gravity
}

type gravity struct {
	// Negative when the lists were never made.
	Domains float64 `json:"domains_being_blocked"`
	Updated float64 `json:"last_update"`
}

// domains is how many the lists have, nil when nobody has counted them.
func (g gravity) domains() *float64 {
	if g.Domains < 0 {
		return nil
	}
	return services.Num(g.Domains)
}

// ranking is one of Pi-hole's lists of who or what comes most.
type ranking struct {
	Domains   []ranked
	Clients   []ranked
	Upstreams []ranked
	// Total is -1 when its privacy level keeps the names to itself.
	Total float64 `json:"total_queries"`
}

type ranked struct {
	Domain, Name, IP string
	Count            float64
}

func (r *reading) summary(ctx context.Context) error {
	n, _ := strconv.Atoi(r.c.Value(r.s, "rows"))
	if n != 10 {
		n = 5
	}
	lists := []struct {
		key, title, tone, path, blocked string
		got                             ranking
	}{
		{key: "top_blocked", title: dns("top_blocked"), tone: "bad", path: "/stats/top_domains", blocked: "true"},
		{key: "top_clients", title: dns("top_clients"), path: "/stats/top_clients", blocked: "false"},
		{key: "blocked_clients", title: k("blocked_clients"), tone: "bad", path: "/stats/top_clients", blocked: "true"},
		{key: "top_queried", title: dns("top_queried"), path: "/stats/top_domains", blocked: "false"},
		{key: "upstreams", title: dns("upstreams"), path: "/stats/upstreams"},
	}
	var c counts
	var h history
	asks := []func() error{
		func() error { return r.get(ctx, "/stats/summary", nil, &c) },
		func() error {
			if !r.shows("chart") {
				return nil
			}
			return r.get(ctx, "/history", nil, &h)
		},
	}
	wanted := func(key string) bool { return r.shows(key) && !r.private() }
	for i := range lists {
		l := &lists[i]
		if !wanted(l.key) {
			continue
		}
		var q url.Values
		if l.blocked != "" {
			q = url.Values{"blocked": {l.blocked}, "count": {strconv.Itoa(n)}}
		}
		asks = append(asks, func() error { return r.get(ctx, l.path, q, &l.got) })
	}
	if err := services.Together(asks...); err != nil {
		return err
	}

	r.kpi("queries", services.KPI{Label: dns("queries"), Value: services.Num(c.Queries.Total)})
	r.kpi("blocked", services.KPI{Label: dns("blocked"), Value: services.Num(c.Queries.Blocked), Tone: "accent"})
	share := services.KPI{Label: dns("share"), Unit: "%", Decimals: 1, Full: true}
	cached := services.KPI{Label: k("cached"), Unit: "%", Full: true}
	if c.Queries.Total > 0 {
		share.Value, share.Share = services.Num(c.Queries.Percent), services.Num(c.Queries.Percent/100)
		cached.Value = services.Num(100 * c.Queries.Cached / c.Queries.Total)
	}
	r.kpi("share", share)
	r.kpi("domains", services.KPI{Label: k("domains_short"), Value: c.Gravity.domains()})
	r.kpi("clients", services.KPI{Label: k("clients"), Value: services.Num(c.Clients.Active), Full: true})
	r.kpi("cached", cached)

	if len(h.History) > 0 {
		r.view.Charts = []services.Chart{h.chart(r.now)}
	}
	for _, l := range lists {
		if !wanted(l.key) {
			continue
		}
		if l.got.Total < 0 {
			r.view.Status.Text = k("hidden")
			continue
		}
		out := services.List{Key: l.key, Title: l.title, Tone: l.tone, Items: []services.ListItem{}}
		for _, x := range append(append(l.got.Domains, l.got.Clients...), l.got.Upstreams...) {
			// Two of the ways out are not one: what it stopped, and what it knew.
			if len(out.Items) == n || (l.key == "upstreams" && (x.IP == "blocklist" || x.IP == "cache")) {
				continue
			}
			out.Items = append(out.Items, services.ListItem{Label: cmp.Or(x.Domain, x.Name, x.IP), Value: x.Count})
		}
		r.view.Lists = append(r.view.Lists, out)
	}
	return nil
}

// history is how many queries there were every ten minutes of the last day.
type history struct {
	History []struct{ Timestamp, Total, Blocked float64 }
}

// chart adds them up by the hour, the last one being the hour under way.
func (h history) chart(now time.Time) services.Chart {
	const hours = 24
	hour := int64(time.Hour / time.Second)
	last := now.Unix() / hour
	times := make([]int64, hours)
	queries, blocked := make([]*float64, hours), make([]*float64, hours)
	for i := range times {
		times[i] = (last - int64(hours-1-i)) * hour * 1000
		queries[i], blocked[i] = services.Num(0), services.Num(0)
	}
	for _, x := range h.History {
		if i := hours - 1 - (last - int64(x.Timestamp)/hour); i >= 0 && i < hours {
			*queries[i] += x.Total
			*blocked[i] += x.Blocked
		}
	}
	return services.Chart{Key: "activity", Kind: "bars", Title: dns("last_24h"), Times: times, Series: []services.Series{
		{Label: dns("queries"), Of: "queries", Points: queries},
		{Label: dns("blocked_short"), Of: "blocked", Tone: "accent", Points: blocked},
	}}
}
