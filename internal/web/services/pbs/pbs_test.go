package pbs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// noon is when these tests are.
var noon = time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)

type m = map[string]any

func ago(d time.Duration) int64 { return noon.Add(-d).Unix() }

const hour, dayLong = time.Hour, 24 * time.Hour

// copied is a machine of the invented server.
type copied struct {
	kind, id, name string
	last           time.Duration // how long ago
	gb             float64
	verified       string
}

// fake is an invented Proxmox Backup Server that answers as the real one does:
// 401 to who it does not know, 403 and empty lists for what a token may not see.
type fake struct {
	mu       sync.Mutex
	perms    m
	stores   []m
	spaces   map[string][]string // by datastore
	machines map[string][]copied // by "store:ns"
	tasks    []m
	deny     map[string]bool // paths answered with 403
	status   int             // answered to everything, when set
	asked    []string
	posted   []string
}

func newFake(t *testing.T) (*fake, string) {
	t.Helper()
	was := clock
	clock = func() time.Time { return noon }
	t.Cleanup(func() { clock = was })
	f := &fake{
		perms:  m{"/": m{"Datastore.Audit": true, "Sys.Audit": true}, "/datastore": m{"Datastore.Verify": true}},
		spaces: map[string][]string{"main": {""}, "offsite": {""}, "usb": {""}},
		deny:   map[string]bool{},
	}
	const tb = 1 << 40
	usage := func(name string, total, share, grew float64, index, disk float64) m {
		history := make([]any, 1440)
		for i := range history {
			history[i] = share - grew + grew*float64(i)/1439 + .004*math.Sin(float64(i)/40)
		}
		history[700] = nil
		return m{"store": name, "total": total * tb, "used": total * share * tb, "avail": total * (1 - share) * tb, "mount-status": "nonremovable",
			"estimated-full-date": noon.Unix() + 214*86400, "history": history, "history-start": ago(30 * dayLong), "history-delta": 1800,
			"gc-status": m{"index-data-bytes": index * tb, "disk-bytes": disk * tb}}
	}
	// In no order, as the server gives them.
	f.stores = []m{usage("usb", 1, .88, .05, 8.6, .9), usage("main", 4, .71, .09, 60, 2.8), usage("offsite", 4.1, .44, .04, 32, 1.8)}
	f.machines = map[string][]copied{"main:": {
		{"vm", "100", "web", 3 * hour, 32, "ok"}, {"vm", "101", "nextcloud", 3 * hour, 118, "ok"}, {"vm", "102", "home-assistant", 3 * hour, 24, "ok"},
		{"ct", "103", "jellyfin", 4 * hour, 16, "ok"}, {"ct", "104", "vaultwarden", 4 * hour, 2, ""}, {"ct", "105", "gitea", 4 * hour, 41, "ok"},
		{"vm", "106", "immich", 4 * hour, 260, "ok"}, {"ct", "107", "dns", 4 * hour, 1, "ok"}, {"ct", "108", "paperless", 5 * hour, 22, "ok"},
		{"ct", "109", "grafana", 5 * hour, 6, "ok"}, {"ct", "112", "mail", 9*dayLong + 3*hour, 48, "ok"}, {"vm", "120", "windows-11", 27 * hour, 64, "ok"},
		{"host", "pve-01", "", 5 * hour, 1, "ok"}, {"ct", "900", "old-test", 45*dayLong + hour, 3, "ok"},
	}}
	add := func(kind, id string, before, took time.Duration, status string) {
		task := m{"worker_type": kind, "worker_id": id, "starttime": ago(before), "upid": "UPID:x"}
		if status != "" {
			task["endtime"], task["status"] = ago(before-took), status
		}
		f.tasks = append(f.tasks, task)
	}
	for d := range 14 {
		back := time.Duration(d) * dayLong
		for _, c := range f.machines["main:"] {
			switch {
			case c.id == "120" && d == 0:
				add("backup", "main:vm/120", 3*hour, time.Minute, "job aborted")
			case c.id == "120":
				add("backup", "main:vm/120", 27*hour+back-dayLong, 14*time.Minute, "OK")
			case c.last+back < 14*dayLong && c.last < 20*dayLong:
				add("backup", "main:"+c.kind+"/"+c.id, c.last+back, time.Duration(2+c.gb/20)*time.Minute, "OK")
			}
		}
		add("prunejob", "main", 6*hour+back, 8*time.Second, "OK")
		add("syncjob", "remote:pool:offsite::s-1", 5*hour+back, 38*time.Minute, "OK")
	}
	add("backup", "main:ct/112", 10*dayLong, time.Minute, "interrupted")
	add("verificationjob", "main:v-1", 12*time.Minute, 0, "")
	add("verificationjob", "offsite:v-2", 9*hour, 52*time.Minute, "WARNINGS: 1")
	add("logrotate", "", 2*hour, time.Second, "OK")
	for d := range 29 {
		status := "OK"
		if d == 11 {
			status = "unable to open chunk store"
		}
		add("garbage_collection", "main", 7*hour+time.Duration(d)*dayLong, 21*time.Minute, status)
	}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, srv.URL
}

func (f *fake) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.asked = append(f.asked, r.URL.RequestURI())
	path, ok := strings.CutPrefix(r.URL.Path, "/api2/json")
	switch {
	case f.status != 0:
		w.WriteHeader(f.status)
		return
	case !ok || r.Header.Get("Authorization") != "PBSAPIToken=lb@pbs!read:s3cret":
		w.WriteHeader(http.StatusUnauthorized)
		return
	case f.deny[path]:
		http.Error(w, "permission check failed", http.StatusForbidden)
		return
	}
	say := func(v any) { _ = json.NewEncoder(w).Encode(m{"data": v}) }
	if r.Method == http.MethodPost {
		body, _ := io.ReadAll(r.Body)
		f.posted = append(f.posted, path+" "+string(body))
		say("UPID:x")
		return
	}
	q := r.URL.Query()
	parts := strings.Split(path, "/")
	switch {
	case path == "/version":
		say(m{"version": "4.2", "release": "16"})
	case path == "/access/permissions":
		say(f.perms)
	case path == "/status/datastore-usage":
		say(f.stores)
	case path == "/nodes/localhost/tasks":
		sys, _ := f.perms["/"].(m)
		out := []m{}
		for _, t := range f.tasks {
			if sys["Sys.Audit"] == true && fmt.Sprint(t["starttime"]) >= q.Get("since") && strings.Contains(t["worker_type"].(string), q.Get("typefilter")) {
				out = append(out, t)
			}
		}
		say(out)
	case path == "/nodes/localhost/status":
		say(m{"cpu": .12, "wait": .013, "loadavg": []float64{.84, .7, .6}, "uptime": 41 * 86400, "memory": m{"used": 38, "total": 100}, "root": m{"used": 27, "total": 100}})
	case path == "/nodes/localhost/rrd":
		out := []m{}
		for i := range 288 {
			p := m{"time": ago(dayLong) + int64(i+1)*300}
			if i < 90 || i > 100 {
				p["cpu"], p["memused"], p["memtotal"] = .1+.04*math.Sin(float64(i)/18), 36+3*math.Cos(float64(i)/40), 100
			}
			out = append(out, p)
		}
		say(out)
	case path == "/nodes/localhost/disks/list":
		say([]m{{"name": "sda", "status": "passed", "wearout": 94}, {"name": "nvme0n1", "status": "passed", "wearout": 86}, {"name": "sdb", "status": "unknown", "wearout": nil}})
	case path == "/nodes/localhost/apt/update":
		say([]m{{"Package": "a"}, {"Package": "b"}, {"Package": "c"}})
	case path == "/admin/verify":
		say([]m{{"store": "main", "next-run": noon.Unix() + 7200}, {"store": "other", "next-run": noon.Unix() + 60}})
	case path == "/admin/sync", path == "/admin/prune", path == "/admin/gc":
		say([]m{{"store": "main", "next-run": noon.Unix() + 9000}, {"store": "usb"}})
	case len(parts) == 5 && parts[4] == "namespace":
		out := []m{}
		for _, ns := range f.spaces[parts[3]] {
			out = append(out, m{"ns": ns})
		}
		say(out)
	case len(parts) == 5 && parts[4] == "groups":
		out := []m{}
		for _, c := range f.machines[parts[3]+":"+q.Get("ns")] {
			out = append(out, m{"backup-type": c.kind, "backup-id": c.id, "last-backup": ago(c.last), "backup-count": 7})
		}
		say(out)
	case len(parts) == 5 && parts[4] == "snapshots":
		out := []m{}
		for _, c := range f.machines[parts[3]+":"+q.Get("ns")] {
			if c.kind != q.Get("backup-type") || c.id != q.Get("backup-id") {
				continue
			}
			s := m{"backup-time": ago(c.last), "comment": c.name, "size": c.gb * (1 << 30)}
			if c.verified != "" {
				s["verification"] = m{"state": c.verified}
			}
			// An older one under another name, which is not what the row says.
			out = append(out, m{"backup-time": ago(c.last + dayLong), "comment": "before", "size": 1}, s)
		}
		say(out)
	default:
		http.Error(w, "no such path", http.StatusBadRequest)
	}
}

func config(url, view string, show map[string]bool) services.Config {
	return services.Config{URL: url, Values: map[string]string{"token": "lb@pbs!read", "view": view}, Secrets: map[string]string{"secret": "s3cret"}, Show: show}
}

func read(t *testing.T, c services.Config) services.View {
	t.Helper()
	v, err := adapter{}.Read(context.Background(), c)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

func kpi(t *testing.T, v services.View, key string) services.KPI {
	t.Helper()
	for _, x := range v.KPIs {
		if x.Key == key {
			return x
		}
	}
	t.Fatalf("no figure %q in %+v", key, v.KPIs)
	return services.KPI{}
}

func is(t *testing.T, what string, got *float64, want float64) {
	t.Helper()
	if got == nil || math.Abs(*got-want) > 1e-6*max(1, math.Abs(want)) {
		t.Errorf("%s: got %v, want %v", what, say(got), want)
	}
}

func say(v *float64) any {
	if v == nil {
		return "nothing"
	}
	return *v
}

func names(rows []services.Row) string {
	var out []string
	for _, r := range rows {
		out = append(out, r.Name+"/"+r.Tone)
	}
	return strings.Join(out, " ")
}

func TestTheSummarySaysWhatIsLateAndWhatFailed(t *testing.T) {
	_, url := newFake(t)
	v := read(t, config(url, "", nil))
	is(t, "last", kpi(t, v, "last").Value, float64(ago(3*hour)*1000))
	is(t, "late", kpi(t, v, "late_count").Value, 2)
	is(t, "failed", kpi(t, v, "failed").Value, 1)
	is(t, "machines", kpi(t, v, "count").Value, 14)
	is(t, "used", kpi(t, v, "used").Value, (.88+4*.71+4.1*.44)/9.1*100)
	is(t, "dedup", kpi(t, v, "dedup").Value, 100.6/5.5)
	if v.Status.Tone != "warn" || len(v.Status.Facts) != 2 || v.Note != "v4.2.16" || v.Link != url {
		t.Errorf("foot: %+v %q %q", v.Status, v.Note, v.Link)
	}
	if len(v.Actions) != 0 {
		t.Errorf("verifying is off until asked for: %v", v.Actions)
	}
	old := v.Lists[0]
	if len(old.Items) != 3 || old.Items[0] != (services.ListItem{Label: "old-test", Value: 45}) || old.Items[1].Label != "mail" || old.Items[2].Label != "windows-11" {
		t.Errorf("days without a backup: %+v", old.Items)
	}
	if s := v.Lists[1]; s.Max != 100 || s.Items[0] != (services.ListItem{Label: "usb", Value: 88}) || s.Items[2].Label != "offsite" {
		t.Errorf("use of each datastore: %+v", s)
	}
	c := v.Charts[0]
	if len(c.Times) != 14 || time.UnixMilli(c.Times[13]).UTC() != noon {
		t.Errorf("the last bar is today's: %v", c.Times)
	}
	is(t, "good today", c.Series[0].Points[13], 11)
	is(t, "failed today", c.Series[1].Points[13], 1)
}

func TestHowLateIsLateIsTheOwners(t *testing.T) {
	_, url := newFake(t)
	for hours, want := range map[string]float64{"26": 3, "36": 2, "72": 2, "192": 2, "x": 2} {
		c := config(url, "", nil)
		c.Values["late"] = hours
		is(t, "after "+hours, kpi(t, read(t, c), "late_count").Value, want)
	}
}

func TestTheMachinesWithProblemsComeFirst(t *testing.T) {
	f, url := newFake(t)
	f.machines["main:"][3].verified = "failed"
	v := read(t, config(url, viewMachines, nil))
	if got := names(v.Rows[:5]); got != "windows-11/bad jellyfin/bad old-test/warn mail/warn web/ok" {
		t.Errorf("order: %s", got)
	}
	if n := v.Rows[1].Note; n.Text != k("verify_failed") {
		t.Errorf("a backup that did not pass its check: %+v", n)
	}
	n := v.Rows[0].Note
	if n.Text != k("failed_when") || n.Kind != services.KindSince {
		t.Errorf("a backup that failed: %+v", n)
	}
	is(t, "when it failed", n.Value, float64(ago(3*hour)*1000))
	web := v.Rows[4]
	if web.Before != "vm 100" || web.After != "" || len(web.Values) != 3 || web.Values[2].Text != k("verified") {
		t.Errorf("a row: %+v", web)
	}
	is(t, "size", web.Values[1].Value, 32*(1<<30))
	fine := kpi(t, v, "fine")
	is(t, "fine", fine.Value, 10)
	is(t, "of", fine.Of, 14)
	host := v.Rows[slices.IndexFunc(v.Rows, func(r services.Row) bool { return r.Name == "pve-01" })]
	if host.Before != "host" {
		t.Errorf("one without a name is its number, once: %+v", host)
	}

	v = read(t, config(url, viewMachines, map[string]bool{"row_first": false, "row_size": false, "row_last": false, "row_count": true}))
	if v.Rows[0].Name != "web" || len(v.Rows[0].Values) != 2 {
		t.Errorf("in their order, with what was chosen: %+v", v.Rows[0])
	}
	is(t, "copies", v.Rows[0].Values[1].Value, 7)
}

func TestTheMachinesAreHiddenNamedAndOrdered(t *testing.T) {
	_, url := newFake(t)
	c := config(url, viewMachines, map[string]bool{"row_first": false})
	c.Values["machines"] = `{"hidden":["main::ct/900","main::vm/100"],"names":{"main::ct/112":"The mail"},"order":["main::vm/106","main::ct/112"]}`
	v := read(t, c)
	if got := names(v.Rows[:3]); got != "immich/ok The mail/warn nextcloud/ok" || len(v.Rows) != 12 {
		t.Errorf("%d: %s", len(v.Rows), got)
	}
	is(t, "of", kpi(t, v, "fine").Of, 12)
	c.Values["machines"] = "{not json"
	if v := read(t, c); len(v.Rows) != 14 {
		t.Errorf("a choice that cannot be read hides nothing: %d", len(v.Rows))
	}
}

func TestAFailedBackupIsNobodysWhenTwoCouldOwnIt(t *testing.T) {
	f, url := newFake(t)
	f.spaces["main"] = []string{"", "lab", "lab/deep"}
	f.machines["main:lab"] = []copied{{"vm", "120", "other", 3 * hour, 1, "ok"}}
	f.machines["main:lab/deep"] = []copied{{"ct", "1", "small", hour, 1, "ok"}}
	c := config(url, viewMachines, nil)
	for _, r := range read(t, c).Rows {
		if r.Tone == "bad" {
			t.Errorf("the server did not say whose it was: %+v", r)
		}
	}
	// Choosing one of the two namespaces does not make it known.
	for ns, want := range map[string]string{"lab": "small/ok other/ok", "lab/deep": "small/ok", "nowhere": ""} {
		c.Values["ns"] = ns
		if got := names(read(t, c).Rows); got != want {
			t.Errorf("%s: %s", ns, got)
		}
	}
	c.Values["ns"] = rootNamespace
	if v := read(t, c); len(v.Rows) != 14 || strings.Contains(names(v.Rows), "bad") {
		t.Errorf("the root alone: %s", names(v.Rows))
	}
	c.Values["ns"], c.Values["store"] = "", "offsite"
	v := read(t, c)
	if v.Rows == nil || len(v.Rows) != 0 || v.Status.Text != k("no_backups") || v.Status.Tone != "ok" {
		t.Errorf("a datastore with nothing: %+v", v)
	}
	if v.KPIs[1].Value != nil {
		t.Errorf("there is no last backup: %v", *v.KPIs[1].Value)
	}
}

func TestTheSpaceIsCountedOnce(t *testing.T) {
	f, url := newFake(t)
	v := read(t, config(url, viewStores, nil))
	const tb = 1 << 40
	is(t, "used", kpi(t, v, "space_used").Value, (.88+4*.71+4.1*.44)*tb)
	is(t, "full in", kpi(t, v, "space_full").Value, float64(noon.Unix()+214*86400)*1000)
	if s := v.Status; s.Tone != "warn" || len(s.Facts) != 1 || s.Facts[0].Label != "usb" || s.Facts[0].Kind != services.KindPercent {
		t.Errorf("foot: %+v", s)
	}
	if r := v.Table.Rows; len(r) != 3 || r[0].Label != "usb" || r[1].Label != "main" || len(r[0].Values) != len(v.Table.Columns) || len(v.Table.Kinds) != len(v.Table.Columns) {
		t.Errorf("table: %+v", v.Table)
	}
	c := v.Charts[0]
	if len(c.Series) != 3 || len(c.Times) != 120 || len(c.Series[0].Points) != 120 || c.Series[0].Label != "usb" {
		t.Errorf("chart: %d lines of %d", len(c.Series), len(c.Times))
	}
	is(t, "runs", services.Num(float64(v.Runs.Total)), 29)
	if v.Runs.Failed != 1 || v.Runs.Marks[17] || len(v.Runs.Marks) != 29 {
		t.Errorf("the oldest first: %+v", v.Runs)
	}

	// Two on the same disk each tell the whole of it.
	f.mu.Lock()
	f.stores[2]["total"], f.stores[2]["avail"], f.stores[2]["used"] = f.stores[1]["total"], f.stores[1]["avail"], f.stores[1]["used"]
	f.stores[0]["estimated-full-date"], f.stores[1]["estimated-full-date"], f.stores[2]["estimated-full-date"] = 5, 0, nil
	f.mu.Unlock()
	v = read(t, config(url, viewStores, nil))
	// One reading is not a line.
	one := make([]any, 1440)
	one[1439] = .5
	f.mu.Lock()
	for _, s := range f.stores {
		s["history"] = one
	}
	f.mu.Unlock()
	if v := read(t, config(url, viewStores, nil)); v.Charts != nil {
		t.Errorf("a chart with nothing to see in it: %+v", v.Charts)
	}
	is(t, "used, once", kpi(t, v, "space_used").Value, (.88+4*.71)*tb)
	if x := kpi(t, v, "space_full").Value; x != nil {
		t.Errorf("one that does not grow is never full: %v", *x)
	}
}

func TestTheTasksSayWhatFailedAndWhatRuns(t *testing.T) {
	_, url := newFake(t)
	v := read(t, config(url, viewTasks, nil))
	if r := v.Rows[0]; r.Tone != "bad" || r.After != "vm 120" || r.Label != k("task_backup") || r.Note.Text != k("failed_when") {
		t.Errorf("what failed first: %+v", r)
	}
	if r := v.Rows[1]; r.Label != k("verification") || r.After != "main" || r.Values[0].Text != labelRunning {
		t.Errorf("then what runs: %+v", r)
	}
	is(t, "running for", v.Rows[1].Values[1].Value, 720)
	is(t, "24 h", kpi(t, v, "day").Value, 17)
	is(t, "failed", kpi(t, v, "failed").Value, 1)
	is(t, "running", kpi(t, v, "running").Value, 1)
	is(t, "next, of the widget's own", kpi(t, v, "next").Value, float64(noon.Unix()+7200)*1000)
	var sync, warned bool
	for _, r := range v.Rows {
		sync = sync || (r.Label == k("task_sync") && r.After == "offsite")
		warned = warned || (r.Tone == "warn" && r.After == "offsite")
		if r.Label == "" || r.Label == k("") {
			t.Errorf("a task that is not about backups: %+v", r)
		}
	}
	if !sync || !warned {
		t.Errorf("a sync goes with where it leaves the copies (%v), warnings are amber (%v)", sync, warned)
	}

	v = read(t, config(url, viewTasks, map[string]bool{"task_backup": false, "task_failed": true}))
	if len(v.Rows) != 0 {
		t.Errorf("only failed ones, and no backups: %+v", v.Rows)
	}
	is(t, "the figures are of everything", kpi(t, v, "failed").Value, 1)
}

func TestTheServer(t *testing.T) {
	f, url := newFake(t)
	v := read(t, config(url, viewServer, nil))
	is(t, "cpu", kpi(t, v, "cpu").Value, 12)
	is(t, "ram", kpi(t, v, "ram").Value, 38)
	is(t, "disk", kpi(t, v, "disk").Value, 27)
	is(t, "uptime", kpi(t, v, "uptime").Value, 41*86400)
	if v.Status.Facts[0] != (services.Fact{Label: k("updates"), Value: 3}) {
		t.Errorf("foot: %+v", v.Status)
	}
	c := v.Charts[0]
	if len(c.Times) != 48 || c.Series[0].Points[0] == nil || !slices.Contains(c.Series[0].Points, nil) {
		t.Errorf("48 half hours, with a gap where nobody read: %+v", c.Series[0].Points)
	}
	for _, p := range f.asked {
		if strings.Contains(p, "disks") {
			t.Error("the disks are only opened when their wear is asked for")
		}
	}
	v = read(t, config(url, viewServer, map[string]bool{"wear": true}))
	if l := v.Lists[0]; len(l.Items) != 2 || l.Items[0] != (services.ListItem{Label: "nvme0n1", Value: 14}) {
		t.Errorf("wear is what is gone, not what is left: %+v", l.Items)
	}
}

// What a token may not see is said, and never drawn as a zero.
func TestWhatATokenMayNotSeeIsSaid(t *testing.T) {
	f, url := newFake(t)
	f.perms = m{"/datastore": m{"Datastore.Audit": true}}
	f.deny["/nodes/localhost/status"] = true
	for view, text := range map[string]string{viewSummary: "no_tasks", viewMachines: "no_tasks", viewTasks: "no_tasks", viewServer: "no_server"} {
		v := read(t, config(url, view, map[string]bool{"status": false}))
		if v.Status.Tone != "warn" || v.Status.Text != k(text) {
			t.Errorf("%s: %+v", view, v.Status)
		}
		for _, x := range v.KPIs {
			if x.Key == "failed" && x.Value != nil {
				t.Errorf("%s: nobody knows how many failed, and it says %v", view, *x.Value)
			}
		}
		if view == viewSummary && v.Charts != nil {
			t.Error("days nobody could count are not drawn as quiet ones")
		}
	}

	f.mu.Lock()
	f.stores = []m{{"store": "main", "mount-status": "nonremovable"}}
	f.mu.Unlock()
	if v := read(t, config(url, viewStores, nil)); v.Status.Text != k("no_space") || kpi(t, v, "space_used").Value != nil {
		t.Errorf("a token for one namespace: %+v", v.Status)
	}
	f.mu.Lock()
	f.stores = []m{}
	f.mu.Unlock()
	if v := read(t, config(url, "", nil)); v.Status.Text != k("no_stores") {
		t.Errorf("a token that sees nothing: %+v", v.Status)
	}
}

func TestADatastoreThatIsAwayDoesNotTakeTheRestWithIt(t *testing.T) {
	f, url := newFake(t)
	f.stores[0] = m{"store": "usb", "mount-status": "notmounted"}
	f.deny["/admin/datastore/offsite/namespace"] = true
	for _, view := range []string{viewSummary, viewMachines, viewStores} {
		if v := read(t, config(url, view, nil)); v.Status.Tone != "warn" || v.Status.Text != k("store_away") || len(v.KPIs) == 0 {
			t.Errorf("%s: %+v", view, v.Status)
		}
	}
	for _, p := range f.asked {
		if strings.Contains(p, "/usb/") {
			t.Errorf("a datastore that is not there is not asked: %s", p)
		}
	}
}

func TestWhyItCannotBeRead(t *testing.T) {
	f, url := newFake(t)
	for name, x := range map[string]struct {
		token, secret string
		status        int
		want          error
	}{
		"nothing typed":     {"", "", 0, services.ErrAuthRequired},
		"no secret":         {"lb@pbs!read", "", 0, services.ErrAuthRequired},
		"a user, no token":  {"lb@pbs", "s3cret", 0, services.ErrAuthRejected},
		"a broken header":   {"lb@pbs!read\nX: y", "s3cret", 0, services.ErrAuthRejected},
		"another secret":    {"lb@pbs!read", "no", 0, services.ErrAuthRejected},
		"a server in pain":  {"lb@pbs!read", "s3cret", 502, services.ErrUnreachable},
		"some other server": {"lb@pbs!read", "s3cret", 404, services.ErrUnsupported},
	} {
		f.mu.Lock()
		f.status = x.status
		f.mu.Unlock()
		c := config(url, "", nil)
		c.Values["token"], c.Secrets["secret"] = x.token, x.secret
		if _, err := (adapter{}).Read(context.Background(), c); !errors.Is(err, x.want) {
			t.Errorf("%s: %v, want %v", name, err, x.want)
		}
	}
}

func TestVerifyingAsksOnlyWhereItMay(t *testing.T) {
	f, url := newFake(t)
	c := config(url, "", map[string]bool{"act_verify": true})
	c.Values["store"], c.Values["ns"] = "main", "lab"
	if v := read(t, c); !slices.Equal(v.Actions, []string{"verify"}) {
		t.Errorf("the button: %v", v.Actions)
	}
	if err := (adapter{}).Act(context.Background(), c, "verify", ""); err != nil {
		t.Fatal(err)
	}
	if want := []string{`/admin/datastore/main/verify {"ignore-verified":true,"ns":"lab","outdated-after":30}`}; !slices.Equal(f.posted, want) {
		t.Errorf("asked %v", f.posted)
	}
	f.perms = m{"/": m{"Datastore.Audit": true, "Sys.Audit": true}}
	if v := read(t, c); len(v.Actions) != 0 {
		t.Errorf("a token that only reads has no button: %v", v.Actions)
	}
	if err := (adapter{}).Act(context.Background(), c, "verify", ""); !errors.Is(err, services.ErrReadOnly) || len(f.posted) != 1 {
		t.Errorf("nor may it be pressed: %v", err)
	}
}

func TestWhatThereIsToChooseFrom(t *testing.T) {
	f, url := newFake(t)
	f.spaces["main"] = []string{"lab", ""}
	f.machines["main:lab"] = []copied{{"vm", "7", "seven", hour, 1, "ok"}}
	c := config(url, viewTasks, nil)
	got, err := services.Choices(context.Background(), adapter{}, c)
	if err != nil {
		t.Fatal(err)
	}
	if s := got["store"]; len(s) != 3 || s[0].Value != "main" || s[2].Value != "usb" {
		t.Errorf("datastores: %+v", s)
	}
	if n := got["ns"]; len(n) != 2 || n[0].Value != rootNamespace || n[1].Value != "lab" {
		t.Errorf("namespaces: %+v", n)
	}
	if x := got["machines"]; len(x) != 15 || x[0] != (services.Choice{Value: "main:lab:vm/7", Label: "seven", Note: "vm 7 · lab"}) {
		t.Errorf("machines: %+v", x)
	}
	// The other datastores are still there to change to.
	c.Values["store"] = "offsite"
	got, err = services.Choices(context.Background(), adapter{}, c)
	if err != nil || len(got["store"]) != 3 || len(got["machines"]) != 0 {
		t.Errorf("of one datastore: %+v %v", got, err)
	}
}

func TestADayTheTasksDoNotReachIsUnknown(t *testing.T) {
	from := day(noon).AddDate(0, 0, 1-days)
	c := perDay(tasks{seen: true, whole: float64(from.AddDate(0, 0, 2).Unix() + 1)}, from)
	if c.Series[0].Points[2] != nil || c.Series[0].Points[3] == nil {
		t.Errorf("a day cut short is not a quiet one: %v", c.Series[0].Points)
	}
}

func TestPermissionsReachDown(t *testing.T) {
	p := permissions{"/datastore": {"Datastore.Audit": true}, "/datastore/main": {"Datastore.Verify": false}, "/system": {"Sys.Audit": false}}
	for _, x := range []struct {
		path, privilege string
		want            bool
	}{
		{"/datastore/main", "Datastore.Audit", true}, {"/datastore/main", "Datastore.Verify", true},
		// Held there and not under it.
		{"/datastore/main/lab", "Datastore.Verify", false}, {"/system/tasks", "Sys.Audit", false}, {"/", "Sys.Audit", false},
	} {
		if got := p.may(x.path, x.privilege); got != x.want {
			t.Errorf("%s on %s: %v", x.privilege, x.path, got)
		}
	}
}

func TestEveryTextIsInEveryLanguage(t *testing.T) {
	f, url := newFake(t)
	f.machines["main:"][4].verified = "failed"
	var views []services.View
	for _, view := range []string{viewSummary, viewMachines, viewStores, viewTasks, viewServer} {
		show := map[string]bool{}
		for _, o := range (adapter{}).Schema().Options {
			show[o.Key] = o.Key != "task_failed"
		}
		v := read(t, config(url, view, show))
		// The names of the server's own things are nobody's to translate.
		v.Status.Facts = slices.DeleteFunc(v.Status.Facts, func(x services.Fact) bool { return x.Kind == services.KindPercent })
		if v.Table != nil {
			v.Table.Rows = nil
		}
		for i := range v.Charts {
			if v.Charts[i].Key == "space_chart" {
				v.Charts[i].Series = nil
			}
		}
		views = append(views, v)
	}
	keys := servicetest.Keys(adapter{}.Schema(), views...)
	for _, text := range []string{"no_backups", "no_stores", "no_tasks", "no_server", "no_space", "store_away", "stores_fine", "tasks_fine", "all_fine", "disk_failed", "root"} {
		keys = append(keys, k(text))
	}
	servicetest.CheckLocales(t, "../../../../web/public/locales", keys)
}
