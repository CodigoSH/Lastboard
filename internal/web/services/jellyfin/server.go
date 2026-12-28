package jellyfin

import (
	"cmp"
	"context"
	"net/url"
	"slices"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// task is one of the server's own chores, named in its own language.
type task struct {
	Key, Name, State string
	Progress         *float64 `json:"CurrentProgressPercentage"`
	Last             *struct {
		Start  time.Time `json:"StartTimeUtc"`
		End    time.Time `json:"EndTimeUtc"`
		Status string
	} `json:"LastExecutionResult"`
}

func (t task) running() bool { return t.State != "" && t.State != "Idle" }
func (t task) ended() bool   { return t.Last != nil && !t.Last.End.IsZero() }
func (t task) failed() bool  { return t.ended() && !t.running() && t.Last.Status == "Failed" }

func (r *reading) tasks(ctx context.Context) (out []task, err error) {
	err = r.get(ctx, "/ScheduledTasks", url.Values{"isHidden": {"false"}}, &out)
	return
}

func (r *reading) serverView(ctx context.Context) error {
	var (
		tasks  []task
		disks  room
		people map[string]person
	)
	err := services.Together(
		func() (err error) { tasks, err = r.tasks(ctx); return },
		func() (err error) {
			if r.shows("disk") {
				disks, _, err = r.room(ctx)
			}
			return
		},
		func() (err error) {
			if r.shows("today") {
				people, err = r.people(ctx)
			}
			return
		},
	)
	if err != nil {
		return err
	}
	// The ones that never ran have nothing to say. What failed comes first, then
	// what is running, then the latest.
	tasks = slices.DeleteFunc(tasks, func(t task) bool { return !t.running() && !t.ended() })
	rank := func(t task) int {
		switch {
		case t.failed():
			return 0
		case t.running():
			return 1
		}
		return 2
	}
	slices.SortStableFunc(tasks, func(a, b task) int {
		if a.ended() && b.ended() {
			return cmp.Or(rank(a)-rank(b), b.Last.End.Compare(a.Last.End))
		}
		return rank(a) - rank(b)
	})

	failed := 0.0
	r.view.Rows = []services.Row{}
	for _, t := range tasks[:min(len(tasks), maxRows)] {
		row := services.Row{Name: t.Name, Tone: "ok"}
		switch {
		case t.failed():
			failed++
			row.Tone, row.Note = "bad", &services.RowValue{Title: labelWhen, Text: labelFailed, Value: ms(t.Last.End), Kind: services.KindSince}
		case t.running():
			row.Values, row.Progress = []services.RowValue{{Title: labelWhen, Text: labelRunning}}, t.Progress
		default:
			// Stopped halfway, by a person or because the server was turned off.
			if t.Last.Status != "Completed" {
				row.Tone = "off"
			}
			row.Values = []services.RowValue{
				{Title: labelDuration, Value: services.Num(max(0, t.Last.End.Sub(t.Last.Start).Seconds())), Kind: services.KindSpan},
				{Title: labelWhen, Value: ms(t.Last.End), Kind: services.KindSince},
			}
		}
		r.view.Rows = append(r.view.Rows, row)
	}

	tone := ""
	if failed > 0 {
		tone = "accent"
	}
	r.kpi("tasks_failed", services.KPI{Label: k("tasks_failed"), Value: services.Num(failed), Tone: tone})
	// The fullest: where the films are, or where the server keeps its own.
	full, known := share([]place{disks.ProgramDataFolder})
	for _, l := range r.libs {
		if v, has := share(disks.of(l.ID)); has {
			full, known = max(full, v), true
		}
	}
	if known {
		r.kpi("disk", services.KPI{Label: labelDisk, Value: services.Num(full), Unit: "%", Share: services.Num(full / 100)})
	}
	today := 0.0
	for _, p := range people {
		if !p.Last.Before(day(r.now)) {
			today++
		}
	}
	r.kpi("today", services.KPI{Label: k("users_today"), Value: services.Num(today)})

	st := services.Status{Tone: "ok", Text: k("tasks_fine")}
	if failed > 0 {
		st = services.Status{Tone: "warn", Facts: []services.Fact{{Label: k("tasks_failed"), Value: failed}}}
	}
	if r.info.HasPendingRestart {
		st.Tone, st.Text = "warn", k("restart")
	}
	r.say(st)
	return nil
}
