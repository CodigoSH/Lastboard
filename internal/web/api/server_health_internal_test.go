package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
)

func num(p *float64) float64 {
	if p == nil {
		return -1
	}
	return *p
}

func TestOutwardTrafficIsCountedOnce(t *testing.T) {
	routes := `Iface	Destination	Gateway 	Flags	RefCnt	Use	Metric	Mask		MTU	Window	IRTT
vmbr0	00000000	0101A8C0	0003	0	0	0	00000000	0	0	0
vmbr0	0001A8C0	00000000	0001	0	0	0	00FFFFFF	0	0	0
docker0	000011AC	00000000	0001	0	0	0	0000FFFF	0	0	0
`
	dev := `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 900 1 0 0 0 0 0 0 900 1 0 0 0 0 0 0
  eno1: 5000 1 0 0 0 0 0 0 700 1 0 0 0 0 0 0
 vmbr0:4000 1 0 0 0 0 0 0 600 1 0 0 0 0 0 0
docker0: 10 1 0 0 0 0 0 0 10 1 0 0 0 0 0 0
`
	rx, tx, ok := trafficOf(dev, outwardInterfaces(routes))
	if !ok || rx != 4000 || tx != 600 {
		t.Errorf("%d %d %v", rx, tx, ok)
	}
	if _, _, ok := trafficOf(dev, outwardInterfaces("")); ok {
		t.Error("traffic with no way out")
	}
}

func TestTheRateOfTraffic(t *testing.T) {
	var m netMeter
	at := time.Unix(1000, 0)
	if in, _ := m.step(at, 100, 100); in != nil {
		t.Error("a rate from one reading")
	}
	in, out := m.step(at.Add(2*time.Second), 2100, 600)
	if num(in) != 1000 || num(out) != 250 {
		t.Errorf("%v %v", num(in), num(out))
	}
	if in, _ := m.step(at.Add(time.Minute), 9000, 900); in != nil {
		t.Error("a rate over a pause")
	}
	if in, _ := m.step(at.Add(61*time.Second), 50, 950); in != nil {
		t.Error("a rate from a counter that went back")
	}
	// The history's meter reads a minute as one stretch, and keeps saying so.
	long := netMeter{span: 2 * time.Minute}
	long.step(at, 0, 0)
	if in, _ := long.step(at.Add(time.Minute), 6000, 0); num(in) != 100 {
		t.Errorf("a minute: %v", num(in))
	}
	if in, _ := long.step(at.Add(2*time.Minute), 12000, 0); num(in) != 100 {
		t.Errorf("the next minute: %v", num(in))
	}
	if in, _ := long.step(at.Add(5*time.Minute), 18000, 0); in != nil {
		t.Error("a rate over three minutes")
	}
}

func TestProcessesAddUpByProgram(t *testing.T) {
	p, ok := parseProcess("42 (tmux: (srv) x) S 1 42 42 0 -1 4194304 9 0 0 0 30 12 0 0 20 0 1 0 55 1 1")
	if !ok || p.name != "tmux: (srv) x" || p.ticks != 42 {
		t.Errorf("%+v %v", p, ok)
	}
	for _, kernel := range []string{"2 (kthreadd) S 0 0 0 0 -1 1 0 0 0 0 5 5 0 0 20 0 1 0 1 0 0", "77 (kworker/0:1) I 2 0 0 0 -1 1 0 0 0 0 5 5 0 0 20 0 1 0 1 0 0", "7 (cut", ""} {
		if _, ok := parseProcess(kernel); ok {
			t.Errorf("read %q", kernel)
		}
	}

	a := processSnapshot{total: 1000, by: map[int]process{1: {"db", 100}, 2: {"db", 50}, 3: {"gone", 9}, 4: {"old", 90}}}
	b := processSnapshot{total: 2000, by: map[int]process{1: {"db", 200}, 2: {"db", 110}, 4: {"new", 100}, 5: {"idle", 0}, 6: {"idle", 0}}}
	top := topProcesses(processUse(a, b))
	if len(top) != 2 || top[0] != (ProcessUse{"db", 16}) || top[1] != (ProcessUse{"new", 10}) {
		t.Errorf("%+v", top)
	}
	if len(processUse(b, a)) != 0 {
		t.Error("a use of no time at all")
	}
	many := map[string]float64{}
	for _, n := range strings.Split("abcdefghijkl", "") {
		many[n] = 1
	}
	if got := topProcesses(many); len(got) != processesShown || got[0].Name != "a" {
		t.Errorf("%+v", got)
	}
}

func TestThisMachineIsRead(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("reads /proc")
	}
	s := HostStats()
	if num(s.Disk) <= 0 || num(s.Disk) > 100 || num(s.Load) < 0 || s.Uptime <= 0 {
		t.Errorf("disk %v, load %v, uptime %d", num(s.Disk), num(s.Load), s.Uptime)
	}
	if contained() != (s.Host == "") {
		t.Errorf("contained %v, host %q", contained(), s.Host)
	}
	if snap, err := readProcesses(); err != nil || len(snap.by) == 0 {
		t.Errorf("%d processes, %v", len(snap.by), err)
	}
}

// The answers are the samples of Glances' own documentation, for versions 3 and 4.
func TestGlancesOtherReadings(t *testing.T) {
	disk := func(s string) float64 { return num(parseGlancesDisk([]byte(s))) }
	if v := disk(`[{"mnt_point":"/zsfpool","percent":25.4,"size":9e12},{"mnt_point":"/","percent":84.7,"size":243334156288}]`); v != 84.7 {
		t.Errorf("disk: %v", v)
	}
	if v := disk(`[{"mnt_point":"/etc/hosts","percent":3,"size":10},{"mnt_point":"/data","percent":40,"size":20},{"mnt_point":"/x"}]`); v != 40 {
		t.Errorf("the largest: %v", v)
	}
	if disk(`[]`) != -1 || disk(`{}`) != -1 {
		t.Error("a disk out of nothing")
	}
	if load, loads := parseGlancesLoad([]byte(`{"cpucore": 4, "min1": 3.265625, "min15": 1.38, "min5": 2.57}`)); num(load) != 3.265625 || fmt.Sprint(loads) != "[3.265625 2.57 1.38]" {
		t.Errorf("load: %v %v", num(load), loads)
	}
	if _, loads := parseGlancesLoad([]byte(`{"min1": 3}`)); loads != nil {
		t.Errorf("three loads out of one: %v", loads)
	}
	for name, body := range map[string]string{
		"4, with rates": `[{"interface_name":"eth0","bytes_recv":9,"bytes_sent":9,"bytes_recv_rate_per_sec":3000,"bytes_sent_rate_per_sec":500,"time_since_update":2},{"interface_name":"br-40875d2e2716","bytes_recv_rate_per_sec":7,"bytes_sent_rate_per_sec":7}]`,
		"4":             `[{"interface_name":"eth0","bytes_recv":6000,"bytes_sent":1000,"time_since_update":2},{"interface_name":"lo","bytes_recv":9,"bytes_sent":9,"time_since_update":2}]`,
		"3":             `[{"interface_name":"wlp2s0","rx":1500,"tx":250,"time_since_update":0.5},{"interface_name":"veth1","rx":9,"tx":9,"time_since_update":1}]`,
	} {
		if in, out := parseGlancesNetwork([]byte(body)); num(in) != 3000 || num(out) != 500 {
			t.Errorf("network %s: %v %v", name, num(in), num(out))
		}
	}
	if in, _ := parseGlancesNetwork([]byte(`[{"interface_name":"eth0","rx":1,"tx":1,"time_since_update":0}]`)); in != nil {
		t.Error("a rate over no time")
	}
	for s, want := range map[string]int64{`"19 days, 5:41:56"`: 19*86400 + 5*3600 + 41*60 + 56, `"1 day, 0:00:01"`: 86401, `"5:41:56"`: 20516, `"soon"`: 0, `"x, 1:00:00"`: 0, `{}`: 0} {
		if got := parseGlancesUptime([]byte(s)); got != want {
			t.Errorf("uptime %s: %d, want %d", s, got, want)
		}
	}
	top := parseGlancesProcesses([]byte(`[{"name":"code","cpu_percent":40},{"name":"code","cpu_percent":8},{"name":"x","cpu_percent":null},{"name":"y","cpu_percent":12}]`), 4)
	if len(top) != 2 || top[0] != (ProcessUse{"code", 12}) || top[1] != (ProcessUse{"y", 3}) {
		t.Errorf("processes: %+v", top)
	}
	if parseGlancesProcesses([]byte(`[{"name":"code","cpu_percent":40}]`), 0) != nil {
		t.Error("a share of no processors")
	}
}

// The names of the charts and their units are those of Netdata's collectors.
func TestNetdataOtherReadings(t *testing.T) {
	s, ok := parseNetdataAllmetrics([]byte(`{
		"system.cpu": {"dimensions": {"idle": {"value": 90}}},
		"disk_space./": {"dimensions": {"avail": {"value": 25}, "used": {"value": 75}, "reserved_for_root": {"value": 5}}},
		"system.load": {"dimensions": {"load1": {"value": 0.84}}},
		"system.net": {"dimensions": {"InOctets": {"name": "received", "value": 80}, "OutOctets": {"name": "sent", "value": -8}}},
		"system.uptime": {"dimensions": {"uptime": {"value": 3600.5}}}}`), remoteWant{})
	if !ok || num(s.Disk) != 75 || num(s.Load) != 0.84 || num(s.NetRx) != 10000 || num(s.NetTx) != 1000 || s.Uptime != 3600 {
		t.Errorf("%v: %v %v %v %v %v", ok, num(s.Disk), num(s.Load), num(s.NetRx), num(s.NetTx), s.Uptime)
	}
	if s, _ := parseNetdataAllmetrics([]byte(`{"system.cpu": {"dimensions": {"idle": {"value": 90}}}}`), remoteWant{cores: true, disks: true}); s.Disk != nil || s.Load != nil || s.NetRx != nil || s.Uptime != 0 {
		t.Errorf("readings nobody gave: %+v", s)
	}
}

func TestGlancesIsAskedOnlyWhatIsShown(t *testing.T) {
	asked := make(chan string, 20)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked <- strings.TrimPrefix(r.URL.Path, "/api/4/")
		switch r.URL.Path {
		case "/api/4/quicklook":
			w.Write([]byte(`{"cpu":5,"mem":6,"percpu":[{},{}]}`))
		case "/api/4/load":
			w.Write([]byte(`{"min1":0.5}`))
		case "/api/4/processlist/top/30":
			w.Write([]byte(`[{"name":"a","cpu_percent":50}]`))
		default:
			w.WriteHeader(404)
		}
	}))
	defer srv.Close()
	c := remoteConfig{Source: remoteGlances, URL: srv.URL}
	if _, err := readRemote(context.Background(), c, "", remoteWant{}); err != nil || len(asked) != 2 {
		t.Errorf("%v, %d requests", err, len(asked))
	}
	// Another widget that shows more is not answered with what the first one read.
	s, err := readRemote(context.Background(), c, "", parseWant("load,processes,disk,nothing"))
	if err != nil || len(asked) != 7 || num(s.Load) != 0.5 || s.Disk != nil || len(s.Processes) != 1 || s.Processes[0].CPU != 25 {
		t.Errorf("%v, %d requests, %+v", err, len(asked), s)
	}
}

func TestHealthHistoryKeepsAnHour(t *testing.T) {
	db, err := database.InitDB(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var asked, code atomic.Int32
	code.Store(200)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		w.WriteHeader(int(code.Load()))
		w.Write([]byte(`{"c": 12, "m": 34}`))
	}))
	defer srv.Close()
	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := db.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	boss := exec(`INSERT INTO users (username, password, role) VALUES ('boss', 'x', 'admin')`)
	member := exec(`INSERT INTO users (username, password) VALUES ('member', 'x')`)
	grant := func(g access.Grants) {
		exec(`INSERT OR REPLACE INTO user_access (user_id, grants) VALUES (?, ?)`, member, access.Encode(g))
	}
	content := func(path, more string) string {
		return `{"widgetId":"telemetry","source":"custom","url":"` + srv.URL + path + `","cpu_path":"c","ram_path":"m"` + more + `}`
	}
	widget := func(owner int64, h int, content string) int64 {
		return exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'widget', 0, 0, 3, ?, ?)`, owner, h, content)
	}
	id := widget(boss, 2, content("/a", ""))
	widget(boss, 2, content("/a", "")) // The same server twice is asked once.
	widget(boss, 1, content("/row", ""))
	widget(boss, 2, content("/off", `,"show":{"history":false}`))
	widget(boss, 2, `{"widgetId":"telemetry"}`)
	widget(member, 2, content("/member", ""))
	grant(access.Grants{NetworkLocal: true})

	ctx := context.Background()
	h := NewHealthHistory(db.DB)
	ask := askOf(ctx, remoteConfig{Source: "custom", URL: srv.URL + "/a", CPUPath: "c", RAMPath: "m"}, "", remoteWant{})
	// The line is kept under what the widget is, and read with its network.
	read := ask
	read.want = remoteWant{net: true}
	now := time.Now()
	h.take(ctx, now.Add(-61*time.Minute))
	h.take(ctx, now.Add(-59*time.Minute))
	remoteCache.Put(read, RemoteStats{}, errRemoteUnreachable)
	h.take(ctx, now.Add(-58*time.Minute))
	if asked.Load() != 1 {
		t.Errorf("asked %d times", asked.Load())
	}
	remoteCache.Put(read, RemoteStats{CPU: pct(50), NetRx: round1(1500), NetTx: round1(20)}, nil)
	h.take(ctx, now)
	line := h.line(ask)
	if len(line) != 3 || num(line[0].cpu) != 12 || num(line[0].ram) != 34 || line[0].temp != nil || line[1].cpu != nil || num(line[2].cpu) != 50 || num(line[2].rx) != 1500 || num(line[2].tx) != 20 || line[0].rx != nil {
		t.Fatalf("%+v", line)
	}
	if runtime.GOOS == "linux" {
		if host := h.line(thisHost); len(host) != 3 || num(host[0].ram) <= 0 {
			t.Errorf("this machine: %+v", host)
		}
	}
	b, _ := json.Marshal(line[0])
	var p []any
	if json.Unmarshal(b, &p) != nil || len(p) != 6 || p[1] != 12.0 || p[3] != nil || p[4] != nil {
		t.Errorf("as JSON: %s", b)
	}
	if b, _ := json.Marshal(line[2]); !strings.HasSuffix(string(b), ",null,1500,20]") {
		t.Errorf("the network as JSON: %s", b)
	}

	// The widget gets its line when it asks for it, also while the server is down.
	remote := NewRemoteStatsHandler(db.DB)
	remote.History = h
	get := func(query string) string {
		req := httptest.NewRequest("GET", "/?"+query, nil)
		rec := httptest.NewRecorder()
		remote.reply(rec, ask.config, "", req)
		return rec.Body.String()
	}
	remoteCache.Put(ask, RemoteStats{}, errRemoteUnreachable)
	if got := get("history=1"); !strings.Contains(got, `"ok":false`) || !strings.Contains(got, `"history":[[`) {
		t.Error(got)
	}
	if got := get(""); strings.Contains(got, "history") {
		t.Error(got)
	}

	// With the permission, and only with the reach, of its owner.
	grant(access.Grants{WidgetRemoteStats: true})
	before := asked.Load()
	h.take(ctx, now)
	if asked.Load() != before {
		t.Error("an account kept to the internet reached the local network")
	}
	grant(access.Grants{WidgetRemoteStats: true, NetworkLocal: true})
	remoteCache.Put(read, RemoteStats{}, nil)
	h.take(ctx, now)
	if asked.Load() != before+1 {
		t.Error("the member's server was not read")
	}

	// Nobody draws it any more.
	exec(`UPDATE items SET content = ? WHERE user_id = ?`, `{"widgetId":"telemetry"}`, boss)
	h.take(ctx, now)
	if len(h.line(ask)) != 0 || id == 0 {
		t.Error("a line nobody draws is kept")
	}
}
