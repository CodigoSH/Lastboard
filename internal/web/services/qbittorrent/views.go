package qbittorrent

import (
	"cmp"
	"context"
	"encoding/json"
	"maps"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

const (
	// maxRows is the most a list has: what goes first is what matters.
	maxRows = 100
	// few and fewShared are how many the summary has of each.
	few, fewShared = 5, 3
	// forever is what it says of a time it does not know.
	forever = 8640000
	// noCategory stands for the torrents without one: no category begins with it.
	noCategory = "/"
)

type torrent struct {
	Name, State, Category string
	hash                  string
	Progress              float64
	Eta, Priority         float64
	DlSpeed, UpSpeed      float64
	Size, Uploaded, Ratio float64
	Seeds                 float64 `json:"num_seeds"`
	Active                float64 `json:"last_activity"`
}

// everything is what it says of itself in one go.
type everything struct {
	Torrents   map[string]torrent
	Categories map[string]json.RawMessage
	State      *struct {
		Connection string   `json:"connection_status"`
		Down       float64  `json:"dl_info_speed"`
		Up         float64  `json:"up_info_speed"`
		SessionIn  float64  `json:"dl_info_data"`
		SessionOut float64  `json:"up_info_data"`
		Free       *float64 `json:"free_space_on_disk"`
		Ratio      string   `json:"global_ratio"`
		Limited    bool     `json:"use_alt_speed_limits"`
		// Paused is nil in a version that cannot pause everything.
		Paused *bool `json:"session_state"`
	} `json:"server_state"`
}

// everything reads it all, and leaves out the categories the owner did.
func (r *reading) everything(ctx context.Context) (everything, error) {
	var a everything
	if err := r.get(ctx, "/sync/maindata", nil, &a); err != nil {
		return a, err
	}
	if a.State == nil {
		return a, services.ErrUnsupported
	}
	var p services.Picked
	_ = json.Unmarshal([]byte(r.c.Values["categories"]), &p)
	for hash, t := range a.Torrents {
		if slices.Contains(p.Hidden, cmp.Or(t.Category, noCategory)) {
			delete(a.Torrents, hash)
			continue
		}
		t.hash = hash
		a.Torrents[hash] = t
	}
	if a.paused() {
		// What it says is an average, which takes a while to get to nothing.
		a.State.Down, a.State.Up = 0, 0
	}
	return a, nil
}

func (a everything) paused() bool { return a.State.Paused != nil && *a.State.Paused }

func (a everything) choices() []services.Choice {
	count := map[string]int{}
	for _, t := range a.Torrents {
		count[t.Category]++
	}
	out := []services.Choice{}
	for _, name := range slices.SortedFunc(maps.Keys(a.Categories), func(a, b string) int {
		return cmp.Or(cmp.Compare(strings.ToLower(a), strings.ToLower(b)), cmp.Compare(a, b))
	}) {
		out = append(out, services.Choice{Value: name, Label: name, Note: strconv.Itoa(count[name])})
	}
	// With no category at all there is nothing to choose.
	if len(out) > 0 {
		out = append(out, services.Choice{Value: noCategory, Label: k("no_category"), Note: strconv.Itoa(count[""])})
	}
	return out
}

/* ------------------------------------------------------------- one of them */

// kind is where a torrent goes.
type kind int

const (
	other kind = iota // finished, and shared no more
	troubled
	loading
	giving
)

func (t torrent) kind() kind {
	switch t.State {
	case "error", "missingFiles":
		return troubled
	case "uploading", "stalledUP", "forcedUP", "queuedUP", "checkingUP":
		return giving
	case "stoppedUP", "pausedUP":
		return other
	}
	// What is being moved or looked over can be either.
	if t.Progress >= 1 {
		return giving
	}
	return loading
}

func (t torrent) stopped() bool {
	return strings.HasPrefix(t.State, "stopped") || strings.HasPrefix(t.State, "paused")
}

// offers is what its row can do. Starting again one whose files are gone does nothing.
func (t torrent) offers() string {
	switch {
	case t.State == "missingFiles":
		return ""
	case t.State == "error", t.stopped():
		return actStart
	}
	return actStop
}

// does is what a download is doing, in a word; "" while it comes in, which is said
// with what it still needs. going is whether it does come in.
func (t torrent) does() (word string, going bool) {
	switch t.State {
	case "stoppedDL", "pausedDL":
		return labelPaused, false
	case "queuedDL":
		return "widget.service.arr.queued", false
	case "metaDL", "forcedMetaDL":
		return k("metadata"), false
	case "checkingDL", "checkingResumeData":
		return k("checking"), false
	case "moving":
		return k("moving"), false
	}
	if t.State == "stalledDL" || t.DlSpeed == 0 {
		if t.Seeds == 0 {
			return k("no_sources"), false
		}
		return "widget.service.arr.stuck", false
	}
	if t.Eta <= 0 || t.Eta >= forever {
		return "widget.service.arr.coming_in", true
	}
	return "", true
}

// place orders the downloads: what comes in, what waits, what is stopped.
func (t torrent) place() int {
	switch _, going := t.does(); {
	case going:
		return 0
	case t.State == "queuedDL":
		return 2
	case t.stopped():
		return 3
	}
	return 1
}

/* -------------------------------------------------------------- all of them */

// lists are the torrents by where they go, each in its order.
func (a everything) lists() (bad, down, up []torrent) {
	for _, t := range a.Torrents {
		switch t.kind() {
		case troubled:
			bad = append(bad, t)
		case loading:
			down = append(down, t)
		case giving:
			up = append(up, t)
		}
	}
	byName := func(a, b torrent) int {
		return cmp.Or(strings.Compare(a.Name, b.Name), strings.Compare(a.hash, b.hash))
	}
	slices.SortFunc(bad, func(a, b torrent) int { return cmp.Or(strings.Compare(a.State, b.State), byName(a, b)) })
	slices.SortFunc(down, func(a, b torrent) int {
		if at := cmp.Compare(a.place(), b.place()); at != 0 {
			return at
		}
		if a.State == "queuedDL" {
			return cmp.Or(cmp.Compare(a.Priority, b.Priority), byName(a, b))
		}
		return cmp.Or(cmp.Compare(a.Eta, b.Eta), byName(a, b))
	})
	slices.SortFunc(up, func(a, b torrent) int {
		return cmp.Or(cmp.Compare(b.UpSpeed, a.UpSpeed), cmp.Compare(b.Active, a.Active), byName(a, b))
	})
	return
}

func say(title, word string) services.RowValue { return services.RowValue{Title: title, Text: word} }

// rate is a speed, in what makes it a figure one can read.
func rate(v float64) (value *float64, unit string, decimals int) {
	if v > 0 && v < 0.1*(1<<20) {
		return services.Num(v / (1 << 10)), "KB/s", 0
	}
	return services.Num(v / (1 << 20)), "MB/s", 1
}

func speed(v float64) services.RowValue {
	out := services.RowValue{Title: k("speed")}
	out.Value, out.Unit, out.Decimals = rate(v)
	return out
}

func speedKPI(label, arrow string, v float64) services.KPI {
	out := services.KPI{Label: label, Arrow: arrow}
	out.Value, out.Unit, out.Decimals = rate(v)
	return out
}

func bytes(title string, v float64) services.RowValue {
	return services.RowValue{Title: title, Kind: services.KindBytes, Value: services.Num(v)}
}

func badRow(t torrent) services.Row {
	if t.State == "missingFiles" {
		return services.Row{Name: t.Name, Tone: "warn", Values: []services.RowValue{say(labelStatus, k("missing_files"))}}
	}
	says := say(labelStatus, "widget.service.homeassistant.error")
	says.Bad = true
	return services.Row{Name: t.Name, Tone: "bad", Values: []services.RowValue{says}}
}

func (r *reading) loadRow(t torrent) services.Row {
	word, going := t.does()
	if r.all.paused() {
		word, going = labelPaused, false
	}
	row := services.Row{Name: t.Name, Tone: "off", Progress: services.Num(max(0, min(100, 100*t.Progress))), Values: []services.RowValue{say(labelStatus, word)}}
	if going {
		row.Tone = "ok"
	}
	if word == "" {
		row.Values[0] = services.RowValue{Title: "widget.service.arr.left", Kind: services.KindSpan, Value: services.Num(t.Eta)}
	}
	return row
}

func (r *reading) foot(bad int, fine string) {
	st := services.Status{Tone: "ok", Text: fine}
	switch {
	case r.all.paused():
		st = services.Status{Tone: "warn", Text: k("all_paused")}
	case r.all.State.Connection == "disconnected":
		st = services.Status{Tone: "warn", Text: k("offline")}
	case r.private():
		st.Text = "widget.service.arr.connected"
	case r.all.State.Limited:
		st.Text = k("limited")
	case bad > 0:
		st = services.Status{Facts: []services.Fact{{Label: labelAttention, Value: float64(bad)}}}
	}
	if bad > 0 && !r.private() {
		st.Tone = "warn"
	}
	r.view.Status = st
}

func (r *reading) offer() {
	if r.shows("act_all") && r.all.State.Paused != nil {
		r.view.Actions = append(r.view.Actions, map[bool]string{false: actPause, true: actResume}[r.all.paused()])
	}
	if r.shows("act_limits") {
		r.view.Actions = append(r.view.Actions, actLimits)
		r.view.Toggles = map[string]bool{actLimits: r.all.State.Limited}
	}
}

// moving are how many downloads come in and how many torrents somebody is taking.
func (r *reading) moving(down, up []torrent) (in, out float64) {
	if r.all.paused() {
		return 0, 0
	}
	for _, t := range down {
		if _, going := t.does(); going {
			in++
		}
	}
	for _, t := range up {
		if t.UpSpeed > 0 {
			out++
		}
	}
	return
}

func (r *reading) summary() {
	bad, down, up := r.all.lists()
	in, out := r.moving(down, up)
	st := r.all.State
	r.kpi("down", speedKPI("widget.service.myspeed.down", "down", st.Down))
	r.kpi("up", speedKPI("widget.service.myspeed.up", "up", st.Up))
	r.kpi("downloading", services.KPI{Label: labelDownloading, Value: services.Num(in), Of: services.Num(float64(len(down)))})
	r.kpi("sharing", services.KPI{Label: k("sharing"), Value: services.Num(out), Of: services.Num(float64(len(up))), Full: true})
	r.kpi("free", services.KPI{Label: "widget.service.pbs.space_free", Kind: services.KindBytes, Value: st.Free, Full: true})
	ratio := services.KPI{Label: k("ratio"), Decimals: 2, Full: true}
	if v, err := strconv.ParseFloat(st.Ratio, 64); err == nil {
		ratio.Value = &v
	}
	r.kpi("ratio", ratio)
	r.kpi("session", services.KPI{Label: k("session_in"), Kind: services.KindBytes, Value: services.Num(st.SessionIn), Full: true})
	r.kpi("session", services.KPI{Label: k("session_out"), Kind: services.KindBytes, Value: services.Num(st.SessionOut), Full: true})
	r.foot(len(bad), "attention.all_good")
	r.offer()
	if r.private() {
		return
	}
	add := func(key, group string, rows []services.Row) {
		if r.shows(key) {
			for i := range rows {
				rows[i].Group = group
			}
			r.view.Rows = append(r.view.Rows, rows...)
		}
	}
	var rows [3][]services.Row
	for _, t := range bad[:min(few, len(bad))] {
		rows[0] = append(rows[0], badRow(t))
	}
	for _, t := range down[:min(few, len(down))] {
		rows[1] = append(rows[1], r.loadRow(t))
	}
	for _, t := range up[:min(fewShared, int(out))] {
		rows[2] = append(rows[2], services.Row{Name: t.Name, Tone: "ok", Values: []services.RowValue{speed(t.UpSpeed)}})
	}
	if !r.shows("attention") {
		// What went wrong is a download all the same.
		rows[1] = append(rows[0], rows[1]...)
	}
	add("attention", labelAttention, rows[0])
	add("queue", labelDownloading, rows[1])
	add("shared", k("sharing"), rows[2])
}

func (r *reading) downloads(ctx context.Context) {
	if r.private() {
		r.notice("ok", "widget.service.arr.private", "widget.service.arr.private_queue")
		return
	}
	bad, down, up := r.all.lists()
	in, _ := r.moving(down, up)
	if len(bad)+len(down) == 0 && !r.all.paused() {
		r.notice("ok", "widget.service.arr.no_downloads", k("no_downloads_text"))
		return
	}
	act := func(row *services.Row, t torrent) {
		if id := t.offers(); id != "" && r.shows("act_one") && !r.all.paused() {
			row.Act = &services.RowAct{ID: id, On: t.hash}
		}
	}
	r.view.Rows = []services.Row{}
	why := r.reasons(ctx, bad)
	for _, t := range bad[:min(maxRows, len(bad))] {
		row := badRow(t)
		row.After = why[t.Name]
		act(&row, t)
		r.view.Rows = append(r.view.Rows, row)
	}
	for _, t := range down[:min(maxRows-len(r.view.Rows), len(down))] {
		row := r.loadRow(t)
		if _, going := t.does(); going && r.shows("speed") && !r.all.paused() {
			row.Values = append(row.Values, speed(t.DlSpeed))
		}
		if r.shows("weight") {
			row.Values = append(row.Values, bytes(labelSize, t.Size))
		}
		act(&row, t)
		r.view.Rows = append(r.view.Rows, row)
	}
	fast := speedKPI("widget.service.myspeed.down", "down", r.all.State.Down)
	fast.Key, fast.Mini = "fast", true
	r.view.KPIs = []services.KPI{fast, {Key: "count", Label: labelDownloading, Value: services.Num(in), Mini: true}}
	r.foot(len(bad), "attention.all_good")
	r.offer()
}

func (r *reading) sharing() {
	if r.private() {
		r.notice("ok", "widget.service.arr.private", k("private_sharing"))
		return
	}
	_, down, up := r.all.lists()
	if len(up) == 0 && !r.all.paused() {
		r.notice("ok", k("nothing_shared"), k("nothing_shared_text"))
		return
	}
	_, out := r.moving(down, up)
	r.view.Rows = []services.Row{}
	shown := up
	if !r.shows("still") {
		shown = up[:int(out)]
	}
	for _, t := range shown[:min(maxRows, len(shown))] {
		row := services.Row{Name: t.Name, Tone: "off", Values: []services.RowValue{{Title: k("ratio"), Value: services.Num(t.Ratio), Decimals: 2}}}
		if t.UpSpeed > 0 && !r.all.paused() {
			row.Tone = "ok"
		}
		if r.shows("speed") {
			row.Values = append(row.Values, speed(t.UpSpeed))
		}
		if r.shows("sent") {
			row.Values = append(row.Values, bytes(k("sent"), t.Uploaded))
		}
		r.view.Rows = append(r.view.Rows, row)
	}
	fast := speedKPI("widget.service.myspeed.up", "up", r.all.State.Up)
	fast.Key, fast.Mini = "fast", true
	r.view.KPIs = []services.KPI{fast}
	r.foot(0, "")
	if st := &r.view.Status; st.Text == "" {
		st.Facts = []services.Fact{{Label: k("sharing"), Value: float64(len(up))}}
	}
}

// reasons are why each failed, by its name, as it writes them: it says them only in
// its log. Not knowing is not a failure.
func (r *reading) reasons(ctx context.Context, bad []torrent) map[string]string {
	if !slices.ContainsFunc(bad, func(t torrent) bool { return t.State == "error" }) {
		return nil
	}
	var log []struct{ Message string }
	if r.get(ctx, "/log/main", url.Values{"normal": {"false"}, "info": {"false"}, "warning": {"true"}, "critical": {"true"}}, &log) != nil {
		return nil
	}
	out := map[string]string{}
	for _, t := range bad {
		if t.State != "error" {
			continue
		}
		for _, l := range slices.Backward(log) {
			if strings.Contains(l.Message, `"`+t.Name+`"`) {
				if s := reason(l.Message); s != "" {
					out[t.Name] = s
					break
				}
			}
		}
	}
	return out
}

// reason is the end of a line such as
//
//	File error alert. Torrent: "x". File: "/x". Reason: "e07f7e file_open (/x) error: Permission denied"
//
// without the path, which is nobody's business.
func reason(line string) string {
	_, why, ok := cutLast(strings.TrimRight(line, `". `), " error: ")
	if !ok || strings.ContainsAny(why, `"/\`) {
		return ""
	}
	if r := []rune(why); len(r) > 80 {
		why = string(r[:79]) + "…"
	}
	return strings.TrimSpace(why)
}

func cutLast(s, sep string) (before, after string, found bool) {
	if i := strings.LastIndex(s, sep); i >= 0 {
		return s[:i], s[i+len(sep):], true
	}
	return s, "", false
}
