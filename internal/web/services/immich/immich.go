// Package immich is the Immich service: how many photos there are and how many
// came lately, the photos themselves, the albums, and the work its server has to
// do, each in a view of its own.
//
// Everything goes through the server's own API with an API key, and only reads,
// but for its actions. A key is made with the permissions its owner gives it:
//
//	GET  /api-keys/me                 what the key may do           (none)
//	GET  /server/version              its version                   (none)
//	GET  /users/me                    whether it is an administrator user.read
//	GET  /users/me/calendar-heatmap   uploads of each day           user.read
//	GET  /assets/statistics           how many the account has      asset.statistics
//	POST /search/statistics           how many favorites            asset.statistics
//	POST /search/metadata, /random    the photos                    asset.read
//	GET  /memories                    this day in other years       memory.read
//	GET  /assets/{id}/thumbnail       a small picture               asset.view
//	GET  /albums                      the albums                    album.read
//	GET  /server/storage              the room left                 server.storage
//	GET  /server/statistics           what each person takes  admin server.statistics
//	GET  /queues                      its work                admin queue.read
//	GET  /libraries                   its external libraries  admin library.read
//	PUT  /queues/{name}               pauses it, or goes on   admin queue.update
//	POST /libraries/{id}/scan         looks for new photos    admin library.update
//
// Photos are always asked for as the timeline has them: a search that does not
// say so brings the archived ones too.
package immich

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// clock is what time it is; the tests stop it.
var clock = time.Now

// k is a translation key of this service.
func k(name string) string { return "widget.service.immich." + name }

// What the board already has a word for.
const (
	labelView     = "widget.service.pbs.view"
	labelSummary  = "widget.service.pbs.view_summary"
	labelServer   = "widget.service.pbs.view_server"
	labelRows     = "widget.service.pbs.group_rows"
	labelStatus   = "widget.service.pbs.status_option"
	labelRunning  = "widget.service.pbs.running"
	labelFree     = "widget.service.pbs.space_free"
	labelFine     = "widget.service.pbs.server_fine"
	labelPrivacy  = "widget.service.jellyfin.group_privacy"
	labelScanned  = "widget.service.jellyfin.last_scan"
	labelFineRow  = "widget.service.pbs.fine"
	labelLibrary  = "widget.service.jellyfin.view_library"
	labelScanning = "widget.service.jellyfin.scanning"
	labelScanDone = "widget.service.jellyfin.scan_done"
	labelPause    = "widget.service.myspeed.pause"
	labelPausing  = "widget.service.myspeed.pausing"
	labelResume   = "widget.service.myspeed.resume"
	labelResuming = "widget.service.myspeed.resuming"
	labelPaused   = "docker.state_paused"
	labelDate     = "widget.look.view_date"
	labelDisk     = "widget.proxmox.disk"
	labelKey      = "widget.api.key_apikey"
)

// The views, by the value of the field that chooses one.
const (
	viewSummary = "summary"
	viewPhotos  = "photos"
	viewAlbums  = "albums"
	viewServer  = "server"
)

// Which photos the view of photos has.
const (
	recent   = "recent"
	today    = "today"
	random   = "random"
	favorite = "favorite"
)

func (adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		chart   = "widget.service.group_chart"
		lists   = "widget.service.group_lists"
		foot    = "widget.service.group_foot"
		actions = "widget.service.group_actions"
	)
	opt := func(key, label, group string, views ...string) services.Option {
		return services.Option{Key: key, Label: label, Group: group, Default: true, Views: views}
	}
	return services.Schema{
		ID: "immich", Name: "Immich", Icon: "immich", URLHint: "http://192.168.1.9:2283",
		Category: services.CategoryMedia, About: k("about"),
		Fields: []services.Field{
			{Key: "key", Kind: services.FieldSecret, Label: labelKey, Hint: k("key_hint")},
			{Key: "albums", Kind: services.FieldPick, Label: k("albums"), Hint: k("albums_hint"), Ask: true, Few: true},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: labelView, Group: labelView, Default: viewSummary, Choices: []services.Choice{
				{Value: viewSummary, Label: labelSummary}, {Value: viewPhotos, Label: k("photos")}, {Value: viewAlbums, Label: k("albums")}, {Value: viewServer, Label: labelServer},
			}},
			{Key: "which", Kind: services.FieldSelect, Label: k("which"), Group: k("which"), Default: recent, Views: []string{viewPhotos}, Choices: []services.Choice{
				{Value: recent, Label: k("recent")}, {Value: today, Label: k("today")}, {Value: random, Label: k("random")}, {Value: favorite, Label: k("favorites")},
			}},
			{Key: "whose", Kind: services.FieldSelect, Label: k("whose"), Hint: k("whose_hint"), Group: figures, Default: "mine", Views: []string{viewSummary}, Choices: []services.Choice{
				{Value: "mine", Label: k("whose_mine")}, {Value: "all", Label: k("whose_all")},
			}},
		},
		Options: []services.Option{
			opt("photos", k("photos"), figures, viewSummary),
			opt("videos", k("videos"), figures, viewSummary),
			opt("new", k("new"), figures, viewSummary),
			opt("waiting", k("waiting"), figures, viewServer),
			opt("failed", k("failed"), figures, viewServer),
			opt("disk", labelDisk, figures, viewSummary, viewServer),
			opt("albums", k("albums"), figures, viewSummary),
			opt("free", labelFree, figures, viewSummary, viewServer),
			opt("uploads", k("uploads"), chart, viewSummary),
			opt("people", k("people"), lists, viewSummary),
			opt("biggest", k("biggest"), lists, viewSummary),

			opt("caption", labelDate, k("photos"), viewPhotos),
			opt("count", k("count"), k("photos"), viewAlbums),
			opt("links", k("links"), k("photos"), viewPhotos, viewAlbums),

			opt("idle", k("idle"), labelRows, viewServer),
			opt("libraries", k("libraries"), labelRows, viewServer),

			{Key: "guests", Label: k("guests"), Group: labelPrivacy},

			opt("status", labelStatus, foot),
			opt("version", "widget.service.version", foot),
			opt("link", "widget.service.link", foot),
			opt("act_jobs", k("act_jobs"), actions, viewSummary, viewServer),
			opt("act_scan", k("act_scan"), actions, viewSummary, viewServer),
		},
		Actions: []services.Action{
			{ID: "pause", Label: k("pause"), Icon: "pause", Option: "act_jobs", Busy: labelPausing, Done: k("pause_done"),
				Confirm: &services.Confirm{Title: k("pause_title"), Text: k("pause_text"), Button: labelPause}},
			{ID: "resume", Label: labelResume, Icon: "play", Accent: true, Option: "act_jobs", Busy: labelResuming, Done: k("resume_done")},
			{ID: "scan", Label: k("scan"), Icon: "play", Option: "act_scan", Busy: labelScanning, Done: labelScanDone},
		},
		Refresh: []int{60, 300, 900, 3600}, RefreshDefault: 300,
	}
}

/* ------------------------------------------------------------------ talking */

// conn is one widget's way to its server.
type conn struct {
	base string
	auth http.Header
}

func connect(c services.Config) (conn, error) {
	key := strings.TrimSpace(c.Secrets["key"])
	if key == "" {
		return conn{}, services.ErrAuthRequired
	}
	// What would end the header is not a key.
	if strings.ContainsAny(key, "\r\n\x00") {
		return conn{}, services.ErrAuthRejected
	}
	return conn{base: c.URL, auth: http.Header{"X-Api-Key": {key}}}, nil
}

// maxReply is what an answer may weigh: a thousand albums, or the photos of a
// day of many years, pass half a megabyte.
const maxReply = 16 << 20

func (cn conn) call(ctx context.Context, method, path string, q url.Values, body, into any) error {
	r := services.Request{Method: method, Path: "/api" + path, Query: q, Header: cn.auth, Max: maxReply}
	if body != nil {
		r.Body, _ = json.Marshal(body)
	}
	a, err := services.Call(ctx, cn.base, r)
	if err != nil {
		return err
	}
	switch {
	case a.Status >= 200 && a.Status < 300:
	case a.Status == http.StatusUnauthorized:
		return services.ErrAuthRejected
	case a.Status == http.StatusForbidden:
		return services.ErrReadOnly
	case a.Status == http.StatusTooManyRequests || a.Status >= 500:
		return services.ErrUnreachable
	default:
		return services.ErrUnsupported
	}
	if into != nil && json.Unmarshal(a.Body, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

func (cn conn) get(ctx context.Context, path string, q url.Values, into any) error {
	return cn.call(ctx, http.MethodGet, path, q, nil, into)
}

/* ------------------------------------------------------------------ reading */

// reading is one reading under way.
type reading struct {
	conn
	c       services.Config
	s       services.Schema
	now     time.Time
	version struct{ Major, Minor, Patch int }
	may     []string // what the key was given
	lacks   []string // what this reading wanted and the key was not given
	admin   bool
	view    services.View
}

func (r *reading) shows(key string) bool { return r.c.Shows(r.s, key) }

// can says whether the key was given a permission.
func (r *reading) can(permission string) bool {
	return slices.Contains(r.may, "all") || slices.Contains(r.may, permission)
}

// wants is can for something its owner asked to see: what the key lacks for it is said.
func (r *reading) wants(permission string) bool {
	if r.can(permission) {
		return true
	}
	if !slices.Contains(r.lacks, permission) {
		r.lacks = append(r.lacks, permission)
	}
	return false
}

// private: it is read for a guest, and the owner did not say they may see the
// photos and the names.
func (r *reading) private() bool { return r.c.Guest && !r.shows("guests") }

func (r *reading) kpi(key string, f services.KPI) {
	if r.shows(key) {
		f.Key = key
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

func (r *reading) say(st services.Status) {
	if !r.shows("status") {
		st = services.Status{Tone: st.Tone}
	}
	r.view.Status = st
}

func (r *reading) notice(title, text, name string) {
	r.view = services.View{Notice: &services.Notice{Title: k(title), Text: k(text), Name: name}, Status: services.Status{Tone: "warn"}}
}

// blocked says that this view cannot be made with this key, and what it lacks.
func (r *reading) blocked() {
	r.notice("no_permission", "no_permission_text", strings.Join(r.lacks, ", "))
}

func (a adapter) start(ctx context.Context, c services.Config) (*reading, error) {
	cn, err := connect(c)
	if err != nil {
		return nil, err
	}
	r := &reading{conn: cn, c: c, s: a.Schema(), now: clock()}
	var key struct{ Permissions []string }
	err = services.Together(
		func() error { return r.get(ctx, "/server/version", nil, &r.version) },
		func() error { return r.get(ctx, "/api-keys/me", nil, &key) },
	)
	if err != nil {
		return nil, err
	}
	r.may = key.Permissions
	// An older one does not know the filters of a search. It could leave them out
	// without a word, and answer with the archived photos too.
	if v := r.version; v.Major < 3 || (v.Major == 3 && v.Minor < 2) {
		return nil, services.ErrUnsupported
	}
	return r, nil
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	r, err := a.start(ctx, c)
	if err != nil {
		return services.View{}, err
	}
	switch c.Value(r.s, services.FieldView) {
	case viewPhotos:
		err = r.photosView(ctx)
	case viewAlbums:
		err = r.albumsView(ctx)
	case viewServer:
		err = r.serverView(ctx)
	default:
		err = r.summary(ctx)
	}
	if err != nil {
		return services.View{}, err
	}
	if r.shows("version") {
		r.view.Note = fmt.Sprintf("v%d.%d.%d", r.version.Major, r.version.Minor, r.version.Patch)
	}
	if r.shows("link") {
		r.view.Link = c.URL
	}
	return r.view, nil
}

/* ------------------------------------------------------------------ summary */

type counts struct{ Images, Videos float64 }

func (r *reading) mine(ctx context.Context) (n counts, err error) {
	return n, r.get(ctx, "/assets/statistics", nil, &n)
}

// everyone is what the whole server has, and each person of it.
type everyone struct {
	Photos, Videos float64
	UsageByUser    []struct {
		UserName string
		Usage    float64
	}
}

type storage struct {
	DiskSizeRaw, DiskAvailableRaw, DiskUsagePercentage float64
}

func (r *reading) storage(ctx context.Context) (d storage, err error) {
	return d, r.get(ctx, "/server/storage", nil, &d)
}

func (r *reading) diskFigures(d storage, full bool) {
	if d.DiskSizeRaw <= 0 {
		return
	}
	r.kpi("disk", services.KPI{Label: labelDisk, Value: services.Num(d.DiskUsagePercentage), Unit: "%", Share: services.Num(d.DiskUsagePercentage / 100), Full: full})
}

func (r *reading) freeFigure(d storage) {
	if d.DiskSizeRaw > 0 {
		r.kpi("free", services.KPI{Label: labelFree, Value: services.Num(d.DiskAvailableRaw), Kind: services.KindBytes, Full: true})
	}
}

// whoAmI says whether the key is an administrator's: what is asked of one alone
// is not asked with another's, nor said to be missing.
func (r *reading) whoAmI(ctx context.Context) error {
	if !r.wants("user.read") {
		return nil
	}
	var me struct{ IsAdmin bool }
	err := r.get(ctx, "/users/me", nil, &me)
	r.admin = me.IsAdmin
	return err
}

// chartDays is how many days the chart of uploads has.
const chartDays = 30

// uploads is how many photos and videos came each day, today last.
func (r *reading) uploads(ctx context.Context) ([]*float64, []int64, error) {
	y, m, d := r.now.Date()
	first := time.Date(y, m, d-chartDays+1, 0, 0, 0, 0, r.now.Location())
	var got struct {
		Series []struct {
			Date  string
			Count float64
		}
	}
	q := url.Values{"type": {"Upload"}, "from": {first.Format(time.DateOnly)}, "to": {r.now.Format(time.DateOnly)}}
	if err := r.get(ctx, "/users/me/calendar-heatmap", q, &got); err != nil {
		return nil, nil, err
	}
	of := map[string]float64{}
	for _, s := range got.Series {
		of[s.Date] = s.Count
	}
	var points []*float64
	var times []int64
	for i := range chartDays {
		day := first.AddDate(0, 0, i)
		points, times = append(points, services.Num(of[day.Format(time.DateOnly)])), append(times, day.UnixMilli())
	}
	return points, times, nil
}

func (r *reading) summary(ctx context.Context) error {
	if err := r.whoAmI(ctx); err != nil {
		return err
	}
	all := r.c.Value(r.s, "whose") == "all"
	if all && !r.admin && r.can("user.read") {
		r.notice("not_admin", "not_admin_text", "")
		return nil
	}
	var (
		n      counts
		server everyone
		disk   storage
		days   []*float64
		times  []int64
		albums []album
		work   []queue
		libs   []library

		count      = r.shows("photos") || r.shows("videos")
		wantMine   = count && !all && r.wants("asset.statistics")
		people     = r.admin && r.shows("people") && !r.private()
		wantServer = (people || (count && all)) && r.wants("server.statistics")
		wantDisk   = (r.shows("disk") || r.shows("free")) && r.wants("server.storage")
		wantDays   = (r.shows("new") || r.shows("uploads")) && r.wants("user.read")
		biggest    = r.shows("biggest") && !r.private()
		wantAlbums = (r.shows("albums") || biggest) && r.wants("album.read")
		wantWork   = r.admin && ((r.shows("status") && r.wants("queue.read")) || (r.shows("act_jobs") && r.can("queue.read")))
		wantLibs   = r.admin && r.shows("act_scan") && r.can("library.read")
	)
	err := services.Together(
		func() (err error) { n, err = when(wantMine, func() (counts, error) { return r.mine(ctx) }); return },
		func() (err error) {
			server, err = when(wantServer, func() (e everyone, err error) { return e, r.get(ctx, "/server/statistics", nil, &e) })
			return
		},
		func() (err error) {
			disk, err = when(wantDisk, func() (storage, error) { return r.storage(ctx) })
			return
		},
		func() (err error) {
			if wantDays {
				days, times, err = r.uploads(ctx)
			}
			return
		},
		func() (err error) {
			albums, err = when(wantAlbums, func() ([]album, error) { return r.albums(ctx) })
			return
		},
		func() (err error) {
			work, err = when(wantWork, func() ([]queue, error) { return r.queues(ctx) })
			return
		},
		func() (err error) {
			libs, err = when(wantLibs, func() ([]library, error) { return r.libraries(ctx) })
			return
		},
	)
	if err != nil {
		return err
	}

	if all {
		n = counts{server.Photos, server.Videos}
	}
	if wantMine || (all && wantServer) {
		r.kpi("photos", services.KPI{Label: k("photos"), Value: services.Num(n.Images)})
		r.kpi("videos", services.KPI{Label: k("videos"), Value: services.Num(n.Videos)})
	}
	if wantDays {
		r.kpi("new", services.KPI{Label: k("new"), Value: days[chartDays-1], Tone: "accent"})
	}
	r.diskFigures(disk, true)
	if wantAlbums {
		r.kpi("albums", services.KPI{Label: k("albums"), Value: services.Num(float64(len(albums))), Full: true})
	}
	r.freeFigure(disk)
	if wantDays && r.shows("uploads") {
		r.view.Charts = []services.Chart{{Key: "uploads", Kind: "bars", Title: k("uploads"), Times: times,
			Series: []services.Series{{Label: k("both"), Tone: "accent", Points: days}}}}
	}
	if people && wantServer {
		r.list("people", services.KindBytes, len(server.UsageByUser), func(i int) services.ListItem {
			return services.ListItem{Label: server.UsageByUser[i].UserName, Value: server.UsageByUser[i].Usage}
		})
	}
	if biggest && wantAlbums {
		albums = r.chosen(albums)
		r.list("biggest", "", len(albums), func(i int) services.ListItem {
			return services.ListItem{Label: albums[i].Name, Value: albums[i].Count}
		})
	}
	if len(r.lacks) > 0 && len(r.view.KPIs)+len(r.view.Lists)+len(r.view.Charts) == 0 {
		r.blocked()
		return nil
	}
	r.foot(work, wantWork)
	r.buttons(work, libs)
	return nil
}

// when does something only if it is wanted.
func when[T any](wanted bool, do func() (T, error)) (out T, err error) {
	if wanted {
		return do()
	}
	return out, nil
}

// list adds a ranking of the five highest, when there is something to rank.
func (r *reading) list(key string, kind services.Kind, n int, item func(int) services.ListItem) {
	l := services.List{Key: key, Title: k(key), Kind: kind}
	for i := range n {
		if x := item(i); x.Value > 0 {
			l.Items = append(l.Items, x)
		}
	}
	if len(l.Items) == 0 {
		return
	}
	slices.SortStableFunc(l.Items, func(a, b services.ListItem) int { return cmp.Compare(b.Value, a.Value) })
	l.Items = l.Items[:min(5, len(l.Items))]
	r.view.Lists = append(r.view.Lists, l)
}

/* ------------------------------------------------------------------- acting */

// Act pauses the work on photos, goes on with it, or looks for new photos in the
// external libraries. The server does the rest by itself.
func (adapter) Act(ctx context.Context, c services.Config, action, _ string) error {
	cn, err := connect(c)
	if err != nil {
		return err
	}
	r := &reading{conn: cn}
	if action == "scan" {
		libs, err := r.libraries(ctx)
		if err != nil {
			return err
		}
		return each(libs, func(l library) error {
			return cn.call(ctx, http.MethodPost, "/libraries/"+url.PathEscape(l.ID)+"/scan", nil, nil, nil)
		})
	}
	paused := action == "pause"
	work, err := r.queues(ctx)
	if err != nil {
		return err
	}
	work = slices.DeleteFunc(work, func(q queue) bool { return !q.onPhotos() || q.IsPaused == paused })
	return each(work, func(q queue) error {
		return cn.call(ctx, http.MethodPut, "/queues/"+url.PathEscape(q.Name), nil, map[string]bool{"isPaused": paused}, nil)
	})
}

func each[T any](list []T, do func(T) error) error {
	fs := make([]func() error, len(list))
	for i, x := range list {
		fs[i] = func() error { return do(x) }
	}
	return services.Together(fs...)
}

// Choices is the albums, each with how many photos it has.
func (a adapter) Choices(ctx context.Context, c services.Config) (map[string][]services.Choice, error) {
	r, err := a.start(ctx, c)
	if err != nil {
		return nil, err
	}
	out := []services.Choice{}
	// Without the permission there is nothing to choose from: the tile says which it lacks.
	if r.can("album.read") {
		list, err := r.albums(ctx)
		if err != nil {
			return nil, err
		}
		for _, x := range list {
			out = append(out, services.Choice{Value: x.ID, Label: x.Name, Note: fmt.Sprint(int64(x.Count))})
		}
	}
	return map[string][]services.Choice{"albums": out}, nil
}
