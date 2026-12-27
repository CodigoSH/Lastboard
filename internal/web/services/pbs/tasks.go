package pbs

import (
	"cmp"
	"context"
	"errors"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// maxTasks is the most tasks one reading asks for: some 350 bytes each, it stays
// under what a reply may weigh.
const maxTasks = 5000

// task is one thing the server did or is doing.
type task struct {
	Type   string   `json:"worker_type"`
	ID     string   `json:"worker_id"`
	Start  float64  `json:"starttime"`
	End    *float64 `json:"endtime"`
	Status string   `json:"status"`
}

func (t task) running() bool { return t.End == nil }

// failed: one that ended with warnings did what it had to.
func (t task) failed() bool {
	return !t.running() && t.Status != "OK" && !strings.HasPrefix(t.Status, "WARNINGS")
}

// kind is which of the options of the tasks it goes with; "" for what is not
// about the backups (a certificate, the log's rotation).
func (t task) kind() string {
	switch {
	case t.Type == "backup":
		return "backup"
	case strings.HasPrefix(t.Type, "verif"):
		return "verify"
	case strings.HasPrefix(t.Type, "sync"):
		return "sync"
	case strings.HasPrefix(t.Type, "prune"):
		return "prune"
	case t.Type == "garbage_collection":
		return "gc"
	}
	return ""
}

// store is the datastore it was about. A sync names first where it comes from.
func (t task) store() string {
	parts := strings.Split(t.ID, ":")
	if t.kind() == "sync" && len(parts) >= 3 {
		return parts[2]
	}
	return parts[0]
}

// about is what a row says it was about: a machine, or a datastore.
func (t task) about() string {
	if _, machine, ok := strings.Cut(t.ID, ":"); ok && t.Type == "backup" {
		return strings.Replace(machine, "/", " ", 1)
	}
	return t.store()
}

// names of the kinds, as a row says them.
var kindNames = map[string]string{"backup": "task_backup", "verify": "verification", "sync": "task_sync", "prune": "task_prune", "gc": "task_gc"}

// tasks is what ran since a moment, the newest first.
type tasks struct {
	list []task
	// seen: the token may see them. Without it the list is empty, which says
	// nothing.
	seen bool
	// whole: from when the list has every task, in seconds.
	whole float64
}

// tasks reads what ran for the widget's datastores since a moment; kind, when it
// is given, is the only type asked for.
func (r *reading) tasks(ctx context.Context, since time.Time, kind string) (tasks, error) {
	if !r.may.tasks() {
		return tasks{}, nil
	}
	q := url.Values{"since": {strconv.FormatInt(since.Unix(), 10)}, "limit": {strconv.Itoa(maxTasks)}}
	if kind != "" {
		q.Set("typefilter", kind)
	}
	var all []task
	if err := r.get(ctx, "/nodes/localhost/tasks", q, &all); err != nil {
		if errors.Is(err, services.ErrReadOnly) {
			return tasks{}, nil
		}
		return tasks{}, err
	}
	out := tasks{seen: true, whole: float64(since.Unix())}
	if len(all) >= maxTasks {
		out.whole = slices.MinFunc(all, func(a, b task) int { return cmp.Compare(a.Start, b.Start) }).Start + 1
	}
	mine := map[string]bool{}
	for _, s := range r.stores {
		mine[s.Name] = true
	}
	for _, t := range all {
		if t.kind() != "" && mine[t.store()] {
			out.list = append(out.list, t)
		}
	}
	slices.SortStableFunc(out.list, func(a, b task) int { return cmp.Compare(b.Start, a.Start) })
	return out, nil
}

// next is when the next job is due, in ms; nil when none is.
func (r *reading) next(ctx context.Context) *float64 {
	paths := []string{"/admin/verify", "/admin/sync", "/admin/prune", "/admin/gc"}
	found := make([]float64, len(paths))
	each(len(paths), func(i int) {
		var q url.Values
		if paths[i] == "/admin/sync" {
			q = url.Values{"sync-direction": {"all"}}
		}
		var jobs []struct {
			Store string  `json:"store"`
			Next  float64 `json:"next-run"`
		}
		err := r.get(ctx, paths[i], q, &jobs)
		if errors.Is(err, services.ErrUnsupported) && q != nil {
			// Before 3.4 a sync only came in, and there was nothing to ask.
			err = r.get(ctx, paths[i], nil, &jobs)
		}
		if err != nil {
			return
		}
		for _, j := range jobs {
			mine := slices.ContainsFunc(r.stores, func(s store) bool { return s.Name == j.Store })
			if mine && j.Next > 0 && (found[i] == 0 || j.Next < found[i]) {
				found[i] = j.Next
			}
		}
	})
	found = slices.DeleteFunc(found, func(v float64) bool { return v == 0 })
	if len(found) == 0 {
		return nil
	}
	return services.Num(slices.Min(found) * 1000)
}

func (r *reading) tasksView(ctx context.Context) error {
	ran, err := r.tasks(ctx, r.now.AddDate(0, 0, -7), "")
	if err != nil {
		return err
	}
	r.view.Rows = []services.Row{}
	next := r.next(ctx)
	if !ran.seen {
		r.view.KPIs = taskFigures(nil, nil, nil, next)
		r.view.Status = services.Status{Tone: "warn", Text: k("no_tasks")}
		return nil
	}
	// The figures are of everything; what is chosen is which of it is listed.
	list := ran.list
	yesterday := float64(r.now.Add(-24 * time.Hour).Unix())
	var total, failed, running float64
	for _, t := range list {
		if t.running() {
			running++
		}
		if t.Start >= yesterday {
			total++
			if t.failed() {
				failed++
			}
		}
	}
	list = slices.DeleteFunc(list, func(t task) bool {
		return !r.shows("task_"+t.kind()) || (r.shows("task_failed") && !t.failed())
	})
	// What failed today first, then what is under way, then the rest as it was.
	rank := func(t task) int {
		switch {
		case t.failed() && t.Start >= yesterday:
			return 0
		case t.running():
			return 1
		}
		return 2
	}
	slices.SortStableFunc(list, func(a, b task) int { return cmp.Compare(rank(a), rank(b)) })
	for _, t := range list[:min(len(list), maxRows)] {
		r.view.Rows = append(r.view.Rows, r.taskRow(t))
	}
	r.view.KPIs = taskFigures(&total, &failed, &running, next)
	st := services.Status{Tone: "ok", Text: k("tasks_fine")}
	if failed > 0 {
		st = services.Status{Tone: "warn", Facts: []services.Fact{{Label: k("failed"), Value: failed}}}
	}
	r.say(st)
	return nil
}

func taskFigures(total, failed, running, next *float64) []services.KPI {
	tone := ""
	if failed != nil && *failed > 0 {
		tone = "accent"
	}
	return []services.KPI{
		{Key: "day", Label: k("hours_24"), Value: total},
		{Key: "failed", Label: k("failed"), Value: failed, Tone: tone},
		{Key: "running", Label: k("running"), Value: running},
		{Key: "next", Label: k("next"), Value: next, Kind: services.KindUntil},
	}
}

func (r *reading) taskRow(t task) services.Row {
	row := services.Row{Label: k(kindNames[t.kind()]), After: t.about(), Tone: "ok"}
	start := services.Num(t.Start * 1000)
	switch {
	case t.failed():
		row.Tone, row.Note = "bad", &services.RowValue{Title: k("when"), Text: k("failed_when"), Value: start, Kind: services.KindSince}
		return row
	case t.running():
		row.Values = []services.RowValue{
			{Title: k("when"), Text: labelRunning},
			{Title: k("duration"), Value: services.Num(max(0, float64(r.now.Unix())-t.Start)), Kind: services.KindSpan},
		}
		return row
	case t.Status != "OK":
		row.Tone = "warn"
	}
	row.Values = []services.RowValue{
		{Title: k("when"), Value: start, Kind: services.KindSince},
		{Title: k("duration"), Value: services.Num(max(0, *t.End-t.Start)), Kind: services.KindSpan},
	}
	return row
}
