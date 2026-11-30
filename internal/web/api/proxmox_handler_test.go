package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

/*
A hypervisor that is not there.

The client is tested on its own (proxmox_client_test.go). What is tested here
is everything between the browser and that client: who may read the address,
who may stop a machine, and what the stored secret does when the form is saved
again without it — which is the moment a credential is most easily lost.
*/

type fakeProxmox struct {
	*httptest.Server
	mu sync.Mutex
	// Every path asked for, in order, so a test can say what the handler did
	// rather than infer it from the answer.
	seen []string
	// The Authorization header of the last request: the only way to tell
	// whether the stored secret was really used.
	auth      string
	powerMgmt bool
	// The query of the last task listing, to see what was asked of the host.
	query string
	// noSyslog answers the journal as a token without Sys.Syslog: 403.
	noSyslog bool
}

func newFakeProxmox(t *testing.T) *fakeProxmox {
	t.Helper()
	f := &fakeProxmox{powerMgmt: true}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.seen = append(f.seen, r.Method+" "+r.URL.Path)
		f.auth = r.Header.Get("Authorization")
		power := f.powerMgmt
		f.mu.Unlock()

		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.URL.Path == "/api2/json/cluster/resources":
			// One node, one running container, one stopped VM, one template
			// that must not appear, and one storage.
			w.Write([]byte(`{"data":[
				{"type":"node","node":"kprox","status":"online","cpu":0.12,"mem":8589934592,"maxmem":34359738368,"disk":50,"maxdisk":100,"maxcpu":16,"uptime":3600},
				{"type":"lxc","vmid":106,"name":"plex","node":"kprox","status":"running","cpu":0.5,"mem":1073741824,"maxmem":4294967296,"disk":2147483648,"maxdisk":8589934592,"uptime":60},
				{"type":"qemu","vmid":200,"name":"win","node":"kprox","status":"stopped","cpu":0,"mem":0,"maxmem":8589934592},
				{"type":"qemu","vmid":900,"name":"debian-template","node":"kprox","status":"stopped","template":1},
				{"type":"storage","storage":"tank","node":"kprox","plugintype":"zfspool","disk":30,"maxdisk":100,"shared":1}
			]}`))
		case r.URL.Path == "/api2/json/access/permissions":
			if power {
				w.Write([]byte(`{"data":{"/":{"VM.Audit":1,"VM.PowerMgmt":1}}}`))
			} else {
				w.Write([]byte(`{"data":{"/":{"VM.Audit":1}}}`))
			}
		case r.URL.Path == "/api2/json/nodes/kprox/journal":
			f.mu.Lock()
			f.query = r.URL.RawQuery
			deny := f.noSyslog
			f.mu.Unlock()
			if deny {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			w.Write([]byte(`{"data":["-- cursor: s=abc;i=1","Oct 26 18:00:01 kprox pvedaemon[1234]: <root@pam> starting task","Oct 26 18:00:02 kprox kernel: \u001b[1mvmbr0\u001b[0m: port 2 entered forwarding state","-- cursor: s=abc;i=3"]}`))
		case r.URL.Path == "/api2/json/nodes/kprox/tasks":
			f.mu.Lock()
			f.query = r.URL.RawQuery
			f.mu.Unlock()
			// Out of order, one of each state, one whose id names another node
			// (and must not be listed), and one whose id carries an escaped colon.
			w.Write([]byte(`{"data":[
				{"upid":"UPID:kprox:0000A1B2:00C0FFEE:6717A8B0:vzdump:106:root@pam:","type":"vzdump","id":"106","user":"root@pam","status":"OK","starttime":1729570992,"endtime":1729571100},
				{"upid":"UPID:kprox:0000A1B3:00C0FFEF:6717B000:qmstart:200:a@pve!b:","type":"qmstart","id":"200","user":"a@pve!b","starttime":1729572864},
				{"upid":"UPID:kprox:0000A1B4:00C0FFF0:6717A000:vzdump:107:root@pam:","type":"vzdump","id":"107","user":"root@pam","status":"\u001b[31mcommand 'vzdump' failed\u001b[0m: exit code 2","starttime":1729568768,"endtime":1729568800},
				{"upid":"UPID:kprox:0000A1B5:00C0FFF1:67179000:aptupdate::root@pam:","type":"aptupdate","id":"","user":"root@pam","status":"WARNINGS: 1","starttime":1729564672,"endtime":1729564700},
				{"upid":"UPID:other:0000A1B6:00C0FFF2:67179001:vzdump:1:root@pam:","type":"vzdump","id":"1","user":"root@pam","status":"OK","starttime":1729564673,"endtime":1729564700},
				{"upid":"UPID:kprox:0000A1B7:00C0FFF3:67178000:imgcopy:local\\x3a100:root@pam:","type":"imgcopy","id":"local:100","user":"root@pam","status":"OK","starttime":1729560576,"endtime":1729560600}
			]}`))
		case strings.HasPrefix(r.URL.Path, "/api2/json/nodes/kprox/tasks/") && strings.HasSuffix(r.URL.Path, "/log"):
			w.Write([]byte(`{"data":[{"n":1,"t":"INFO: starting new backup job"},{"n":2,"t":"INFO: \u001b[1mcreating\u001b[0m archive\r"},{"n":3,"t":"TASK OK"}]}`))
		case strings.HasPrefix(r.URL.Path, "/api2/json/nodes/kprox/tasks/") && strings.HasSuffix(r.URL.Path, "/status"):
			w.Write([]byte(`{"data":{"status":"running"}}`))
		case r.URL.Path == "/api2/json/nodes/kprox/lxc/106/interfaces":
			w.Write([]byte(`{"data":[{"name":"lo","hwaddr":"00:00:00:00:00:00","inet":"127.0.0.1/8"},{"name":"eth0","hwaddr":"bc:24:11:00:00:01","inet":"192.168.1.106/24","inet6":"fe80::be24:11ff:fe00:1/64"}]}`))
		case r.URL.Path == "/api2/json/nodes/kprox/qemu/107/agent/network-get-interfaces":
			w.Write([]byte(`{"data":{"result":[{"name":"lo","ip-addresses":[{"ip-address":"127.0.0.1","ip-address-type":"ipv4","prefix":8}]},{"name":"docker0","ip-addresses":[{"ip-address":"172.17.0.1","ip-address-type":"ipv4","prefix":16}]},{"name":"ens18","ip-addresses":[{"ip-address":"fe80::1","ip-address-type":"ipv6","prefix":64},{"ip-address":"10.0.0.107","ip-address-type":"ipv4","prefix":24}]}]}}`))
		case r.URL.Path == "/api2/json/nodes/kprox/qemu/108/agent/network-get-interfaces":
			// A guest whose agent is not running: Proxmox answers an error.
			w.WriteHeader(http.StatusInternalServerError)
		case r.URL.Path == "/api2/json/nodes/kprox/qemu/108/config":
			w.Write([]byte(`{"data":{"description":"Wiki VM\nlastboard.url: https://wiki.lan\n"}}`))
		case r.URL.Path == "/api2/json/nodes/kprox/lxc/106/config":
			w.Write([]byte(`{"data":{"description":"lastboard.url: javascript:alert(1)"}}`))
		case strings.HasSuffix(r.URL.Path, "/status"):
			w.Write([]byte(`{"data":{"uptime":7200,"loadavg":["0.50","0.40","0.30"],"cpuinfo":{"cores":8}}}`))
		default:
			w.Write([]byte(`{"data":null}`))
		}
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeProxmox) asked(path string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, s := range f.seen {
		if s == path {
			return true
		}
	}
	return false
}

func (f *fakeProxmox) lastAuth() string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.auth
}

func setupProxmoxServer(t *testing.T) (*httptest.Server, *database.DB, func()) {
	t.Helper()

	tmp, err := os.CreateTemp("", "lastboard_px_test_*.db")
	if err != nil {
		t.Fatalf("temp file: %v", err)
	}
	tmp.Close()

	db, err := database.InitDB(tmp.Name())
	if err != nil {
		t.Fatalf("InitDB: %v", err)
	}

	mux := http.NewServeMux()
	protect := middleware.AuthRequired(db.DB, testSecret)
	authHandler := api.NewAuthHandler(db.DB, testSecret)
	px := api.NewProxmoxHandler(db.DB)

	mux.Handle("POST /api/login", http.HandlerFunc(authHandler.Login))
	mux.Handle("GET /api/proxmox/settings", protect(http.HandlerFunc(px.GetSettings)))
	mux.Handle("POST /api/proxmox/settings", protect(http.HandlerFunc(px.UpdateSettings)))
	mux.Handle("GET /api/proxmox/overview", protect(http.HandlerFunc(px.GetOverview)))
	mux.Handle("GET /api/proxmox/curve", protect(http.HandlerFunc(px.GetCurve)))
	mux.Handle("POST /api/proxmox/power", protect(http.HandlerFunc(px.Power)))
	mux.Handle("POST /api/proxmox/addresses", protect(http.HandlerFunc(px.Addresses)))
	mux.Handle("POST /api/proxmox/icon", protect(http.HandlerFunc(px.SetIcon)))
	mux.Handle("GET /api/proxmox/tasks", protect(http.HandlerFunc(px.GetTasks)))
	mux.Handle("GET /api/proxmox/task-log", protect(http.HandlerFunc(px.GetTaskLog)))
	mux.Handle("GET /api/proxmox/journal", protect(http.HandlerFunc(px.GetNodeJournal)))

	server := httptest.NewServer(mux)
	cleanup := func() {
		server.Close()
		db.Close()
		os.Remove(tmp.Name())
	}
	return server, db, cleanup
}

func pxSave(t *testing.T, serverURL string, s *userSession, body string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest("POST", serverURL+"/api/proxmox/settings", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("save settings: %v", err)
	}
	return resp
}

// pxOnlyHost digs the single configured host out of the settings answer. The
// tests are about who may read what and what happens to a stored secret, not
// about the shape of the envelope they arrive in.
func pxOnlyHost(body map[string]any) map[string]any {
	hosts, _ := body["hosts"].([]any)
	if len(hosts) == 0 {
		return map[string]any{}
	}
	h, _ := hosts[0].(map[string]any)
	return h
}

func pxGet(t *testing.T, serverURL, path string, s *userSession) (*http.Response, map[string]any) {
	t.Helper()
	req, _ := http.NewRequest("GET", serverURL+path, nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET %s: %v", path, err)
	}
	var body map[string]any
	json.NewDecoder(resp.Body).Decode(&body)
	resp.Body.Close()
	return resp, body
}

// ── Settings ──────────────────────────────────────────────────────────────────

func TestTheStoredSecretNeverComesBack(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")

	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"https://pve.home:8006","token_id":"lastboard@pve!lb","secret":"61b6dfca-9f17","insecure":true}]}`).Body.Close()

	resp, body := pxGet(t, server.URL, "/api/proxmox/settings", s)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("settings: got %d", resp.StatusCode)
	}
	for k, v := range body {
		if str, ok := v.(string); ok && strings.Contains(str, "61b6dfca") {
			t.Fatalf("the secret came back in %q", k)
		}
	}
	if h := pxOnlyHost(body); h["has_secret"] != true {
		t.Errorf("has_secret = %v, want true: the form cannot tell stored from missing", h["has_secret"])
	}
}

func TestEachAccountSeesOnlyItsOwnProxmox(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	createUser(t, db.DB, "guest", "password", "user")

	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"name":"admins-lab","url":"https://pve.home:8006","token_id":"lastboard@pve!lb","secret":"s3cr3t"}]}`).Body.Close()

	// Another account's hypervisors are not its business: not whether there are
	// any, not their address, not the name of the token.
	guest := doLogin(t, server.URL, "guest", "password")
	_, body := pxGet(t, server.URL, "/api/proxmox/settings", guest)
	if body["enabled"] != false {
		t.Errorf("enabled = %v: the guest was told about the admin's hypervisor", body["enabled"])
	}
	if hosts, _ := body["hosts"].([]any); len(hosts) != 0 {
		t.Errorf("the guest was told about %d host(s): %v", len(hosts), hosts)
	}

	// Their own, once they add one, is theirs alone.
	pxSave(t, server.URL, guest, `{"hosts":[{"enabled":true,"name":"guests-nas","url":"https://nas:8006","token_id":"g@pve!g","secret":"g-secret"}]}`).Body.Close()
	_, body = pxGet(t, server.URL, "/api/proxmox/settings", guest)
	if body["enabled"] != true || pxOnlyHost(body)["name"] != "guests-nas" {
		t.Errorf("the guest does not see their own host: %v", body)
	}
	_, body = pxGet(t, server.URL, "/api/proxmox/settings", admin)
	if pxOnlyHost(body)["name"] != "admins-lab" {
		t.Errorf("the guest's save reached the admin's list: %v", body)
	}
}

func TestAMemberConfiguresTheirOwnHypervisorNotSomeoneElses(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	createUser(t, db.DB, "guest", "password", "user")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"https://pve.home:8006","token_id":"a!b","secret":"admin-secret"}]}`).Body.Close()
	adminHost := pxHostID(t, server.URL, admin)

	// A guest can save their own list, and naming the admin's host id in it
	// neither reaches that host nor its secret: ids are the server's.
	guest := doLogin(t, server.URL, "guest", "password")
	resp := pxSave(t, server.URL, guest, `{"hosts":[{"id":"`+adminHost+`","enabled":true,"url":"https://evil.example","token_id":"x!y"}]}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("a member saving their own list got %d", resp.StatusCode)
	}
	var secret string
	db.DB.QueryRow(`SELECT value FROM user_settings WHERE user_id = 1 AND key = 'proxmox_hosts'`).Scan(&secret)
	if !strings.Contains(secret, "admin-secret") || strings.Contains(secret, "evil.example") {
		t.Errorf("the guest's save changed the admin's connections: %s", secret)
	}
	var mine string
	db.DB.QueryRow(`SELECT value FROM user_settings WHERE user_id = 2 AND key = 'proxmox_hosts'`).Scan(&mine)
	if strings.Contains(mine, "admin-secret") {
		t.Errorf("the guest's list carries the admin's secret: %s", mine)
	}
}

func TestSavingTheFormAgainKeepsTheSecretItNeverReceived(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")

	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"lastboard@pve!lb","secret":"first-secret","insecure":true}]}`).Body.Close()
	// The form never receives the secret, so the second save sends an empty
	// one. If that overwrote the stored value, the integration would break the
	// moment anyone toggled a checkbox.
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"lastboard@pve!lb","secret":"","insecure":true}]}`).Body.Close()

	resp, _ := pxGet(t, server.URL, "/api/proxmox/overview", s)
	resp.Body.Close()
	if got := fake.lastAuth(); got != "PVEAPIToken=lastboard@pve!lb=first-secret" {
		t.Fatalf("Authorization = %q, want the secret from the first save", got)
	}
}

func TestABareAddressIsStoredAsHTTPS(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")

	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"192.168.1.10:8006","token_id":"a@pve!b","secret":"c"}]}`).Body.Close()

	_, body := pxGet(t, server.URL, "/api/proxmox/settings", s)
	if h := pxOnlyHost(body); h["url"] != "https://192.168.1.10:8006" {
		t.Errorf("url = %v, want it prefixed with https://", h["url"])
	}
}

// ── Overview ──────────────────────────────────────────────────────────────────

func TestTheOverviewIsRefusedBeforeAnythingIsConfigured(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")

	resp, _ := pxGet(t, server.URL, "/api/proxmox/overview", s)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusPreconditionFailed {
		t.Fatalf("got %d, want 412 with the key the interface translates", resp.StatusCode)
	}
}

func TestTheOverviewMapsWhatTheHostSends(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// The answer is a list now: with several hypervisors connected the page
	// asks for all of them at once, and with one it gets a list of one.
	var envelope struct {
		Hosts []json.RawMessage `json:"hosts"`
	}
	var out struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		Cluster bool   `json:"cluster"`
		Caps    struct {
			Read  bool `json:"read"`
			Power bool `json:"power"`
		} `json:"caps"`
		Nodes []struct {
			Name   string   `json:"name"`
			CPU    float64  `json:"cpu"`
			Mem    float64  `json:"mem"`
			Cores  int      `json:"cores"`
			Guests int      `json:"guests"`
			Load   []string `json:"loadavg"`
			Uptime int64    `json:"uptime"`
		} `json:"nodes"`
		Guests []struct {
			VMID      int     `json:"vmid"`
			Name      string  `json:"name"`
			Kind      string  `json:"kind"`
			Running   bool    `json:"running"`
			CPU       float64 `json:"cpu"`
			Disk      int64   `json:"disk"`
			DiskTotal int64   `json:"disk_total"`
		} `json:"guests"`
		Stores []struct {
			Name    string  `json:"name"`
			Percent float64 `json:"percent"`
			Shared  bool    `json:"shared"`
		} `json:"stores"`
	}
	req, _ := http.NewRequest("GET", server.URL+"/api/proxmox/overview", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("overview: got %d", resp.StatusCode)
	}
	if err := json.NewDecoder(resp.Body).Decode(&envelope); err != nil {
		t.Fatalf("overview: %v", err)
	}
	if len(envelope.Hosts) != 1 {
		t.Fatalf("want one host in the answer, got %d", len(envelope.Hosts))
	}
	if err := json.Unmarshal(envelope.Hosts[0], &out); err != nil {
		t.Fatalf("host overview: %v", err)
	}
	if out.ID == "" || out.Name == "" {
		t.Errorf("the host is unnamed in the answer, so the interface cannot tell two apart: %+v", out)
	}

	if len(out.Nodes) != 1 || out.Nodes[0].Name != "kprox" {
		t.Fatalf("nodes = %+v", out.Nodes)
	}
	// One node is not a cluster, whatever the endpoint is called.
	if out.Cluster {
		t.Error("a single node was reported as a cluster")
	}
	if out.Nodes[0].CPU != 12 {
		t.Errorf("node cpu = %v, want 12 (a percentage, not a fraction)", out.Nodes[0].CPU)
	}
	if out.Nodes[0].Mem != 25 {
		t.Errorf("node memory = %v, want 25", out.Nodes[0].Mem)
	}
	if out.Nodes[0].Cores != 8 || len(out.Nodes[0].Load) != 3 {
		t.Errorf("the per-node status call did not land: %+v", out.Nodes[0])
	}
	if out.Nodes[0].Uptime != 7200 {
		t.Errorf("uptime = %d, want the node status figure", out.Nodes[0].Uptime)
	}
	if out.Nodes[0].Guests != 2 {
		t.Errorf("guests on the node = %d, want 2 (the template does not count)", out.Nodes[0].Guests)
	}

	// The template is a stamp to clone from: it cannot be started and has no
	// state, so it must not be drawn as a machine.
	for _, g := range out.Guests {
		if g.VMID == 900 {
			t.Fatal("a template was reported as a machine")
		}
	}
	if len(out.Guests) != 2 {
		t.Fatalf("guests = %+v", out.Guests)
	}
	if out.Guests[0].Kind != "lxc" || !out.Guests[0].Running || out.Guests[0].CPU != 50 {
		t.Errorf("guest = %+v", out.Guests[0])
	}
	// What the machine's own disk holds, for the widget's disk reading; a virtual machine that does not say has none.
	if out.Guests[0].Disk != 2147483648 || out.Guests[0].DiskTotal != 8589934592 {
		t.Errorf("the container's disk = %d of %d, want 2 GiB of 8 GiB", out.Guests[0].Disk, out.Guests[0].DiskTotal)
	}
	if out.Guests[1].Disk != 0 || out.Guests[1].DiskTotal != 0 {
		t.Errorf("a machine that does not say how big its disk is has %d of %d", out.Guests[1].Disk, out.Guests[1].DiskTotal)
	}
	if len(out.Stores) != 1 || out.Stores[0].Percent != 30 || !out.Stores[0].Shared {
		t.Errorf("stores = %+v", out.Stores)
	}
	if !out.Caps.Power {
		t.Error("the buttons would be hidden for a token that may power")
	}
	if !fake.asked("GET /api2/json/cluster/resources") {
		t.Error("the one call the design leans on was never made")
	}
}

// ── Power ─────────────────────────────────────────────────────────────────────

func pxPower(t *testing.T, serverURL string, s *userSession, body string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest("POST", serverURL+"/api/proxmox/power", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("power: %v", err)
	}
	return resp
}

func TestAMemberStopsTheirOwnMachinesAndNobodyElses(t *testing.T) {
	adminFake := newFakeProxmox(t)
	guestFake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	createUser(t, db.DB, "guest", "password", "user")
	createUser(t, db.DB, "other", "password", "user")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+adminFake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()
	guest := doLogin(t, server.URL, "guest", "password")
	pxSave(t, server.URL, guest, `{"hosts":[{"enabled":true,"url":"`+guestFake.URL+`","token_id":"g@pve!g","secret":"g","insecure":true}]}`).Body.Close()
	const shutdown = "POST /api2/json/nodes/kprox/lxc/106/status/shutdown"

	// Their own hypervisor: it goes through, to their host and no one else's.
	resp := pxPower(t, server.URL, guest, `{"node":"kprox","kind":"lxc","vmid":106,"action":"shutdown"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("a member stopping their own machine got %d", resp.StatusCode)
	}
	if !guestFake.asked(shutdown) || adminFake.asked(shutdown) {
		t.Fatalf("the action went to the wrong hypervisor (guest's: %v, admin's: %v)", guestFake.asked(shutdown), adminFake.asked(shutdown))
	}

	// The hard power-off is not an action this product offers, so it is refused
	// here and never reaches the hypervisor.
	resp = pxPower(t, server.URL, guest, `{"node":"kprox","kind":"lxc","vmid":106,"action":"stop"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("the hard stop answered %d, want 400", resp.StatusCode)
	}
	if guestFake.asked("POST /api2/json/nodes/kprox/lxc/106/status/stop") {
		t.Error("the hard stop reached the hypervisor")
	}

	// An account with no hypervisor of its own has nothing to stop, and the
	// admin's is not reachable by naming it.
	other := doLogin(t, server.URL, "other", "password")
	resp = pxPower(t, server.URL, other, `{"host":"`+pxHostID(t, server.URL, admin)+`","node":"kprox","kind":"lxc","vmid":107,"action":"shutdown"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusPreconditionFailed {
		t.Fatalf("an account with no hypervisor got %d, want 412", resp.StatusCode)
	}
	if adminFake.asked("POST /api2/json/nodes/kprox/lxc/107/status/shutdown") {
		t.Fatal("another account's machine was stopped")
	}
}

func TestAReadOnlyTokenIsToldSoInsteadOfFailingAtTheHost(t *testing.T) {
	fake := newFakeProxmox(t)
	fake.powerMgmt = false
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	resp := pxPower(t, server.URL, s, `{"node":"kprox","kind":"lxc","vmid":106,"action":"start"}`)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("got %d, want 403", resp.StatusCode)
	}
	body := make([]byte, 64)
	n, _ := resp.Body.Read(body)
	if got := strings.TrimSpace(string(body[:n])); got != "proxmox.no_power_permission" {
		t.Errorf("message = %q, want the key that says what to add to the token", got)
	}
}

func TestStartingAMachineReachesTheRightPath(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	resp := pxPower(t, server.URL, s, `{"node":"kprox","kind":"qemu","vmid":200,"action":"start"}`)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("got %d, want 204", resp.StatusCode)
	}
	if !fake.asked("POST /api2/json/nodes/kprox/qemu/200/status/start") {
		t.Fatal("the start never reached the host")
	}
}

func TestAnActionThatIsNotOfferedIsRefusedBeforeTheHostSeesIt(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// Nothing in the interface offers to delete a machine, and the handler is
	// not willing to relay one either.
	resp := pxPower(t, server.URL, s, `{"node":"kprox","kind":"qemu","vmid":200,"action":"destroy"}`)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d, want 400", resp.StatusCode)
	}
	if len(fake.seen) > 0 {
		t.Fatalf("the host was contacted anyway: %v", fake.seen)
	}
}

// ── The icon an operator chose ───────────────────────────────────────────────

func pxIcon(t *testing.T, serverURL string, s *userSession, body string) *http.Response {
	t.Helper()
	req, _ := http.NewRequest("POST", serverURL+"/api/proxmox/icon", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("icon: %v", err)
	}
	return resp
}

// iconsFrom reads the icon map out of an overview.
func iconsFrom(t *testing.T, serverURL string, s *userSession) map[string]string {
	t.Helper()
	req, _ := http.NewRequest("GET", serverURL+"/api/proxmox/overview", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	defer resp.Body.Close()
	var out struct {
		Hosts []struct {
			Icons map[string]string `json:"icons"`
		} `json:"hosts"`
	}
	json.NewDecoder(resp.Body).Decode(&out)
	if len(out.Hosts) == 0 {
		return map[string]string{}
	}
	return out.Hosts[0].Icons
}

// pxHostID is the id the server minted for the only configured host. Tests
// cannot hardcode it — that is the point of it being generated — but the key an
// icon is stored under is built from it, so they have to ask.
func pxHostID(t *testing.T, serverURL string, s *userSession) string {
	t.Helper()
	_, body := pxGet(t, serverURL, "/api/proxmox/settings", s)
	h := pxOnlyHost(body)
	id, _ := h["id"].(string)
	if id == "" {
		t.Fatal("no host id came back, so nothing can be keyed against it")
	}
	return id
}

func TestAMachineKeepsTheIconItsOwnerChose(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// Nine of twenty-nine machines on a real host have no bookmark and never
	// will — the runners, the tunnel, the dashboard itself.
	resp := pxIcon(t, server.URL, s, `{"node":"kprox","vmid":1018,"icon":"/api/icons/abc123"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("got %d, want 204", resp.StatusCode)
	}

	if got := iconsFrom(t, server.URL, s)[pxHostID(t, server.URL, s)+"|kprox|1018"]; got != "/api/icons/abc123" {
		t.Errorf("icon = %q, want the one that was chosen", got)
	}
}

func TestChoosingASecondIconLeavesTheFirstAlone(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// The whole map is one setting row, so each write rewrites it: the second
	// choice must not be the only one left standing.
	pxIcon(t, server.URL, s, `{"node":"kprox","vmid":100,"icon":"/api/icons/one"}`).Body.Close()
	pxIcon(t, server.URL, s, `{"node":"kprox","vmid":200,"icon":"/api/icons/two"}`).Body.Close()

	icons := iconsFrom(t, server.URL, s)
	host := pxHostID(t, server.URL, s)
	if icons[host+"|kprox|100"] != "/api/icons/one" || icons[host+"|kprox|200"] != "/api/icons/two" {
		t.Fatalf("icons = %v", icons)
	}
}

// The same, but with the writes arriving together: the page fires one request
// per machine and nothing makes one wait for the one before. Every one reads the
// stored map before any wrote it, so without something that makes them take
// turns only the last survives.
func TestIconsChosenAtTheSameTimeAreAllKept(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	const n = 20
	var wg sync.WaitGroup
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(vmid int) {
			defer wg.Done()
			resp := pxIcon(t, server.URL, s, fmt.Sprintf(`{"node":"kprox","vmid":%d,"icon":"/api/icons/i%d"}`, vmid, vmid))
			resp.Body.Close()
			if resp.StatusCode != http.StatusNoContent {
				t.Errorf("vmid %d: %d", vmid, resp.StatusCode)
			}
		}(100 + i)
	}
	wg.Wait()

	if got := len(iconsFrom(t, server.URL, s)); got != n {
		t.Errorf("%d of %d chosen icons were kept", got, n)
	}
}

func TestAnEmptyIconClearsTheChoice(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	pxIcon(t, server.URL, s, `{"node":"kprox","vmid":100,"icon":"/api/icons/one"}`).Body.Close()
	pxIcon(t, server.URL, s, `{"node":"kprox","vmid":100,"icon":""}`).Body.Close()

	if _, still := iconsFrom(t, server.URL, s)["kprox|100"]; still {
		t.Error("the machine kept an icon after it was removed")
	}
}

func TestEachAccountChoosesTheFacesOfItsOwnMachines(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	createUser(t, db.DB, "guest", "password", "user")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()
	guest := doLogin(t, server.URL, "guest", "password")

	// Without a connection of their own there is no machine to put a face on —
	// and the admin's host cannot be borrowed by naming it.
	resp := pxIcon(t, server.URL, guest, `{"host":"`+pxHostID(t, server.URL, admin)+`","node":"kprox","vmid":100,"icon":"/api/icons/one"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusPreconditionFailed {
		t.Fatalf("got %d, want 412", resp.StatusCode)
	}
	if len(iconsFrom(t, server.URL, admin)) != 0 {
		t.Error("the refused choice was stored on the admin's machines")
	}

	// With their own, the choice is theirs and the admin's board is untouched.
	pxSave(t, server.URL, guest, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"g@pve!g","secret":"g","insecure":true}]}`).Body.Close()
	resp = pxIcon(t, server.URL, guest, `{"node":"kprox","vmid":100,"icon":"/api/icons/one"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("got %d, want 204", resp.StatusCode)
	}
	if len(iconsFrom(t, server.URL, guest)) != 1 {
		t.Error("the guest's choice was not kept")
	}
	if len(iconsFrom(t, server.URL, admin)) != 0 {
		t.Error("the guest's choice shows on the admin's machines")
	}
}

func TestTheIconMapRefusesToGrowWithoutEnd(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// An icon longer than a path could ever be is not an icon.
	resp := pxIcon(t, server.URL, s, `{"node":"kprox","vmid":100,"icon":"`+strings.Repeat("x", 600)+`"}`)
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("a 600-character icon: got %d, want 400", resp.StatusCode)
	}

	// Nor is a machine with no id, nor a node name that would forge a key.
	for _, body := range []string{
		`{"node":"kprox","vmid":0,"icon":"/api/icons/x"}`,
		`{"node":"kprox|999","vmid":1,"icon":"/api/icons/x"}`,
	} {
		resp := pxIcon(t, server.URL, s, body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400", body, resp.StatusCode)
		}
	}
}

/*
Several hypervisors.

The case that forced the host id into every stored key: two clusters, each with
a node called "pve" — the name a default install gives itself — and each with a
machine 106. Before this, "pve|106" named both, so an icon chosen for one
appeared on the other and a bookmark tied to one flagged the other as the
service that went down.
*/

func TestTwoHostsAreBothRead(t *testing.T) {
	a := newFakeProxmox(t)
	b := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[
		{"enabled":true,"name":"Main","url":"`+a.URL+`","token_id":"a@pve!b","secret":"c","insecure":true},
		{"enabled":true,"name":"Offsite","url":"`+b.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}
	]}`).Body.Close()

	var out struct {
		Hosts []struct {
			ID     string `json:"id"`
			Name   string `json:"name"`
			Error  string `json:"error"`
			Guests []struct {
				VMID int `json:"vmid"`
			} `json:"guests"`
		} `json:"hosts"`
	}
	req, _ := http.NewRequest("GET", server.URL+"/api/proxmox/overview", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	defer resp.Body.Close()
	json.NewDecoder(resp.Body).Decode(&out)

	if len(out.Hosts) != 2 {
		t.Fatalf("want both hosts in one answer, got %d", len(out.Hosts))
	}
	if out.Hosts[0].Name != "Main" || out.Hosts[1].Name != "Offsite" {
		t.Errorf("the hosts lost their names or their order: %+v", out.Hosts)
	}
	if out.Hosts[0].ID == out.Hosts[1].ID {
		t.Error("both hosts were given the same id, so every key collides again")
	}
	for _, h := range out.Hosts {
		if len(h.Guests) == 0 {
			t.Errorf("%s came back empty: %q", h.Name, h.Error)
		}
	}
}

func TestOneHostBeingDownDoesNotHideTheOthers(t *testing.T) {
	up := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	// The second address answers nothing at all: a host that is off, or moved.
	pxSave(t, server.URL, s, `{"hosts":[
		{"enabled":true,"name":"Up","url":"`+up.URL+`","token_id":"a@pve!b","secret":"c","insecure":true},
		{"enabled":true,"name":"Down","url":"http://127.0.0.1:9","token_id":"a@pve!b","secret":"c","insecure":true}
	]}`).Body.Close()

	var out struct {
		Hosts []struct {
			Name   string     `json:"name"`
			Error  string     `json:"error"`
			Guests []struct{} `json:"guests"`
		} `json:"hosts"`
	}
	req, _ := http.NewRequest("GET", server.URL+"/api/proxmox/overview", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	defer resp.Body.Close()
	// The request itself must succeed: one broken connection is information,
	// not a failure of the page.
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("got %d, want 200 with the failure named inside", resp.StatusCode)
	}
	json.NewDecoder(resp.Body).Decode(&out)
	if len(out.Hosts) != 2 {
		t.Fatalf("want both hosts listed, got %d", len(out.Hosts))
	}
	if len(out.Hosts[0].Guests) == 0 {
		t.Error("the working host came back empty because the other one is down")
	}
	if out.Hosts[1].Error == "" {
		t.Error("the unreachable host reported no error, so nothing can say which one is unhappy")
	}
}

func TestAskingForOneHostReadsOnlyThatOne(t *testing.T) {
	a := newFakeProxmox(t)
	b := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[
		{"enabled":true,"name":"Main","url":"`+a.URL+`","token_id":"a@pve!b","secret":"c","insecure":true},
		{"enabled":true,"name":"Offsite","url":"`+b.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}
	]}`).Body.Close()

	_, body := pxGet(t, server.URL, "/api/proxmox/settings", s)
	hosts, _ := body["hosts"].([]any)
	second, _ := hosts[1].(map[string]any)
	id, _ := second["id"].(string)

	var out struct {
		Hosts []struct {
			Name string `json:"name"`
		} `json:"hosts"`
	}
	req, _ := http.NewRequest("GET", server.URL+"/api/proxmox/overview?host="+id, nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("overview: %v", err)
	}
	defer resp.Body.Close()
	json.NewDecoder(resp.Body).Decode(&out)

	// A cluster's own page polls every few seconds. Reading every other
	// hypervisor on each of those polls is the cost this parameter avoids.
	if len(out.Hosts) != 1 || out.Hosts[0].Name != "Offsite" {
		t.Fatalf("want only the host that was asked for, got %+v", out.Hosts)
	}
}

func TestTheSameMachineOnTwoHostsKeepsItsOwnIcon(t *testing.T) {
	a := newFakeProxmox(t)
	b := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[
		{"enabled":true,"name":"Main","url":"`+a.URL+`","token_id":"a@pve!b","secret":"c","insecure":true},
		{"enabled":true,"name":"Offsite","url":"`+b.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}
	]}`).Body.Close()

	_, body := pxGet(t, server.URL, "/api/proxmox/settings", s)
	hosts, _ := body["hosts"].([]any)
	first, _ := hosts[0].(map[string]any)
	second, _ := hosts[1].(map[string]any)
	idA, _ := first["id"].(string)
	idB, _ := second["id"].(string)

	// Same node name, same vmid, different hypervisor — which is exactly what
	// two default installs look like.
	pxIcon(t, server.URL, s, `{"host":"`+idA+`","node":"pve","vmid":106,"icon":"/api/icons/plex"}`).Body.Close()
	pxIcon(t, server.URL, s, `{"host":"`+idB+`","node":"pve","vmid":106,"icon":"/api/icons/other"}`).Body.Close()

	icons := iconsFrom(t, server.URL, s)
	if icons[idA+"|pve|106"] != "/api/icons/plex" {
		t.Errorf("the first host's icon was overwritten: %v", icons)
	}
	if icons[idB+"|pve|106"] != "/api/icons/other" {
		t.Errorf("the second host's icon did not land: %v", icons)
	}
	if len(icons) != 2 {
		t.Errorf("want two separate icons, got %d: %v", len(icons), icons)
	}
}

func TestAnIconForAHostThatIsNotThereIsRefused(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// An invented id would write a key nothing will ever read and nothing can
	// prune, because no host claims it.
	resp := pxIcon(t, server.URL, s, `{"host":"pxdeadbeef","node":"pve","vmid":106,"icon":"/api/icons/x"}`)
	resp.Body.Close()
	if resp.StatusCode == http.StatusNoContent {
		t.Fatal("an icon was stored against a host that does not exist")
	}
	if got := iconsFrom(t, server.URL, s); len(got) != 0 {
		t.Errorf("icons = %v, want none", got)
	}
}

// The hypervisors are asked at the same time. Asked one after another, a host
// that takes ten seconds to give up held back every host listed after it, and
// the summary page waited for the sum instead of for the slowest.
func TestSeveralHostsAreReadAtTheSameTime(t *testing.T) {
	const lag = 400 * time.Millisecond
	slow := func(name string) *httptest.Server {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			time.Sleep(lag)
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Path == "/api2/json/cluster/resources" {
				w.Write([]byte(`{"data":[{"type":"node","node":"` + name + `","status":"online","maxcpu":4}]}`))
				return
			}
			w.Write([]byte(`{"data":null}`))
		}))
		t.Cleanup(srv.Close)
		return srv
	}
	a, b, c := slow("na"), slow("nb"), slow("nc")

	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[
		{"enabled":true,"name":"A","url":"`+a.URL+`","token_id":"a@pve!b","secret":"c","insecure":true},
		{"enabled":true,"name":"B","url":"`+b.URL+`","token_id":"a@pve!b","secret":"c","insecure":true},
		{"enabled":true,"name":"C","url":"`+c.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}
	]}`).Body.Close()

	started := time.Now()
	_, body := pxGet(t, server.URL, "/api/proxmox/overview", s)
	took := time.Since(started)

	// Each host answers twice (resources, then permissions), so one host alone
	// takes about two lags. In series three would take about six.
	if took > 4*lag {
		t.Errorf("three hosts took %v: they were read one after another", took)
	}
	hosts, _ := body["hosts"].([]any)
	var names []string
	for _, h := range hosts {
		m, _ := h.(map[string]any)
		n, _ := m["name"].(string)
		names = append(names, n)
	}
	if strings.Join(names, ",") != "A,B,C" {
		t.Errorf("the hosts must come back in the order they were saved: %v", names)
	}
}

// ── Tasks ─────────────────────────────────────────────────────────────────────

func TestTheTasksAreListedNewestFirstWithTheirState(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	resp, body := pxGet(t, server.URL, "/api/proxmox/tasks?node=kprox&vmid=106", s)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("tasks = %d", resp.StatusCode)
	}
	if fake.query != "limit=50&vmid=106" {
		t.Errorf("the host was asked %q, want a bounded list for that guest", fake.query)
	}
	tasks, _ := body["tasks"].([]any)
	var got []string
	for _, x := range tasks {
		task := x.(map[string]any)
		got = append(got, fmt.Sprintf("%v|%v|%v", task["type"], task["state"], task["message"]))
	}
	want := []string{
		"qmstart|running|<nil>",
		"vzdump|ok|<nil>",
		"vzdump|error|command 'vzdump' failed: exit code 2",
		"aptupdate|warning|WARNINGS: 1",
		"imgcopy|ok|<nil>",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Errorf("tasks\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestATasksLogIsReadCleanAndSaysIfItIsStillRunning(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	upid := "UPID:kprox:0000A1B7:00C0FFF3:67178000:imgcopy:local\\x3a100:root@pam:"
	resp, body := pxGet(t, server.URL, "/api/proxmox/task-log?node=kprox&upid="+url.QueryEscape(upid), s)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("task log = %d", resp.StatusCode)
	}
	lines, _ := body["lines"].([]any)
	if len(lines) != 3 || lines[1] != "INFO: creating archive" || body["running"] != true {
		t.Errorf("task log = %v", body)
	}
	if !fake.asked("GET /api2/json/nodes/kprox/tasks/" + upid + "/log") {
		t.Error("the log was not asked of that task")
	}
}

// A node name or a task id that would be another path never reaches the host.
func TestATaskIDThatIsNotOneStopsHere(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	for _, q := range []string{
		"node=kprox&upid=" + url.QueryEscape("UPID:other:0000A1B6:00C0FFF2:67179001:vzdump:1:root@pam:"),
		"node=kprox&upid=" + url.QueryEscape("UPID:kprox:1:2:3:vzdump:1:root@pam:/../../../access/users:"),
		"node=kprox&upid=" + url.QueryEscape("UPID:kprox:1:2:3:vzdump:1:root@pam:?x:"),
		"node=kprox&upid=" + url.QueryEscape("UPID:kprox:1:2:3:vzdump:1"),
		"node=kprox&upid=" + url.QueryEscape("UPID:kprox:1:2:3:vzdump:1:root@pam:extra:"),
		"node=" + url.QueryEscape("kprox/../..") + "&upid=x",
	} {
		if resp, _ := pxGet(t, server.URL, "/api/proxmox/task-log?"+q, s); resp.StatusCode != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", q, resp.StatusCode)
		}
	}
	if resp, _ := pxGet(t, server.URL, "/api/proxmox/tasks?node="+url.QueryEscape("kprox/qemu"), s); resp.StatusCode != http.StatusBadRequest {
		t.Errorf("a node with a slash = %d, want 400", resp.StatusCode)
	}
	if resp, _ := pxGet(t, server.URL, "/api/proxmox/tasks?node=kprox&vmid=-1", s); resp.StatusCode != http.StatusBadRequest {
		t.Errorf("a negative vmid = %d, want 400", resp.StatusCode)
	}
	fake.mu.Lock()
	defer fake.mu.Unlock()
	for _, p := range fake.seen {
		if strings.Contains(p, "/tasks") {
			t.Errorf("the host was asked %s", p)
		}
	}
}

// Another account's hypervisor is not reachable by naming it.
func TestTasksAreReadOnlyFromTheAccountsOwnHypervisors(t *testing.T) {
	adminFake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	createUser(t, db.DB, "other", "password", "user")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+adminFake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()
	other := doLogin(t, server.URL, "other", "password")
	if resp, _ := pxGet(t, server.URL, "/api/proxmox/tasks?host="+pxHostID(t, server.URL, admin)+"&node=kprox", other); resp.StatusCode != http.StatusPreconditionFailed {
		t.Errorf("another account's hypervisor = %d, want 412", resp.StatusCode)
	}
	if adminFake.asked("GET /api2/json/nodes/kprox/tasks") {
		t.Error("another account's hypervisor was asked")
	}
}

// The node's system log needs Sys.Syslog, which the recommended role does not
// have: with it the lines come back clean, without it the answer says so.
func TestTheNodeJournalNamesTheMissingPrivilege(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, s, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	resp, body := pxGet(t, server.URL, "/api/proxmox/journal?node=kprox&lines=5000", s)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("journal = %d", resp.StatusCode)
	}
	if fake.query != "lastentries=1000" {
		t.Errorf("the host was asked %q, want at most a thousand lines", fake.query)
	}
	lines, _ := body["lines"].([]any)
	if len(lines) != 2 || lines[1] != "Oct 26 18:00:02 kprox kernel: vmbr0: port 2 entered forwarding state" {
		t.Errorf("journal lines = %v, want the two entries clean and no cursors", lines)
	}

	fake.mu.Lock()
	fake.noSyslog = true
	fake.mu.Unlock()
	req, _ := http.NewRequest("GET", server.URL+"/api/proxmox/journal?node=kprox", nil)
	s.attach(req)
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(r.Body)
	r.Body.Close()
	if r.StatusCode != http.StatusForbidden || !strings.Contains(string(b), "proxmox.no_syslog_permission") {
		t.Errorf("without Sys.Syslog = %d %s, want 403 proxmox.no_syslog_permission", r.StatusCode, b)
	}
	if resp, _ := pxGet(t, server.URL, "/api/proxmox/journal?node=kprox&lines=0", s); resp.StatusCode != http.StatusBadRequest {
		t.Errorf("lines=0 = %d, want 400", resp.StatusCode)
	}
}

func pxAddresses(t *testing.T, serverURL string, s *userSession, body string) (int, map[string]string) {
	t.Helper()
	req, _ := http.NewRequest("POST", serverURL+"/api/proxmox/addresses", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("addresses: %v", err)
	}
	defer resp.Body.Close()
	var out struct {
		Addresses map[string]string `json:"addresses"`
	}
	json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out.Addresses
}

func TestAddressesAreReadPerMachineAndALostOneCostsNothing(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	code, got := pxAddresses(t, server.URL, admin, `{"guests":[
		{"node":"kprox","kind":"lxc","vmid":106},
		{"node":"kprox","kind":"qemu","vmid":107},
		{"node":"kprox","kind":"qemu","vmid":108},
		{"node":"kprox","kind":"lxc","vmid":999}]}`)
	if code != http.StatusOK {
		t.Fatalf("status %d", code)
	}
	// 108 has no guest agent running and 999 has no interfaces: they are simply not in the answer.
	want := map[string]string{"kprox|106": "192.168.1.106", "kprox|107": "10.0.0.107"}
	if len(got) != len(want) || got["kprox|106"] != want["kprox|106"] || got["kprox|107"] != want["kprox|107"] {
		t.Errorf("addresses = %v, want %v", got, want)
	}
	for _, p := range []string{
		"GET /api2/json/nodes/kprox/lxc/106/interfaces",
		"GET /api2/json/nodes/kprox/qemu/107/agent/network-get-interfaces",
	} {
		if !fake.asked(p) {
			t.Errorf("the host was never asked %s", p)
		}
	}
}

func TestAddressesRefusesWhatIsNotAMachineBeforeTheHostSeesIt(t *testing.T) {
	fake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+fake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	for name, body := range map[string]string{
		"a kind that is not offered": `{"guests":[{"node":"kprox","kind":"vm","vmid":106}]}`,
		"a node with a slash in it":  `{"guests":[{"node":"a/b","kind":"lxc","vmid":106}]}`,
		"a machine number that is 0": `{"guests":[{"node":"kprox","kind":"lxc","vmid":0}]}`,
		"a body that is not JSON":    `nope`,
		"one bad machine among good": `{"guests":[{"node":"kprox","kind":"lxc","vmid":106},{"node":"kprox","kind":"x","vmid":1}]}`,
	} {
		if code, _ := pxAddresses(t, server.URL, admin, body); code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", name, code)
		}
	}
	if fake.asked("GET /api2/json/nodes/kprox/lxc/106/interfaces") {
		t.Error("a refused request still reached the hypervisor")
	}
}

func TestAddressesAreBoundedAndBelongToTheAccount(t *testing.T) {
	adminFake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	createUser(t, db.DB, "other", "password", "user")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+adminFake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	// Too many machines at once is refused, not served slowly.
	var many []string
	for i := 1; i <= 301; i++ {
		many = append(many, fmt.Sprintf(`{"node":"kprox","kind":"lxc","vmid":%d}`, i))
	}
	if code, _ := pxAddresses(t, server.URL, admin, `{"guests":[`+strings.Join(many, ",")+`]}`); code != http.StatusBadRequest {
		t.Errorf("301 machines answered %d, want 400", code)
	}

	// Another account has no hypervisor of its own, and naming the admin's does not lend it.
	other := doLogin(t, server.URL, "other", "password")
	code, _ := pxAddresses(t, server.URL, other, `{"host":"`+pxHostID(t, server.URL, admin)+`","guests":[{"node":"kprox","kind":"lxc","vmid":106}]}`)
	if code != http.StatusPreconditionFailed {
		t.Errorf("another account naming the admin's host got %d, want 412", code)
	}
	if adminFake.asked("GET /api2/json/nodes/kprox/lxc/106/interfaces") {
		t.Error("the admin's hypervisor was asked on another account's behalf")
	}
}

func TestAddressesCarryTheAddressAMachineGivesInItsNotes(t *testing.T) {
	newFake := newFakeProxmox(t)
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	admin := doLogin(t, server.URL, "root", "password")
	pxSave(t, server.URL, admin, `{"hosts":[{"enabled":true,"url":"`+newFake.URL+`","token_id":"a@pve!b","secret":"c","insecure":true}]}`).Body.Close()

	req, _ := http.NewRequest("POST", server.URL+"/api/proxmox/addresses", strings.NewReader(`{"guests":[
		{"node":"kprox","kind":"lxc","vmid":106},{"node":"kprox","kind":"qemu","vmid":108}]}`))
	req.Header.Set("Content-Type", "application/json")
	admin.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var out struct {
		Addresses map[string]string `json:"addresses"`
		URLs      map[string]string `json:"urls"`
	}
	json.NewDecoder(resp.Body).Decode(&out)
	// 108 has no agent, so no address, but its notes name where it lives; 106's notes are not an http address.
	if out.URLs["kprox|108"] != "https://wiki.lan" || len(out.URLs) != 1 {
		t.Errorf("urls = %v", out.URLs)
	}
	if out.Addresses["kprox|106"] != "192.168.1.106" || out.Addresses["kprox|108"] != "" {
		t.Errorf("addresses = %v", out.Addresses)
	}
}

// The API's path goes at the end of the address, so a "?" or a "#" in it sends
// every call somewhere else. It is said when the address is typed.
func TestAProxmoxAddressThatCannotBeAskedIsNotSaved(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	save := func(hosts string) (int, string) {
		resp := pxSave(t, server.URL, s, `{"hosts":[`+hosts+`]}`)
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, strings.TrimSpace(string(body))
	}
	host := func(id, address string) string {
		return `{"id":"` + id + `","enabled":true,"url":"` + address + `","token_id":"a@pam!t","secret":"x"}`
	}

	for _, address := range []string{"pve.home:8006?x=1", "pve.home:8006#x", "https://pve.home:8006/#", "my pve:8006"} {
		if code, answer := save(host("", address)); code != http.StatusBadRequest || answer != "proxmox.invalid_url" {
			t.Errorf("%q = %d %q", address, code, answer)
		}
	}

	// One saved before this was checked stays as it is beside whatever else is
	// changed, and cannot be turned into another wrong one.
	if _, err := db.DB.Exec(`INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, 'proxmox_hosts', ?)`,
		userID(t, db.DB, "root"), `[{"id":"old","name":"o","url":"https://pve.home:8006#x","token_id":"a@pam!t","secret":"x","enabled":true}]`); err != nil {
		t.Fatal(err)
	}
	if code, answer := save(host("old", "https://pve.home:8006#x") + "," + host("", "other.home:8006")); code != http.StatusNoContent {
		t.Fatalf("saving beside an old one = %d %q", code, answer)
	}
	if code, _ := save(host("old", "https://pve.home:8006#y")); code != http.StatusBadRequest {
		t.Errorf("changing the old one to another wrong address = %d", code)
	}
}

// The token secret is for the hypervisor it was typed for: pointed elsewhere, it
// is asked for again instead of being sent there.
func TestAProxmoxSecretDoesNotFollowTheAddressElsewhere(t *testing.T) {
	server, db, cleanup := setupProxmoxServer(t)
	defer cleanup()
	createUser(t, db.DB, "root", "password", "admin")
	s := doLogin(t, server.URL, "root", "password")
	id := ""
	save := func(address, more string) (int, string) {
		resp := pxSave(t, server.URL, s, `{"hosts":[{"id":"`+id+`","enabled":true,"url":"`+address+`","token_id":"a@pam!t"`+more+`}]}`)
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, strings.TrimSpace(string(body))
	}
	stored := func() string {
		var raw string
		db.DB.QueryRow(`SELECT value FROM user_settings WHERE key = 'proxmox_hosts'`).Scan(&raw)
		return raw
	}
	if code, answer := save("https://pve.home:8006", `,"secret":"first"`); code != http.StatusNoContent {
		t.Fatalf("%d %s", code, answer)
	}
	_, body := pxGet(t, server.URL, "/api/proxmox/settings", s)
	id = pxOnlyHost(body)["id"].(string)

	for _, address := range []string{"https://elsewhere.test:8006", "https://pve.home:9999", "http://pve.home:8006"} {
		if code, answer := save(address, ""); code != http.StatusBadRequest || answer != "error.secret_again" {
			t.Errorf("%s with the stored secret = %d %q", address, code, answer)
		}
	}
	if got := stored(); !strings.Contains(got, "https://pve.home:8006") || !strings.Contains(got, `"first"`) {
		t.Errorf("a refused save changed what is stored: %s", got)
	}
	for _, address := range []string{"https://pve.home:8006/", "PVE.home:8006"} {
		if code, answer := save(address, ""); code != http.StatusNoContent || !strings.Contains(stored(), `"first"`) {
			t.Errorf("%s, the same server = %d %q, stored %s", address, code, answer, stored())
		}
	}
	if code, _ := save("https://elsewhere.test:8006", `,"secret":"second"`); code != http.StatusNoContent || !strings.Contains(stored(), `"second"`) {
		t.Errorf("another server with its secret typed = %d, stored %s", code, stored())
	}
	if code, _ := save("https://third.test:8006", `,"clear_secret":true`); code != http.StatusNoContent || strings.Contains(stored(), `"second"`) {
		t.Errorf("another server with the box emptied = %d, stored %s", code, stored())
	}
}
