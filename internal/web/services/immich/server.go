package immich

import (
	"cmp"
	"context"
	"slices"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// queue is one kind of work of the server, by the name it has there.
type queue struct {
	Name       string
	IsPaused   bool
	Statistics struct{ Active, Failed, Delayed, Waiting, Paused float64 }
}

func (q queue) active() float64 { return q.Statistics.Active }
func (q queue) failed() float64 { return q.Statistics.Failed }

// waiting is what it has not begun: what came while it was paused is counted apart.
func (q queue) waiting() float64 {
	return q.Statistics.Waiting + q.Statistics.Delayed + q.Statistics.Paused
}

// photoWork is the work on the photos themselves, in the order it is listed. It
// is what is paused: the copies of the database, the scans of the libraries and
// the rest of the server's chores go on.
var photoWork = []struct{ name, label string }{
	{"thumbnailGeneration", "q_thumbnails"}, {"metadataExtraction", "q_metadata"}, {"videoConversion", "videos"}, {"smartSearch", "q_search"},
	{"faceDetection", "q_faces"}, {"facialRecognition", "q_people"}, {"ocr", "q_text"}, {"duplicateDetection", "q_duplicates"},
}

func (q queue) label() string {
	for _, w := range photoWork {
		if w.name == q.Name {
			return k(w.label)
		}
	}
	if q.Name == "backupDatabase" {
		return k("q_backup")
	}
	return k("q_other")
}

func (q queue) onPhotos() bool {
	for _, w := range photoWork {
		if w.name == q.Name {
			return true
		}
	}
	return false
}

func (r *reading) queues(ctx context.Context) (list []queue, err error) {
	return list, r.get(ctx, "/queues", nil, &list)
}

type library struct {
	ID          string
	Name        string
	RefreshedAt *time.Time
}

func (r *reading) libraries(ctx context.Context) (list []library, err error) {
	return list, r.get(ctx, "/libraries", nil, &list)
}

func sum(work []queue, of func(queue) float64) (n float64) {
	for _, q := range work {
		n += of(q)
	}
	return n
}

func paused(work []queue) bool {
	return slices.ContainsFunc(work, func(q queue) bool { return q.onPhotos() && q.IsPaused })
}

// foot says how the work goes, in few words: beside two buttons there is room
// for one figure. What failed does not turn it amber: Immich counts
// a failure until somebody clears it, so one broken photo would keep it so for good.
func (r *reading) foot(work []queue, known bool) {
	switch {
	case known && paused(work):
		r.say(services.Status{Tone: "warn", Text: k("paused")})
	case len(r.lacks) > 0:
		r.say(services.Status{Tone: "warn", Text: k("lacks"), Name: strings.Join(r.lacks, ", ")})
	case known && sum(work, queue.waiting) > 0:
		r.say(services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("waiting"), Value: sum(work, queue.waiting)}}})
	case known && sum(work, queue.active) > 0:
		r.say(services.Status{Tone: "ok", Facts: []services.Fact{{Label: labelRunning, Value: sum(work, queue.active)}}})
	case known && sum(work, queue.failed) > 0:
		r.say(services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("failed"), Value: sum(work, queue.failed)}}})
	case known:
		r.say(services.Status{Tone: "ok", Text: labelFineRow})
	default:
		r.say(services.Status{Tone: "ok", Text: labelFine})
	}
}

// buttons are the actions this key can do, and that would do something.
func (r *reading) buttons(work []queue, libs []library) {
	if r.shows("act_jobs") && len(work) > 0 && r.can("queue.update") {
		if paused(work) {
			r.view.Actions = append(r.view.Actions, "resume")
		} else {
			r.view.Actions = append(r.view.Actions, "pause")
		}
	}
	if r.shows("act_scan") && len(libs) > 0 && r.can("library.update") {
		r.view.Actions = append(r.view.Actions, "scan")
	}
}

func (r *reading) serverView(ctx context.Context) error {
	if err := r.whoAmI(ctx); err != nil {
		return err
	}
	if r.can("user.read") && !r.admin {
		r.notice("not_admin", "not_admin_text", "")
		return nil
	}
	r.wants("queue.read")
	if len(r.lacks) > 0 {
		r.blocked()
		return nil
	}
	var (
		work     []queue
		libs     []library
		disk     storage
		listed   = r.shows("libraries") && r.wants("library.read")
		wantLibs = listed || (r.shows("act_scan") && r.can("library.read"))
		wantDisk = (r.shows("disk") || r.shows("free")) && r.wants("server.storage")
	)
	err := services.Together(
		func() (err error) { work, err = r.queues(ctx); return },
		func() (err error) {
			libs, err = when(wantLibs, func() ([]library, error) { return r.libraries(ctx) })
			return
		},
		func() (err error) {
			disk, err = when(wantDisk, func() (storage, error) { return r.storage(ctx) })
			return
		},
	)
	if err != nil {
		return err
	}
	r.kpi("waiting", services.KPI{Label: k("waiting"), Value: services.Num(sum(work, queue.waiting))})
	failed := services.KPI{Label: k("failed"), Value: services.Num(sum(work, queue.failed))}
	if *failed.Value > 0 {
		failed.Tone = "accent"
	}
	r.kpi("failed", failed)
	r.diskFigures(disk, false)
	r.freeFigure(disk)
	r.view.Rows = r.workRows(work)
	if listed {
		r.view.Rows = append(r.view.Rows, r.libraryRows(libs)...)
	}
	r.foot(work, true)
	r.buttons(work, libs)
	return nil
}

// workRows is a row for each kind of work: what failed first, then what has
// something to do, then the rest. The chores nobody follows are one row, and
// only when there is something to say of them.
func (r *reading) workRows(work []queue) []services.Row {
	byLabel := map[string]*queue{}
	order := []string{}
	for _, w := range photoWork {
		order = append(order, k(w.label))
	}
	order = append(order, k("q_backup"), k("q_other"))
	for _, q := range work {
		label := q.label()
		if at := byLabel[label]; at != nil {
			at.IsPaused = at.IsPaused || q.IsPaused
			at.Statistics.Active += q.active()
			at.Statistics.Failed += q.failed()
			at.Statistics.Waiting += q.waiting()
			continue
		}
		byLabel[label] = &q
	}
	type ranked struct {
		rank int
		row  services.Row
	}
	list := []ranked{}
	for i, label := range order {
		q := byLabel[label]
		if q == nil {
			continue
		}
		says := services.RowValue{Title: labelStatus}
		row, rank := services.Row{Group: k("work"), Label: label}, 0
		switch todo := q.active() + q.waiting(); {
		case q.failed() > 0:
			row.Tone, says.Text, says.Value = "warn", k("n_failed"), services.Num(q.failed())
		case q.IsPaused:
			rank, row.Tone, says.Text = 1, "warn", labelPaused
		case todo > 0:
			rank, row.Tone, says.Text, says.Value = 2, "ok", k("n_waiting"), services.Num(todo)
		default:
			// The two that are not about photos are listed only when there is something to say.
			if !r.shows("idle") || i >= len(photoWork) {
				continue
			}
			rank, row.Tone, says.Text = 3, "off", labelFineRow
		}
		row.Values = []services.RowValue{says}
		list = append(list, ranked{rank, row})
	}
	slices.SortStableFunc(list, func(a, b ranked) int { return cmp.Compare(a.rank, b.rank) })
	rows := []services.Row{}
	for _, x := range list {
		rows = append(rows, x.row)
	}
	return rows
}

// libraryRows is when each folder outside of Immich was last looked through.
func (r *reading) libraryRows(libs []library) (rows []services.Row) {
	for _, l := range libs {
		row := services.Row{Group: k("libraries"), Name: l.Name, Tone: "off", Values: []services.RowValue{{Title: labelScanned, Kind: services.KindSince}}}
		// The name of a folder of the house is not for a guest who sees no photos.
		if r.private() {
			row.Name, row.Label = "", labelLibrary
		}
		if l.RefreshedAt != nil {
			row.Tone, row.Values[0].Value = "ok", services.Num(float64(l.RefreshedAt.UnixMilli()))
		}
		rows = append(rows, row)
	}
	return rows
}
