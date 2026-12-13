package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"log/slog"
	"net/http"
	"runtime"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
)

// The last hour of Server Health, for its chart: a point a minute, in memory.
//
// This machine is always read: it costs three small files. Another server is
// read only for a widget that draws its chart, on behalf of the widget's owner.

const (
	healthStep = time.Minute
	healthKept = time.Hour
	// healthAtOnce is how many servers are asked at the same time.
	healthAtOnce = 8
)

type healthPoint struct {
	at             int64
	cpu, ram, temp *float64
	// Bytes a second, in and out.
	rx, tx *float64
}

// MarshalJSON writes a point as a list: when (Unix seconds), processor, memory,
// temperature, and what came in and went out. What was not read is null. The
// network goes last, so a page of before reads the first four as it did.
func (p healthPoint) MarshalJSON() ([]byte, error) {
	return json.Marshal([]any{p.at, p.cpu, p.ram, p.temp, p.rx, p.tx})
}

// thisHost is the line of the machine Lastboard runs on.
var thisHost = remoteAsk{}

type HealthHistory struct {
	db     *sql.DB
	remote *RemoteStatsHandler

	mu    sync.Mutex
	lines map[remoteAsk][]healthPoint

	// What the processor had done at the last point, to say what it did since,
	// and what had gone through the network.
	idle, total uint64
	net         netMeter
}

func NewHealthHistory(db *sql.DB) *HealthHistory {
	// A minute and a little: a point taken late is still one stretch.
	return &HealthHistory{db: db, remote: NewRemoteStatsHandler(db), lines: map[remoteAsk][]healthPoint{}, net: netMeter{span: 2 * healthStep}}
}

// Run takes a point soon after the start and one every minute from there.
func (h *HealthHistory) Run(ctx context.Context) {
	h.idle, h.total, _ = cpuTimes()
	h.net.rate(time.Now())
	wait := 5 * time.Second
	for sleep(ctx, wait) {
		started := time.Now()
		h.take(ctx, started)
		wait = max(time.Second, healthStep-time.Since(started))
	}
}

func (h *HealthHistory) take(ctx context.Context, now time.Time) {
	if p, ok := h.readHost(now); ok {
		h.add(thisHost, p)
	}
	asks, err := h.charted(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Error("Failed to list the servers with a chart", "error", err)
		}
		return
	}
	slots := make(chan struct{}, healthAtOnce)
	var wg sync.WaitGroup
	for key, as := range asks {
		slots <- struct{}{}
		wg.Go(func() {
			defer func() { <-slots }()
			// One that does not answer gets a point with nothing in it: the gap in its
			// line, at its end too while it is down.
			p := healthPoint{at: now.Unix()}
			if s, err := readRemote(as, key.config, key.secret, remoteWant{net: true}); err == nil {
				p.cpu, p.ram, p.temp, p.rx, p.tx = s.CPU, s.RAM, s.Temp, s.NetRx, s.NetTx
			}
			h.add(key, p)
		})
	}
	wg.Wait()
	h.keepOnly(asks, now)
}

func (h *HealthHistory) readHost(now time.Time) (healthPoint, bool) {
	if runtime.GOOS != "linux" {
		return healthPoint{}, false
	}
	p := healthPoint{at: now.Unix()}
	if idle, total, err := cpuTimes(); err == nil {
		// The whole minute, not the instant it is read in.
		if total > h.total && idle >= h.idle {
			p.cpu = pct(100 * (1 - float64(idle-h.idle)/float64(total-h.total)))
		}
		h.idle, h.total = idle, total
	}
	if m, err := readMemInfo(); err == nil && m.Total > 0 {
		p.ram = pct(float64(m.Used) / float64(m.Total) * 100)
	}
	if t, err := readTemp(); err == nil {
		p.temp = round1(t)
	}
	p.rx, p.tx = h.net.rate(now)
	return p, true
}

// charted is what to ask for the widgets that draw another server's chart, each
// with the reach of the account it belongs to.
func (h *HealthHistory) charted(ctx context.Context) (map[remoteAsk]context.Context, error) {
	// One row of cells has no room for a chart.
	rows, err := h.db.QueryContext(ctx, `SELECT id, user_id, content FROM items WHERE type = 'widget' AND h > 1 AND content LIKE '%"telemetry"%'`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	type widget struct {
		id, owner int
		config    remoteConfig
	}
	var widgets []widget
	for rows.Next() {
		var w widget
		var content sql.NullString
		if err := rows.Scan(&w.id, &w.owner, &content); err != nil {
			return nil, err
		}
		var view struct {
			WidgetID string `json:"widgetId"`
			Show     struct {
				History *bool `json:"history"`
			} `json:"show"`
		}
		if json.Unmarshal([]byte(content.String), &view) != nil || json.Unmarshal([]byte(content.String), &w.config) != nil {
			continue
		}
		if view.WidgetID == "telemetry" && w.config.remote() && (view.Show.History == nil || *view.Show.History) {
			widgets = append(widgets, w)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	asks := map[remoteAsk]context.Context{}
	for _, w := range widgets {
		account, err := LoadAccount(ctx, h.db, w.owner)
		if err != nil || !account.Allows(access.WidgetRemoteStats) {
			continue
		}
		secret, ok, err := h.remote.storedFor(w.id, w.config)
		if err != nil || !ok {
			continue
		}
		as := account.Context(ctx)
		asks[askOf(as, w.config, secret, remoteWant{})] = as
	}
	return asks, nil
}

func (h *HealthHistory) add(key remoteAsk, p healthPoint) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.lines[key] = append(h.lines[key], p)
}

// keepOnly drops what is older than the chart, and the lines nobody draws now.
func (h *HealthHistory) keepOnly(asks map[remoteAsk]context.Context, now time.Time) {
	h.mu.Lock()
	defer h.mu.Unlock()
	since := now.Add(-healthKept).Unix()
	for key, line := range h.lines {
		if _, wanted := asks[key]; !wanted && key != thisHost {
			delete(h.lines, key)
			continue
		}
		for len(line) > 0 && line[0].at < since {
			line = line[1:]
		}
		h.lines[key] = line
	}
}

// line is the last hour of one server, oldest first.
func (h *HealthHistory) line(key remoteAsk) []healthPoint {
	h.mu.Lock()
	defer h.mu.Unlock()
	return append([]healthPoint{}, h.lines[key]...)
}

// GET /api/server/history
func (h *HealthHistory) Get(w http.ResponseWriter, r *http.Request) {
	writeFresh(w, map[string]any{"history": h.line(thisHost)})
}
