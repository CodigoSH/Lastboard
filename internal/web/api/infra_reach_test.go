package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// An account that may only reach the internet is refused the local network in
// the dialer, which only sees a request that carries the account's mark and only
// when a connection is opened. So every call to Docker and Proxmox has to carry
// it, and neither a connection nor an answer kept for another account may serve
// it. Each route here is first used by the administrator, which proves it
// reaches the host and leaves behind whatever is kept, and then by the member.
func TestAnAccountWithoutTheLocalNetworkReachesNoDockerOrProxmoxOnIt(t *testing.T) {
	var hits atomic.Int64
	lan := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		w.Header().Set("Content-Type", "application/json")
		switch p := r.URL.Path; {
		case p == "/containers/json":
			io.WriteString(w, `[{"Id":"abc123def456","Names":["/lan-secret"],"State":"running"}]`)
		case strings.HasSuffix(p, "/stats"):
			io.WriteString(w, `{"cpu_stats":{"cpu_usage":{"total_usage":200},"system_cpu_usage":2000,"online_cpus":1},
				"precpu_stats":{"cpu_usage":{"total_usage":100},"system_cpu_usage":1000},"memory_stats":{"usage":5,"limit":10}}`)
		case p == "/api2/json/access/permissions":
			io.WriteString(w, `{"data":{"/":{"VM.PowerMgmt":1,"VM.Audit":1,"Sys.Audit":1}}}`)
		case p == "/api2/json/cluster/resources":
			io.WriteString(w, `{"data":[{"type":"node","node":"lan-secret","status":"online","id":"node/lan-secret"}]}`)
		case strings.HasPrefix(p, "/api2/json/"):
			io.WriteString(w, `{"data":null}`)
		case r.Method == http.MethodPost:
			w.WriteHeader(http.StatusNoContent)
		default:
			io.WriteString(w, `{"version":"v9-lan-secret"}`)
		}
	}))
	defer lan.Close()

	tmp, err := os.CreateTemp(t.TempDir(), "reach_*.db")
	if err != nil {
		t.Fatal(err)
	}
	tmp.Close()
	db, err := database.InitDB(tmp.Name())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	docker := api.NewDockerHandler(db.DB)
	proxmox := api.NewProxmoxHandler(db.DB)
	protect := middleware.AuthRequired(db.DB, testSecret)
	mux := http.NewServeMux()
	mux.Handle("POST /api/login", http.HandlerFunc(api.NewAuthHandler(db.DB, testSecret).Login))
	route := func(pattern string, c access.Cap, h http.HandlerFunc) {
		mux.Handle(pattern, protect(api.Need(db.DB, c, h)))
	}
	route("POST /api/docker/containers", access.DockerView, docker.ListContainersFor)
	route("POST /api/docker/stats", access.DockerView, docker.StatsFor)
	route("POST /api/docker/agent-version", access.DockerView, docker.AgentVersionFor)
	route("POST /api/docker/engine", access.DockerView, docker.EngineFor)
	route("POST /api/docker/detail", access.DockerView, docker.Detail)
	route("POST /api/docker/logs", access.DockerView, docker.Logs)
	route("POST /api/docker/host-size", access.DockerView, docker.HostSize)
	route("POST /api/docker/disk-usage", access.DockerView, docker.DiskUsage)
	route("POST /api/docker/action", access.DockerControl, docker.Action)
	route("GET /api/proxmox/overview", access.ProxmoxView, proxmox.GetOverview)
	route("GET /api/proxmox/curve", access.ProxmoxView, proxmox.GetCurve)
	route("GET /api/proxmox/series", access.ProxmoxView, proxmox.GetSeries)
	route("GET /api/proxmox/tasks", access.ProxmoxView, proxmox.GetTasks)
	route("GET /api/proxmox/task-log", access.ProxmoxView, proxmox.GetTaskLog)
	route("GET /api/proxmox/journal", access.ProxmoxView, proxmox.GetNodeJournal)
	route("POST /api/proxmox/power", access.ProxmoxControl, proxmox.Power)
	route("POST /api/proxmox/addresses", access.ProxmoxView, proxmox.Addresses)
	// The same two orders from a request that is already over, as one whose tab
	// was closed.
	gone := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			ctx, cancel := context.WithCancel(r.Context())
			cancel()
			h(w, r.WithContext(ctx))
		}
	}
	route("POST /gone/docker/action", access.DockerControl, gone(docker.Action))
	route("POST /gone/proxmox/power", access.ProxmoxControl, gone(proxmox.Power))
	server := httptest.NewServer(mux)
	defer server.Close()

	// Both accounts keep the same hosts, so whatever is kept by address is shared.
	dockerHosts, _ := json.Marshal([]map[string]any{{"id": "d1", "name": "d", "type": "agent",
		"url": strings.TrimPrefix(lan.URL, "http://"), "token": "t", "enabled": true}})
	proxmoxHosts, _ := json.Marshal([]map[string]any{{"id": "p1", "name": "p", "url": lan.URL,
		"token_id": "u@pam!t", "secret": "s", "enabled": true}})
	grants, _ := json.Marshal(access.Grants{Docker: access.Control, Proxmox: access.Control})
	for _, who := range []struct{ name, role string }{{"boss", "admin"}, {"remote", "user"}} {
		createUser(t, db.DB, who.name, "password", who.role)
		id := userID(t, db.DB, who.name)
		for key, value := range map[string][]byte{"docker_hosts": dockerHosts, "proxmox_hosts": proxmoxHosts} {
			if _, err := db.DB.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)`, id, key, string(value)); err != nil {
				t.Fatal(err)
			}
		}
		if who.role == "user" {
			if _, err := db.DB.Exec(`INSERT OR REPLACE INTO user_access (user_id, grants) VALUES (?, ?)`, id, string(grants)); err != nil {
				t.Fatal(err)
			}
		}
	}
	boss := doLogin(t, server.URL, "boss", "password")
	remote := doLogin(t, server.URL, "remote", "password")

	call := func(s *userSession, method, path, body string) (int, string) {
		req, _ := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		s.attach(req)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		answer, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(answer)
	}

	cases := []struct{ method, path, body string }{
		{"POST", "/api/docker/containers", `{"host_id":"d1"}`},
		{"POST", "/api/docker/stats", `{"host_id":"d1","ids":["abc123def456"]}`},
		{"POST", "/api/docker/agent-version", `{"host_id":"d1"}`},
		{"POST", "/api/docker/engine", `{"host_id":"d1"}`},
		{"POST", "/api/docker/detail", `{"host_id":"d1","id":"abc123def456"}`},
		{"POST", "/api/docker/logs", `{"host_id":"d1","id":"abc123def456"}`},
		{"POST", "/api/docker/host-size", `{"host_id":"d1"}`},
		{"POST", "/api/docker/disk-usage", `{"host_id":"d1"}`},
		{"POST", "/api/docker/action", `{"host_id":"d1","id":"abc123def456","action":"restart"}`},
		{"GET", "/api/proxmox/overview", ""},
		{"GET", "/api/proxmox/curve?range=1h&nodes=p1%2Fpve", ""},
		{"GET", "/api/proxmox/series?host=p1&node=pve&range=1h", ""},
		{"GET", "/api/proxmox/tasks?host=p1&node=pve", ""},
		{"GET", "/api/proxmox/task-log?host=p1&node=pve&upid=UPID:pve:0001:0001:0001:vzdump:100:u@pam:", ""},
		{"GET", "/api/proxmox/journal?host=p1&node=pve", ""},
		{"POST", "/api/proxmox/power", `{"host":"p1","node":"pve","kind":"lxc","vmid":100,"action":"start"}`},
		{"POST", "/api/proxmox/addresses", `{"host":"p1","guests":[{"node":"pve","kind":"lxc","vmid":100}]}`},
	}
	// An order is carried through even if whoever gave it has gone, and it is
	// still held to what that account may reach.
	for _, c := range []struct {
		path, body string
		calls      int64
	}{
		{"/gone/docker/action", `{"host_id":"d1","id":"abc123def456","action":"stop"}`, 1},
		{"/gone/proxmox/power", `{"host":"p1","node":"pve","kind":"lxc","vmid":100,"action":"start"}`, 2},
	} {
		t.Run(c.path, func(t *testing.T) {
			before := hits.Load()
			code, answer := call(boss, "POST", c.path, c.body)
			if n := hits.Load() - before; n != c.calls || code >= 300 {
				t.Errorf("the order was dropped with the request: %d of %d calls, %d %s", n, c.calls, code, answer)
			}
			before = hits.Load()
			call(remote, "POST", c.path, c.body)
			if n := hits.Load() - before; n != 0 {
				t.Errorf("%d requests reached the local network for the member", n)
			}
		})
	}

	for _, c := range cases {
		name, _, _ := strings.Cut(c.path, "?")
		t.Run(name, func(t *testing.T) {
			before := hits.Load()
			if code, answer := call(boss, c.method, c.path, c.body); hits.Load() == before {
				t.Fatalf("the administrator's request never reached the host, so this proves nothing: %d %s", code, answer)
			}
			before = hits.Load()
			code, answer := call(remote, c.method, c.path, c.body)
			if n := hits.Load() - before; n != 0 {
				t.Errorf("%d requests reached the local network for the member: %d %s", n, code, answer)
			}
			if strings.Contains(answer, "lan-secret") || strings.Contains(answer, `"abc123def456":`) {
				t.Errorf("the member was answered with what is on the local network: %s", answer)
			}
		})
	}
}
