package pbs

import (
	"cmp"
	"context"
	"errors"
	"net/url"
	"slices"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// half is the seconds each point of the day's chart stands for.
const half = 1800

// server draws the machine the backups are on.
func (r *reading) server(ctx context.Context) error {
	var now struct {
		CPU    *float64  `json:"cpu"`
		Wait   *float64  `json:"wait"`
		Load   []float64 `json:"loadavg"`
		Uptime *float64  `json:"uptime"`
		Memory part      `json:"memory"`
		Root   part      `json:"root"`
	}
	if err := r.get(ctx, "/nodes/localhost/status", nil, &now); err != nil {
		if errors.Is(err, services.ErrReadOnly) {
			r.view.Status = services.Status{Tone: "warn", Text: k("no_server")}
			return nil
		}
		return err
	}
	percent := func(share *float64) *float64 {
		if share == nil {
			return nil
		}
		return services.Num(*share * 100)
	}
	var load *float64
	if len(now.Load) > 0 {
		load = &now.Load[0]
	}
	r.kpi("cpu", services.KPI{Label: labelCPU, Value: percent(now.CPU), Kind: services.KindPercent, Share: now.CPU, Tone: "accent"})
	r.kpi("ram", services.KPI{Label: labelRAM, Value: percent(now.Memory.share()), Kind: services.KindPercent, Share: now.Memory.share()})
	r.kpi("disk", services.KPI{Label: labelDisk, Value: percent(now.Root.share()), Kind: services.KindPercent, Share: now.Root.share()})
	r.kpi("load", services.KPI{Label: labelLoad, Value: load, Decimals: 2, Full: true})
	r.kpi("wait", services.KPI{Label: k("wait_short"), Value: percent(now.Wait), Kind: services.KindPercent, Decimals: 1, Full: true})
	r.kpi("uptime", services.KPI{Label: k("uptime"), Value: now.Uptime, Kind: services.KindSpan, Full: true})

	if r.shows("server_chart") {
		r.view.Charts = r.lastDay(ctx)
	}
	st := services.Status{Tone: "ok", Text: k("server_fine")}
	if r.shows("wear") {
		// Every disk is opened to say it: one that sleeps wakes up.
		var disks []struct {
			Name   string   `json:"name"`
			Status string   `json:"status"`
			Left   *float64 `json:"wearout"` // the life it has left, in percent
		}
		_ = r.get(ctx, "/nodes/localhost/disks/list", nil, &disks)
		l := services.List{Key: "wear", Title: k("wear"), Max: 100}
		for _, d := range disks {
			if d.Status == "failed" {
				st = services.Status{Tone: "warn", Text: k("disk_failed")}
			}
			if d.Left != nil {
				l.Items = append(l.Items, services.ListItem{Label: d.Name, Value: min(100, max(0, 100-*d.Left))})
			}
		}
		slices.SortStableFunc(l.Items, func(a, b services.ListItem) int { return cmp.Compare(b.Value, a.Value) })
		if len(l.Items) > 0 {
			r.view.Lists = []services.List{l}
		}
	}
	if r.shows("status") {
		var updates []struct{}
		if r.get(ctx, "/nodes/localhost/apt/update", nil, &updates) == nil && len(updates) > 0 {
			st.Facts = []services.Fact{{Label: k("updates"), Value: float64(len(updates))}}
		}
	}
	r.say(st)
	return nil
}

// part is how much of something is in use.
type part struct {
	Used  float64 `json:"used"`
	Total float64 `json:"total"`
}

func (p part) share() *float64 {
	if p.Total <= 0 {
		return nil
	}
	return services.Num(p.Used / p.Total)
}

// lastDay is the processor and the memory of the last 24 hours, a point each
// half hour. Without it the rest is still shown.
func (r *reading) lastDay(ctx context.Context) []services.Chart {
	var points []struct {
		Time  int64    `json:"time"`
		CPU   *float64 `json:"cpu"`
		Used  *float64 `json:"memused"`
		Total *float64 `json:"memtotal"`
	}
	if r.get(ctx, "/nodes/localhost/rrd", url.Values{"timeframe": {"day"}, "cf": {"AVERAGE"}}, &points) != nil {
		return nil
	}
	const count = 48
	cpu, ram := make([][]*float64, count), make([][]*float64, count)
	from := r.now.Unix()/half*half - (count-1)*half
	for _, p := range points {
		i := (p.Time - from) / half
		if p.Time < from || i >= count {
			continue
		}
		cpu[i] = append(cpu[i], p.CPU)
		if p.Used != nil && p.Total != nil && *p.Total > 0 {
			ram[i] = append(ram[i], services.Num(*p.Used / *p.Total))
		}
	}
	c := services.Chart{Key: "server_chart", Kind: "lines", Title: k("hours_24"), Series: []services.Series{
		{Label: labelCPU, Unit: "%", Tone: "cpu", Of: "cpu"}, {Label: labelRAM, Unit: "%", Tone: "ram", Of: "ram"},
	}}
	some := false
	for i := range count {
		c.Times = append(c.Times, (from+int64(i)*half)*1000)
		x, y := average(cpu[i], 100), average(ram[i], 100)
		some = some || x != nil || y != nil
		c.Series[0].Points, c.Series[1].Points = append(c.Series[0].Points, x), append(c.Series[1].Points, y)
	}
	if !some {
		return nil
	}
	return []services.Chart{c}
}
