package api

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"log/slog"
	"math"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
)

// The chart of an API widget: what its first figure was, once an hour, over the
// last thirty days. Nothing is kept for a widget that does not ask for it.
//
// The widget's own readings write the point of each hour when a board is open;
// KeepHistory reads the rest, so the line has no holes for the nights.

const (
	historyStep = int64(3600)
	historyDays = 30
)

// historyPath is the figure the chart follows: the first one the widget shows.
// Empty when the widget keeps no history or has no figures.
func (c apiWidget) historyPath() string {
	if !c.Show.History {
		return ""
	}
	fields := c.Mappings
	// The fields of a list are each row's.
	if c.isList() {
		fields = c.Figures
	}
	for _, f := range fields {
		if p := strings.TrimSpace(f.Path); p != "" {
			return p
		}
	}
	return ""
}

// isList says whether the widget draws a list, as it decides it: the view it was
// given or, saved before there was one, a list when it has an array.
func (c apiWidget) isList() bool {
	return c.ViewMode == "list" || c.ViewMode != "metrics" && c.ArrayPath != ""
}

// historySource names what a point was read from. Another address or another
// figure is another line: its values do not follow from these.
func (c apiWidget) historySource() string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(c.URL) + "\n" + c.historyPath()))
	return hex.EncodeToString(sum[:8])
}

// historyNumber is a value as a point: a number, or text that is one.
func historyNumber(v any) (float64, bool) {
	var n float64
	switch t := v.(type) {
	case float64:
		n = t
	case string:
		var err error
		if n, err = strconv.ParseFloat(strings.TrimSpace(t), 64); err != nil {
			return 0, false
		}
	default:
		return 0, false
	}
	return n, !math.IsNaN(n) && !math.IsInf(n, 0)
}

// keepPoint stores this hour's point from a reply, unless it has one already.
func (h *WidgetAPIHandler) keepPoint(ctx context.Context, id int, c apiWidget, reply map[string]any, now time.Time) {
	if ok, _ := reply["ok"].(bool); !ok {
		return
	}
	values, _ := reply["values"].(map[string]any)
	n, ok := historyNumber(values[c.historyPath()])
	if !ok {
		return
	}
	at := now.Unix() - now.Unix()%historyStep
	if _, err := h.DB.ExecContext(ctx, `INSERT OR IGNORE INTO widget_history (item_id, source, at, value) VALUES (?, ?, ?, ?)`,
		id, c.historySource(), at, n); err != nil && ctx.Err() == nil {
		slog.Error("Failed to keep a widget's history", "item", id, "error", err)
	}
}

// history is the widget's points of the last thirty days, oldest first: pairs of
// when (Unix seconds) and how much.
func (h *WidgetAPIHandler) history(ctx context.Context, id int, c apiWidget, now time.Time) ([][2]float64, error) {
	rows, err := h.DB.QueryContext(ctx, `SELECT at, value FROM widget_history WHERE item_id = ? AND source = ? AND at >= ? ORDER BY at`,
		id, c.historySource(), historySince(now))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	points := [][2]float64{}
	for rows.Next() {
		var p [2]float64
		if err := rows.Scan(&p[0], &p[1]); err != nil {
			return nil, err
		}
		points = append(points, p)
	}
	return points, rows.Err()
}

func historySince(now time.Time) int64 { return now.AddDate(0, 0, -historyDays).Unix() }

// KeepHistory reads, a minute into every hour, the widgets that keep a history,
// and drops the points older than the chart.
func (h *WidgetAPIHandler) KeepHistory(ctx context.Context) {
	for {
		now := time.Now()
		next := now.Truncate(time.Hour).Add(time.Hour + time.Minute)
		if !sleep(ctx, next.Sub(now)) {
			return
		}
		h.keepHistoryOnce(ctx, time.Now())
	}
}

// historyWidget is a widget that keeps a history, and whose it is.
type historyWidget struct {
	id, owner int
	content   apiWidget
}

func (h *WidgetAPIHandler) historyWidgets(ctx context.Context) ([]historyWidget, error) {
	rows, err := h.DB.QueryContext(ctx, `SELECT id, user_id, content FROM items WHERE type = 'widget' AND content LIKE '%"history"%' ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var found []historyWidget
	for rows.Next() {
		var w historyWidget
		var content sql.NullString
		if err := rows.Scan(&w.id, &w.owner, &content); err != nil {
			return nil, err
		}
		var ok bool
		if w.content, ok = readAPIWidget(content.String); ok && w.content.historyPath() != "" {
			found = append(found, w)
		}
	}
	return found, rows.Err()
}

func (h *WidgetAPIHandler) keepHistoryOnce(ctx context.Context, now time.Time) {
	if _, err := h.DB.ExecContext(ctx, `DELETE FROM widget_history WHERE at < ?`, historySince(now)); err != nil && ctx.Err() == nil {
		slog.Error("Failed to prune the widgets' history", "error", err)
	}
	widgets, err := h.historyWidgets(ctx)
	if err != nil && ctx.Err() == nil {
		slog.Error("Failed to list the widgets that keep a history", "error", err)
	}
	for _, w := range widgets {
		if ctx.Err() != nil {
			return
		}
		// On its owner's behalf, so with what its owner may do today.
		account, err := LoadAccount(ctx, h.DB, w.owner)
		if err != nil || !account.Allows(access.WidgetAPI) {
			continue
		}
		input, err := h.request(w.id, w.content)
		if err != nil {
			continue
		}
		input.Paths = []string{w.content.historyPath()}
		// A service that does not answer leaves a gap in its line.
		if reply, refused := runAPIFetch(account.Context(ctx), input); refused == "" {
			h.keepPoint(ctx, w.id, w.content, reply, now)
		}
	}
}
