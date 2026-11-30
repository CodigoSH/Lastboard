package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// A member reaches a Docker only by presenting a credential for it, and the only
// thing that asks for one is the agent. So what a member calls an agent has to
// be one: a Docker listening with nothing in front of it reads no token, and
// would take any.

// farEnd is whatever answers at the address a host names. It answers the Docker
// API to anyone who asks, and /health as the case says.
type farEnd struct {
	*httptest.Server
	mu   sync.Mutex
	seen []string
}

func newFarEnd(t *testing.T, healthCode int, health string) *farEnd {
	f := &farEnd{}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.seen = append(f.seen, r.Method+" "+r.URL.Path)
		f.mu.Unlock()
		switch {
		case r.URL.Path == "/health":
			w.WriteHeader(healthCode)
			io.WriteString(w, health)
		case r.URL.Path == "/containers/json":
			io.WriteString(w, `[{"Id":"abc123def456","Names":["/web"],"State":"running"}]`)
		case r.Method == http.MethodPost:
			w.WriteHeader(http.StatusNoContent)
		default:
			io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(f.Close)
	return f
}

// calls empties and returns what has reached the far end.
func (f *farEnd) calls() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	seen := f.seen
	f.seen = nil
	return seen
}

// hostList is a list as the settings screen sends it.
func hostList(hosts ...map[string]any) string {
	b, _ := json.Marshal(map[string]any{"hosts": hosts})
	return string(b)
}

func agentAt(id, address, token string) map[string]any {
	return map[string]any{"id": id, "name": id, "type": "agent", "url": address, "token": token, "enabled": true}
}

type memberRig struct {
	t        *testing.T
	db       *database.DB
	url      string
	sessions map[string]*userSession
}

func newMemberRig(t *testing.T) *memberRig {
	t.Helper()
	tmp, err := os.CreateTemp(t.TempDir(), "member_*.db")
	if err != nil {
		t.Fatal(err)
	}
	tmp.Close()
	db, err := database.InitDB(tmp.Name())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	docker := api.NewDockerHandler(db.DB)
	protect := middleware.AuthRequired(db.DB, testSecret)
	mux := http.NewServeMux()
	mux.Handle("POST /api/login", http.HandlerFunc(api.NewAuthHandler(db.DB, testSecret).Login))
	route := func(pattern string, c access.Cap, h http.HandlerFunc) {
		mux.Handle(pattern, protect(api.Need(db.DB, c, h)))
	}
	route("GET /api/docker/settings", access.DockerView, docker.GetSettings)
	route("PUT /api/docker/settings", access.DockerView, docker.UpdateSettings)
	route("POST /api/docker/containers", access.DockerView, docker.ListContainersFor)
	route("POST /api/docker/stats", access.DockerView, docker.StatsFor)
	route("POST /api/docker/logs", access.DockerView, docker.Logs)
	route("POST /api/docker/engine", access.DockerView, docker.EngineFor)
	route("POST /api/docker/action", access.DockerControl, docker.Action)
	// An order from a request that is already over, as one whose tab was closed.
	route("POST /gone/docker/action", access.DockerControl, func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithCancel(r.Context())
		cancel()
		docker.Action(w, r.WithContext(ctx))
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	rig := &memberRig{t: t, db: db, url: server.URL, sessions: map[string]*userSession{}}
	grants, _ := json.Marshal(access.Grants{Docker: access.Control, NetworkLocal: true})
	for _, who := range []struct{ name, role string }{{"boss", "admin"}, {"member", "user"}} {
		createUser(t, db.DB, who.name, "password", who.role)
		if who.role == "user" {
			if _, err := db.DB.Exec(`INSERT OR REPLACE INTO user_access (user_id, grants) VALUES (?, ?)`,
				userID(t, db.DB, who.name), string(grants)); err != nil {
				t.Fatal(err)
			}
		}
		rig.sessions[who.name] = doLogin(t, server.URL, who.name, "password")
	}
	return rig
}

// keeps stores a list as it is, as one saved by an earlier version would be.
func (rig *memberRig) keeps(who, list string) {
	rig.t.Helper()
	var in struct {
		Hosts json.RawMessage `json:"hosts"`
	}
	if err := json.Unmarshal([]byte(list), &in); err != nil {
		rig.t.Fatal(err)
	}
	if _, err := rig.db.DB.Exec(`INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (?, 'docker_hosts', ?)`,
		userID(rig.t, rig.db.DB, who), string(in.Hosts)); err != nil {
		rig.t.Fatal(err)
	}
}

func (rig *memberRig) call(who, method, path, body string) (int, string) {
	rig.t.Helper()
	req, _ := http.NewRequest(method, rig.url+path, strings.NewReader(body))
	rig.sessions[who].attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		rig.t.Fatal(err)
	}
	defer resp.Body.Close()
	answer, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, strings.TrimSpace(string(answer))
}

var memberDockerCalls = []struct{ path, body string }{
	{"/api/docker/containers", `{"host_id":"h"}`},
	{"/api/docker/stats", `{"host_id":"h","ids":["abc123def456"]}`},
	{"/api/docker/logs", `{"host_id":"h","id":"abc123def456"}`},
	{"/api/docker/engine", `{"host_id":"h"}`},
	{"/api/docker/action", `{"host_id":"h","id":"abc123def456","action":"stop"}`},
}

// Whatever is not an agent gets the one question that tells them apart, and
// nothing else: not a list, not an order.
func TestAMembersAgentHasToBeAnAgent(t *testing.T) {
	cases := map[string]struct {
		code   int
		health string
	}{
		"a Docker with nothing in front of it": {http.StatusNotFound, `{"message":"page not found"}`},
		"a page that only says OK":             {http.StatusOK, "OK"},
		"another service's health":             {http.StatusOK, `{"status":"healthy"}`},
		"a health that asks for a password":    {http.StatusUnauthorized, `{"status":"ok"}`},
	}
	rig := newMemberRig(t)
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			far := newFarEnd(t, c.code, c.health)
			rig.keeps("member", hostList(agentAt("h", far.Listener.Addr().String(), "anything")))
			for _, req := range memberDockerCalls {
				code, answer := rig.call("member", "POST", req.path, req.body)

				if got := far.calls(); !slices.Equal(got, []string{"GET /health"}) {
					t.Errorf("%s reached it with %v", req.path, got)
				}
				if code != http.StatusBadGateway || answer != "docker.not_agent" {
					t.Errorf("%s = %d %q", req.path, code, answer)
				}
			}
		})
	}
}

func TestAMemberUsesARealAgent(t *testing.T) {
	// What every release answers; the first ones said nothing about the version.
	for name, health := range map[string]string{"first release": `{"status":"ok"}`, "later": `{"status":"ok","version":"v1.6.1"}`} {
		t.Run(name, func(t *testing.T) {
			rig := newMemberRig(t)
			far := newFarEnd(t, http.StatusOK, health)
			rig.keeps("member", hostList(agentAt("h", far.Listener.Addr().String(), "t")))

			code, answer := rig.call("member", "POST", "/api/docker/containers", `{"host_id":"h"}`)

			if got := far.calls(); code != http.StatusOK || !slices.Equal(got, []string{"GET /health", "GET /containers/json"}) {
				t.Fatalf("%d %s, calls %v", code, answer, got)
			}
			// Asked again on every use: what answers at an address can change.
			rig.call("member", "POST", "/api/docker/containers", `{"host_id":"h"}`)
			if got := far.calls(); !slices.Contains(got, "GET /health") {
				t.Errorf("the second use did not ask again: %v", got)
			}
		})
	}
}

// An agent that is down, or a proxy that cannot reach it, is a connection
// problem and is said as one.
func TestAMemberIsToldAnAgentIsDownAndNotThatItIsSomethingElse(t *testing.T) {
	rig := newMemberRig(t)
	far := newFarEnd(t, http.StatusBadGateway, "bad gateway")
	rig.keeps("member", hostList(agentAt("h", far.Listener.Addr().String(), "t")))
	if _, answer := rig.call("member", "POST", "/api/docker/containers", `{"host_id":"h"}`); answer != "docker.connection_error" {
		t.Errorf("behind a proxy that cannot reach it: %q", answer)
	}

	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := closed.Addr().String()
	closed.Close()
	rig.keeps("member", hostList(agentAt("h", address, "t")))
	if _, answer := rig.call("member", "POST", "/api/docker/containers", `{"host_id":"h"}`); answer != "docker.connection_refused" {
		t.Errorf("with nothing listening: %q", answer)
	}
}

// The administrator reaches any Docker by being the administrator, so what
// answers is not asked what it is.
func TestTheAdministratorsAgentIsNotAskedWhatItIs(t *testing.T) {
	rig := newMemberRig(t)
	far := newFarEnd(t, http.StatusNotFound, "")
	rig.keeps("boss", hostList(agentAt("h", far.Listener.Addr().String(), "")))

	code, answer := rig.call("boss", "POST", "/api/docker/containers", `{"host_id":"h"}`)

	if got := far.calls(); code != http.StatusOK || !slices.Equal(got, []string{"GET /containers/json"}) {
		t.Fatalf("%d %s, calls %v", code, answer, got)
	}
}

func TestAMembersOrderIsCarriedThroughWhenTheTabIsClosed(t *testing.T) {
	rig := newMemberRig(t)
	far := newFarEnd(t, http.StatusOK, `{"status":"ok"}`)
	rig.keeps("member", hostList(agentAt("h", far.Listener.Addr().String(), "t")))

	code, answer := rig.call("member", "POST", "/gone/docker/action", `{"host_id":"h","id":"abc123def456","action":"stop"}`)

	if got := far.calls(); code != http.StatusOK || !slices.Contains(got, "POST /containers/abc123def456/stop") {
		t.Fatalf("%d %s, calls %v", code, answer, got)
	}
}

// A host saved without a token, before one was asked for, is kept and says so.
func TestAMembersAgentWithoutATokenIsKeptAndNotUsed(t *testing.T) {
	rig := newMemberRig(t)
	far := newFarEnd(t, http.StatusOK, `{"status":"ok"}`)
	address := far.Listener.Addr().String()
	rig.keeps("member", hostList(agentAt("h", address, "")))

	for _, req := range memberDockerCalls {
		code, answer := rig.call("member", "POST", req.path, req.body)
		if code != http.StatusForbidden || answer != "docker.token_required" {
			t.Errorf("%s = %d %q", req.path, code, answer)
		}
	}
	if got := far.calls(); len(got) != 0 {
		t.Errorf("it was reached: %v", got)
	}
	_, settings := rig.call("member", "GET", "/api/docker/settings", "")
	if !strings.Contains(settings, `"usable":false`) || !strings.HasPrefix(settings, `{"enabled":false`) {
		t.Errorf("settings: %s", settings)
	}

	// The list that holds it can still be saved, beside a new host.
	if code, answer := rig.call("member", "PUT", "/api/docker/settings",
		hostList(agentAt("h", address, ""), agentAt("", "10.0.0.9:2375", "new"))); code != http.StatusNoContent {
		t.Fatalf("saving the list = %d %s", code, answer)
	}
	// And typing its token brings it into use.
	if code, answer := rig.call("member", "PUT", "/api/docker/settings", hostList(agentAt("h", address, "typed"))); code != http.StatusNoContent {
		t.Fatalf("typing the token = %d %s", code, answer)
	}
	if code, answer := rig.call("member", "POST", "/api/docker/containers", `{"host_id":"h"}`); code != http.StatusOK {
		t.Errorf("with its token = %d %s", code, answer)
	}
}
