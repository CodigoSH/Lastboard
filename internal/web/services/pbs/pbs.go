// Package pbs is the Proxmox Backup Server service: whether every machine has a
// recent backup, how full the datastores are, what the server has been doing and
// how it is, each in a view of its own.
//
// Everything goes through the server's own API with an API token, and only
// reads, but for the one action:
//
//	GET  /version                                    its version
//	GET  /access/permissions                         what the token may see
//	GET  /status/datastore-usage                     space, its history, deduplication
//	GET  /admin/datastore/{store}/namespace          the namespaces the token sees
//	GET  /admin/datastore/{store}/groups             each machine's last backup
//	GET  /admin/datastore/{store}/snapshots          names, sizes and verification
//	GET  /admin/{verify,prune,sync,gc}               the jobs, their last run and their next
//	GET  /nodes/localhost/tasks                      what ran, and how it ended
//	GET  /nodes/localhost/{status,rrd,disks/list,apt/update}
//	POST /admin/datastore/{store}/verify             checks the backups
//
// The server answers with an empty list, not an error, for what a token may not
// see: the tasks of others, the syncs of a remote. The permissions are read first
// so that is said, and never shown as "nothing failed".
package pbs

import (
	"cmp"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func init() { services.Register(adapter{}) }

type adapter struct{}

// clock is what time it is; the tests stop it.
var clock = time.Now

// k is a translation key of this service.
func k(name string) string { return "widget.service.pbs." + name }

// What the board already has a word for.
const (
	labelCPU      = "widget.telemetry.cpu"
	labelRAM      = "widget.telemetry.ram"
	labelLoad     = "widget.telemetry.load"
	labelDisk     = "widget.proxmox.disk"
	labelMachines = "proxmox.machines"
	labelRunning  = "docker.state_running"
)

// The views, by the value of the field that chooses one.
const (
	viewSummary  = "summary"
	viewMachines = "machines"
	viewStores   = "stores"
	viewTasks    = "tasks"
	viewServer   = "server"
)

func (adapter) Schema() services.Schema {
	const (
		figures = "widget.service.group_figures"
		chart   = "widget.service.group_chart"
		lists   = "widget.service.group_lists"
		foot    = "widget.service.group_foot"
		actions = "widget.service.group_actions"
	)
	rows := k("group_rows")
	in := func(views ...string) []string { return views }
	opt := func(key, label, group, view string, on bool) services.Option {
		return services.Option{Key: key, Label: k(label), Group: group, Default: on, Views: in(view)}
	}
	return services.Schema{
		ID: "pbs", Name: "Proxmox Backup Server", Icon: "proxmox-backup-server", URLHint: "https://192.168.1.6:8007",
		Category: services.CategoryInfra, About: k("about"),
		Fields: []services.Field{
			{Key: "token", Kind: services.FieldText, Label: k("token"), Hint: k("token_hint")},
			{Key: "secret", Kind: services.FieldSecret, Label: k("secret"), Hint: k("secret_hint")},
			{Key: "store", Kind: services.FieldSelect, Label: k("store"), Ask: true, Choices: []services.Choice{{Label: k("all")}}},
			{Key: "ns", Kind: services.FieldSelect, Label: k("namespace"), Ask: true, Choices: []services.Choice{{Label: k("all")}}},
			{Key: "machines", Kind: services.FieldPick, Label: labelMachines, Hint: "widget.proxmox.machines_desc", Ask: true},
			{Key: services.FieldView, Kind: services.FieldSelect, Label: k("view"), Group: k("view"), Default: viewSummary, Choices: []services.Choice{
				{Value: viewSummary, Label: k("view_summary")}, {Value: viewMachines, Label: labelMachines}, {Value: viewStores, Label: k("stores")},
				{Value: viewTasks, Label: k("tasks")}, {Value: viewServer, Label: k("view_server")},
			}},
			{Key: "late", Kind: services.FieldSelect, Label: k("late_after"), Group: figures, Default: "36", Views: in(viewSummary, viewMachines), Choices: []services.Choice{
				{Value: "26", Label: k("late_26h")}, {Value: "36", Label: k("late_36h")}, {Value: "72", Label: k("late_3d")}, {Value: "192", Label: k("late_8d")},
			}},
		},
		Options: []services.Option{
			opt("last", "last", figures, viewSummary, true),
			opt("late_count", "late", figures, viewSummary, true),
			opt("used", "used", figures, viewSummary, true),
			opt("failed", "failed", figures, viewSummary, true),
			{Key: "count", Label: labelMachines, Group: figures, Default: true, Views: in(viewSummary)},
			opt("dedup", "dedup", figures, viewSummary, true),
			opt("days", "days_option", chart, viewSummary, true),
			opt("oldest", "oldest", lists, viewSummary, true),
			opt("by_store", "by_store", lists, viewSummary, true),

			opt("row_last", "last", rows, viewMachines, true),
			opt("row_size", "size", rows, viewMachines, true),
			opt("row_verified", "verification", rows, viewMachines, true),
			opt("row_count", "copies", rows, viewMachines, false),
			opt("row_first", "problems_first", rows, viewMachines, true),

			opt("space_used", "space_used", figures, viewStores, true),
			opt("space_free", "space_free", figures, viewStores, true),
			opt("space_share", "used", figures, viewStores, true),
			opt("space_dedup", "dedup", figures, viewStores, true),
			opt("space_full", "full_in", figures, viewStores, true),
			opt("space_chart", "space_chart", chart, viewStores, true),
			opt("space_table", "space_table", lists, viewStores, true),
			opt("space_gc", "gcs", lists, viewStores, true),

			opt("task_backup", "backups", rows, viewTasks, true),
			opt("task_verify", "verifications", rows, viewTasks, true),
			opt("task_sync", "syncs", rows, viewTasks, true),
			opt("task_prune", "prunes", rows, viewTasks, true),
			opt("task_gc", "gcs", rows, viewTasks, true),
			opt("task_failed", "only_failed", rows, viewTasks, false),

			{Key: "cpu", Label: labelCPU, Group: figures, Default: true, Views: in(viewServer)},
			{Key: "ram", Label: labelRAM, Group: figures, Default: true, Views: in(viewServer)},
			opt("disk", "disk", figures, viewServer, true),
			{Key: "load", Label: labelLoad, Group: figures, Default: true, Views: in(viewServer)},
			opt("wait", "wait", figures, viewServer, true),
			opt("uptime", "uptime", figures, viewServer, true),
			opt("server_chart", "server_chart", chart, viewServer, true),
			// Off until asked for: the server reads every disk to say it, and that
			// wakes the ones that sleep.
			opt("wear", "wear_option", lists, viewServer, false),

			{Key: "status", Label: k("status_option"), Group: foot, Default: true},
			{Key: "version", Label: "widget.service.version", Group: foot, Default: true},
			{Key: "link", Label: "widget.service.link", Group: foot, Default: true},
			{Key: "act_verify", Label: k("verify_option"), Group: actions, Default: false},
		},
		Actions: []services.Action{{
			ID: "verify", Label: k("verify"), Icon: "play", Option: "act_verify",
			Confirm: &services.Confirm{Title: k("verify_title"), Text: k("verify_text"), Button: k("verify")},
			Busy:    k("verify_busy"), Done: k("verify_done"),
		}},
		Refresh: []int{60, 300, 900}, RefreshDefault: 300,
	}
}

/* ------------------------------------------------------------------ talking */

// conn is one widget's way to its server.
type conn struct {
	base string
	auth http.Header
}

func connect(c services.Config) (conn, error) {
	token, secret := strings.TrimSpace(c.Values["token"]), strings.TrimSpace(c.Secrets["secret"])
	if token == "" || secret == "" {
		return conn{}, services.ErrAuthRequired
	}
	// Not a token's name, or one that would not be a header: the server would
	// never take it, and it is a credential to look at.
	if !strings.Contains(token, "@") || !strings.Contains(token, "!") || strings.ContainsAny(token+secret, "\r\n\x00") {
		return conn{}, services.ErrAuthRejected
	}
	return conn{base: c.URL, auth: http.Header{"Authorization": {"PBSAPIToken=" + token + ":" + secret}}}, nil
}

// call makes one request and returns what is in "data". A token without the
// permission is services.ErrReadOnly: each reader decides what goes without it.
func (cn conn) call(ctx context.Context, method, path string, q url.Values, body []byte, into any) error {
	r, err := services.Call(ctx, cn.base, services.Request{Method: method, Path: "/api2/json" + path, Query: q, Header: cn.auth, Body: body})
	if err != nil {
		return err
	}
	switch {
	case r.Status >= 200 && r.Status < 300:
	case r.Status == http.StatusUnauthorized:
		return services.ErrAuthRejected
	case r.Status == http.StatusForbidden:
		return services.ErrReadOnly
	case r.Status == http.StatusTooManyRequests || r.Status >= 500:
		return services.ErrUnreachable
	case method == http.MethodGet:
		return services.ErrUnsupported
	default:
		return services.ErrRefused
	}
	if into == nil {
		return nil
	}
	var doc struct {
		Data json.RawMessage `json:"data"`
	}
	if json.Unmarshal(r.Body, &doc) != nil || doc.Data == nil || json.Unmarshal(doc.Data, into) != nil {
		return services.ErrUnsupported
	}
	return nil
}

func (cn conn) get(ctx context.Context, path string, q url.Values, into any) error {
	return cn.call(ctx, http.MethodGet, path, q, nil, into)
}

// atOnce is how many requests one reading keeps open.
const atOnce = 5

// each runs f for every index, a few at a time.
func each(n int, f func(i int)) {
	var wg sync.WaitGroup
	gate := make(chan struct{}, atOnce)
	for i := range n {
		wg.Add(1)
		gate <- struct{}{}
		go func() {
			defer func() { <-gate; wg.Done() }()
			f(i)
		}()
	}
	wg.Wait()
}

/* -------------------------------------------------------------- permissions */

// permissions is what the token may do, by path.
type permissions map[string]map[string]bool

// may says whether it has a privilege on a path, or on one it is under. The
// server lists the paths it has something on, each with whether it reaches down.
func (p permissions) may(path, privilege string) bool {
	if _, has := p[path][privilege]; has {
		return true
	}
	for path != "/" {
		path = path[:strings.LastIndex(path, "/")]
		if path == "" {
			path = "/"
		}
		if p[path][privilege] {
			return true
		}
	}
	return false
}

func (p permissions) tasks() bool { return p.may("/system/tasks", "Sys.Audit") }

/* ------------------------------------------------------------------ reading */

// reading is one reading under way.
type reading struct {
	conn
	c      services.Config
	s      services.Schema
	now    time.Time
	may    permissions
	all    []store // what the token sees
	stores []store // the ones the widget is about
	spaces []spot
	spread bool // the machines shown are in more than one datastore
	view   services.View
}

func (r *reading) shows(key string) bool { return r.c.Shows(r.s, key) }

// kpi adds a figure when its owner wants it.
func (r *reading) kpi(key string, f services.KPI) {
	if r.shows(key) {
		f.Key = key
		r.view.KPIs = append(r.view.KPIs, f)
	}
}

// say puts the state in the foot, when its owner wants it there. What the token
// may not see is said in any case: without it the figures would pass for whole.
func (r *reading) say(st services.Status) {
	if !r.shows("status") {
		st.Text, st.Facts = "", nil
	}
	r.view.Status = st
}

func (a adapter) start(ctx context.Context, c services.Config) (*reading, error) {
	cn, err := connect(c)
	if err != nil {
		return nil, err
	}
	r := &reading{conn: cn, c: c, s: a.Schema(), now: clock()}
	if err := r.get(ctx, "/access/permissions", nil, &r.may); err != nil {
		return nil, err
	}
	if err := r.get(ctx, "/status/datastore-usage", nil, &r.all); err != nil {
		return nil, err
	}
	if len(r.all) > maxStores {
		return nil, services.ErrUnsupported
	}
	// The server gives them in no order, another each time.
	slices.SortFunc(r.all, func(a, b store) int { return cmp.Compare(a.Name, b.Name) })
	want := c.Value(r.s, "store")
	for _, s := range r.all {
		if want == "" || s.Name == want {
			r.stores = append(r.stores, s)
		}
	}
	return r, nil
}

func (a adapter) Read(ctx context.Context, c services.Config) (services.View, error) {
	r, err := a.start(ctx, c)
	if err != nil {
		return services.View{}, err
	}
	switch view := c.Value(r.s, services.FieldView); {
	case view == viewServer:
		err = r.server(ctx)
	case len(r.stores) == 0:
		r.view.Status = services.Status{Tone: "warn", Text: k("no_stores")}
	case view == viewMachines:
		err = r.machinesView(ctx)
	case view == viewStores:
		err = r.space(ctx)
	case view == viewTasks:
		err = r.tasksView(ctx)
	default:
		err = r.summary(ctx)
	}
	if err != nil {
		return services.View{}, err
	}
	if r.shows("version") {
		var v struct{ Version, Release string }
		if r.get(ctx, "/version", nil, &v) == nil && v.Version != "" {
			r.view.Note = "v" + strings.TrimSuffix(v.Version+"."+v.Release, ".")
		}
	}
	if r.shows("link") {
		r.view.Link = c.URL
	}
	if r.shows("act_verify") && len(r.verifiable()) > 0 {
		r.view.Actions = []string{"verify"}
	}
	return r.view, nil
}

/* ------------------------------------------------------------------- acting */

// verifiable is the datastores of the widget the token may verify.
func (r *reading) verifiable() []string {
	var out []string
	for _, s := range r.stores {
		if r.may.may("/datastore/"+s.Name, "Datastore.Verify") {
			out = append(out, s.Name)
		}
	}
	return out
}

// Act starts a verification of what has not been verified in the last month, in
// each datastore the widget shows. The server does it on its own from there.
func (a adapter) Act(ctx context.Context, c services.Config, _, _ string) error {
	r, err := a.start(ctx, c)
	if err != nil {
		return err
	}
	stores := r.verifiable()
	if len(stores) == 0 {
		return services.ErrReadOnly
	}
	what := map[string]any{"ignore-verified": true, "outdated-after": 30}
	switch ns := c.Value(r.s, "ns"); ns {
	case "":
	case rootNamespace:
		what["max-depth"] = 0
	default:
		what["ns"] = ns
	}
	body, err := json.Marshal(what)
	if err != nil {
		return err
	}
	for _, s := range stores {
		if err := r.call(ctx, http.MethodPost, "/admin/datastore/"+url.PathEscape(s)+"/verify", nil, body, nil); err != nil {
			return err
		}
	}
	return nil
}
