package api

import (
	"context"
	"errors"
	"fmt"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestNormaliseStatus(t *testing.T) {
	cases := map[string]string{
		"running":    "running",
		"Running":    "running",
		"paused":     "paused",
		"restarting": "restarting",
		"exited":     "stopped",
		"dead":       "stopped",
		"created":    "stopped",
		"weird":      "stopped",
	}
	for in, want := range cases {
		if got := normaliseStatus(in); got != want {
			t.Errorf("normaliseStatus(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestListContainers_ParsesMockAPI(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/containers/json" {
			t.Errorf("unexpected path %s", r.URL.Path)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"Id":"abcdef1234567890","Names":["/web"],"Image":"nginx","State":"running","Created":100,
			 "Ports":[{"PublicPort":8080,"PrivatePort":80,"Type":"tcp"},{"PublicPort":0,"PrivatePort":9000,"Type":"tcp"}]},
			{"Id":"deadbeef","Names":["/db"],"Image":"postgres","State":"exited","Created":50,"Ports":[]}
		]`))
	}))
	defer srv.Close()

	containers, err := ListContainers(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("ListContainers: %v", err)
	}
	if len(containers) != 2 {
		t.Fatalf("want 2 containers, got %d", len(containers))
	}

	web := containers[0]
	if web.ID != "abcdef123456" {
		t.Errorf("short ID: want abcdef123456, got %s", web.ID)
	}
	if web.Name != "web" {
		t.Errorf("name should strip leading slash, got %s", web.Name)
	}
	if web.Status != "running" {
		t.Errorf("status: want running, got %s", web.Status)
	}
	// Only host-exposed ports (PublicPort > 0) are kept.
	if len(web.Ports) != 1 || web.Ports[0].PublicPort != 8080 {
		t.Errorf("ports: want one exposed 8080, got %+v", web.Ports)
	}

	if containers[1].Status != "stopped" {
		t.Errorf("exited container should normalise to stopped, got %s", containers[1].Status)
	}
}

func TestUrlFromLabels(t *testing.T) {
	cases := []struct {
		name   string
		labels map[string]string
		want   string
	}{
		{"nothing to read", nil, ""},
		{"no url labels", map[string]string{"traefik.enable": "true"}, ""},
		{"homepage label", map[string]string{"homepage.href": "http://nas:8096"}, "http://nas:8096"},
		{"our own label", map[string]string{"lastboard.url": "https://plex.home"}, "https://plex.home"},
		{
			// A container may already carry homepage's label for someone else's
			// dashboard; ours is the one that wins.
			"ours wins over homepage's",
			map[string]string{"homepage.href": "http://a", "lastboard.url": "http://b"},
			"http://b",
		},
		{"blank is not a value", map[string]string{"lastboard.url": "   "}, ""},
		{
			// This ends up in an href. A container labelling itself with a
			// script URL must not become a link that runs it.
			"only http(s) is trusted",
			map[string]string{"lastboard.url": "javascript:alert(1)"},
			"",
		},
		{"no scheme, no link", map[string]string{"homepage.href": "nas:8096"}, ""},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := urlFromLabels(tc.labels); got != tc.want {
				t.Errorf("urlFromLabels(%v) = %q, want %q", tc.labels, got, tc.want)
			}
		})
	}
}

func TestListContainers_ReadsUrlLabel(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"Id":"aaa","Names":["/jellyfin"],"Image":"jellyfin","State":"running","Created":1,"Ports":[],
			 "Labels":{"homepage.href":"http://nas:8096","traefik.enable":"true"}},
			{"Id":"bbb","Names":["/redis"],"Image":"redis","State":"running","Created":1,"Ports":[],"Labels":{}}
		]`))
	}))
	defer srv.Close()

	containers, err := ListContainers(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("ListContainers: %v", err)
	}
	if containers[0].UrlHint != "http://nas:8096" {
		t.Errorf("UrlHint = %q, want http://nas:8096", containers[0].UrlHint)
	}
	if containers[1].UrlHint != "" {
		t.Errorf("a container without the label got UrlHint %q", containers[1].UrlHint)
	}
}

func TestGetContainersStats_ComputesPercentages(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		// cpuDelta=100, systemDelta=1000, cpus=2 → (100/1000)*2*100 = 20%
		// mem 50/100 → 50%
		_, _ = w.Write([]byte(`{
			"cpu_stats":{"cpu_usage":{"total_usage":200},"system_cpu_usage":2000,"online_cpus":2},
			"precpu_stats":{"cpu_usage":{"total_usage":100},"system_cpu_usage":1000},
			"memory_stats":{"usage":50,"limit":100}
		}`))
	}))
	defer srv.Close()

	all, err := GetContainersStats(context.Background(), srv.URL, []string{"abc"})
	if err != nil {
		t.Fatalf("GetContainersStats: %v", err)
	}
	stats, ok := all["abc"]
	if !ok {
		t.Fatalf("no reading for abc, got %v", all)
	}
	if stats.CPUPercent != 20 {
		t.Errorf("CPU%%: want 20, got %v", stats.CPUPercent)
	}
	if stats.MemPercent != 50 {
		t.Errorf("Mem%%: want 50, got %v", stats.MemPercent)
	}
	if stats.MemUsed != 50 || stats.MemLimit != 100 {
		t.Errorf("mem used/limit: want 50/100, got %d/%d", stats.MemUsed, stats.MemLimit)
	}
}

// A batch asks about many containers at once, so the two things that matter
// are that every id gets its own reading and that one bad container does not
// take the rest of the screen down with it.
func TestGetContainersStats_KeepsGoodReadingsWhenOneFails(t *testing.T) {
	var mu sync.Mutex
	var peak, live int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		live++
		if live > peak {
			peak = live
		}
		mu.Unlock()
		defer func() { mu.Lock(); live--; mu.Unlock() }()

		// "broken" is the one the daemon refuses to report on.
		if strings.Contains(r.URL.Path, "broken") {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		time.Sleep(20 * time.Millisecond) // long enough for overlap to show
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"cpu_stats":{"cpu_usage":{"total_usage":200},"system_cpu_usage":2000,"online_cpus":2},
			"precpu_stats":{"cpu_usage":{"total_usage":100},"system_cpu_usage":1000},
			"memory_stats":{"usage":50,"limit":100}
		}`))
	}))
	defer srv.Close()

	ids := []string{"a", "b", "broken", "c", "d", "e"}
	all, err := GetContainersStats(context.Background(), srv.URL, ids)
	if err != nil {
		t.Fatalf("GetContainersStats: %v", err)
	}

	if len(all) != len(ids)-1 {
		t.Errorf("want %d readings, got %d: %v", len(ids)-1, len(all), all)
	}
	if _, ok := all["broken"]; ok {
		t.Error("the container that failed should be absent, not zeroed")
	}
	for _, id := range []string{"a", "b", "c", "d", "e"} {
		if all[id].CPUPercent != 20 {
			t.Errorf("%s: CPU%% = %v, want 20", id, all[id].CPUPercent)
		}
	}
	if peak < 2 {
		t.Errorf("readings ran one at a time (peak concurrency %d); the batch exists to overlap them", peak)
	}
	if peak > statsParallelism {
		t.Errorf("peak concurrency %d exceeds the cap of %d", peak, statsParallelism)
	}
}

// The cap is what stops one host with many containers from opening one
// reading per container against the daemon at the same instant.
func TestGetContainersStats_RespectsParallelismCap(t *testing.T) {
	var mu sync.Mutex
	var peak, live int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		live++
		if live > peak {
			peak = live
		}
		mu.Unlock()
		time.Sleep(15 * time.Millisecond)
		mu.Lock()
		live--
		mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"cpu_stats":{"cpu_usage":{"total_usage":0},"system_cpu_usage":0},
			"precpu_stats":{"cpu_usage":{"total_usage":0},"system_cpu_usage":0},
			"memory_stats":{"usage":0,"limit":100}}`))
	}))
	defer srv.Close()

	ids := make([]string, 40)
	for i := range ids {
		ids[i] = fmt.Sprintf("c%d", i)
	}
	if _, err := GetContainersStats(context.Background(), srv.URL, ids); err != nil {
		t.Fatalf("GetContainersStats: %v", err)
	}
	if peak > statsParallelism {
		t.Errorf("peak concurrency %d exceeds the cap of %d", peak, statsParallelism)
	}
}

func TestListContainers_ErrorStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()
	if _, err := ListContainers(context.Background(), srv.URL); err == nil {
		t.Fatal("expected error on non-200 Docker response")
	}
}

// The addresses people actually have: whatever DOCKER_HOST holds, whatever
// `docker context ls` prints, and whatever they type without a scheme. Pinned
// because `tcp://` — the commonest of them — used to be turned into
// `http://tcp://host:2375` and failed four seconds later with no explanation.
func TestNewDockerClient_AcceptsDockerHostForms(t *testing.T) {
	cases := []struct {
		host string
		base string
	}{
		{"", "http://localhost"},
		{"local", "http://localhost"},
		{"LOCAL", "http://localhost"},
		{"unix:///var/run/docker.sock", "http://localhost"},
		{"unix:///run/user/1000/podman/podman.sock", "http://localhost"},
		{"tcp://192.168.1.10:2375", "http://192.168.1.10:2375"},
		{"tcp://docker.example.com:2375/", "http://docker.example.com:2375"},
		{"http://192.168.1.10:2375", "http://192.168.1.10:2375"},
		{"https://192.168.1.10:2376", "https://192.168.1.10:2376"},
		{"192.168.1.10:2375", "http://192.168.1.10:2375"},
		{"agent://192.168.1.10:2375?token=secret", "http://192.168.1.10:2375"},
	}
	for _, c := range cases {
		client, base, err := newDockerClient(c.host)
		if err != nil {
			t.Errorf("newDockerClient(%q) returned %v", c.host, err)
			continue
		}
		if client == nil {
			t.Errorf("newDockerClient(%q) returned no client", c.host)
		}
		if base != c.base {
			t.Errorf("newDockerClient(%q) base = %q, want %q", c.host, base, c.base)
		}
	}
}

// Refused by name rather than mangled into something that times out.
func TestNewDockerClient_RejectsWhatItCannotReach(t *testing.T) {
	for _, host := range []string{
		"npipe:////./pipe/docker_engine",
		"ssh://user@192.168.1.10",
		"unix://",
	} {
		if _, _, err := newDockerClient(host); err == nil {
			t.Errorf("newDockerClient(%q) accepted an address it cannot reach", host)
		}
	}
}

// Asking the same daemon again and again has to reuse one connection. Every
// call used to build a fresh client, and with it a fresh pool nobody closed: the
// widget asks every few seconds for as long as the board is open, and each ask
// left a connection (and the goroutines serving it) behind. Measured against a
// real daemon, two hundred asks took the process from 12 to 134 open files.
func TestAskingTheSameDaemonReusesItsConnection(t *testing.T) {
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[]`))
	})
	var opened atomic.Int32
	count := func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			opened.Add(1)
		}
	}

	t.Run("over TCP", func(t *testing.T) {
		opened.Store(0)
		srv := httptest.NewUnstartedServer(handler)
		srv.Config.ConnState = count
		srv.Start()
		defer srv.Close()
		for i := 0; i < 20; i++ {
			if _, err := ListContainers(context.Background(), srv.URL); err != nil {
				t.Fatal(err)
			}
		}
		if got := opened.Load(); got != 1 {
			t.Fatalf("20 calls opened %d connections, want 1", got)
		}
	})

	t.Run("over a Unix socket", func(t *testing.T) {
		opened.Store(0)
		sock := filepath.Join(t.TempDir(), "d.sock")
		ln, err := net.Listen("unix", sock)
		if err != nil {
			t.Fatal(err)
		}
		srv := &http.Server{Handler: handler, ConnState: count}
		go srv.Serve(ln)
		defer srv.Close()
		for i := 0; i < 20; i++ {
			if _, err := ListContainers(context.Background(), "unix://"+sock); err != nil {
				t.Fatal(err)
			}
		}
		if got := opened.Load(); got != 1 {
			t.Fatalf("20 calls opened %d connections, want 1", got)
		}
	})
}

// Two different daemons must not share a client: the token an agent is reached
// with is part of its address, and a client reused across them would send one
// host's token to the other.
func TestDifferentDaemonsDoNotShareAClient(t *testing.T) {
	// From an empty cache: another test may have left it one short of its bound,
	// and the bound being reached between a and a2 would make a2 a new client.
	dockerClientsMu.Lock()
	dockerClients = map[string]dockerEndpoint{}
	dockerClientsMu.Unlock()

	a, _, err := newDockerClient("agent://one.example:9?token=A")
	if err != nil {
		t.Fatal(err)
	}
	b, _, err := newDockerClient("agent://two.example:9?token=B")
	if err != nil {
		t.Fatal(err)
	}
	a2, _, _ := newDockerClient("agent://one.example:9?token=A")
	if a == b {
		t.Fatal("two hosts got the same client")
	}
	if a != a2 {
		t.Fatal("the same host got a new client")
	}
}

// The cache is for the handful of hosts a board really has. Someone trying many
// addresses while setting one up must not make it grow without end.
func TestTheClientCacheIsBounded(t *testing.T) {
	for i := 0; i < maxDockerClients*3; i++ {
		if _, _, err := newDockerClient(fmt.Sprintf("agent://h%d.example:9?token=t", i)); err != nil {
			t.Fatal(err)
		}
	}
	dockerClientsMu.Lock()
	n := len(dockerClients)
	dockerClientsMu.Unlock()
	if n > maxDockerClients {
		t.Fatalf("the cache holds %d clients, the bound is %d", n, maxDockerClients)
	}
}

// A container id comes from the browser and goes into the path of a request to
// the daemon. Unescaped, an id containing "?" turns the rest of the path into a
// query string, and a POST meant for /containers/<id>/stop lands somewhere else.
func TestAContainerIDStaysOneSegmentOfThePath(t *testing.T) {
	var gotURI string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotURI = r.RequestURI
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	if err := ContainerAction(context.Background(), srv.URL, "x/../../volumes/prune?", "stop"); err != nil {
		t.Fatalf("action: %v", err)
	}
	want := "/containers/x%2F..%2F..%2Fvolumes%2Fprune%3F/stop"
	if gotURI != want {
		t.Fatalf("the daemon was asked for %q, want %q", gotURI, want)
	}

	// And the stats request, which takes the ids from the same place.
	if _, err := GetContainersStats(context.Background(), srv.URL, []string{"x/../y?"}); err != nil {
		t.Fatalf("stats: %v", err)
	}
	if want := "/containers/x%2F..%2Fy%3F/stats?stream=false&one-shot=true"; gotURI != want {
		t.Fatalf("stats asked the daemon for %q, want %q", gotURI, want)
	}

	// A plain id is untouched.
	if err := ContainerAction(context.Background(), srv.URL, "abcdef123456", "restart"); err != nil {
		t.Fatal(err)
	}
	if gotURI != "/containers/abcdef123456/restart" {
		t.Fatalf("a plain id was changed: %q", gotURI)
	}
}

// What the list says about a container's own check and how it ended comes from
// the status line the daemon writes, so the lines tested here are the daemon's.
func TestHealthAndExitCodeAreReadFromTheStatusLine(t *testing.T) {
	ptr := func(n int) *int { return &n }
	cases := []struct {
		status string
		health string
		exit   *int
	}{
		{"Up 6 days (healthy)", "healthy", nil},
		{"Up 5 hours (unhealthy)", "unhealthy", nil}, // "healthy" is inside it: the longer word has to win
		{"Up 2 seconds (health: starting)", "starting", nil},
		{"Up 6 days", "", nil},
		{"Up 4 hours (Paused)", "", nil},
		{"Exited (137) 40 minutes ago", "", ptr(137)},
		{"Exited (0) About an hour ago", "", ptr(0)},
		{"Restarting (1) 12 seconds ago", "", ptr(1)},
		{"Created", "", nil},
		{"", "", nil},
		// Not a status line: nothing in the middle of a sentence counts as an exit.
		{"The job Exited (9) badly", "", nil},
	}
	for _, c := range cases {
		if got := healthFromStatus(c.status); got != c.health {
			t.Errorf("healthFromStatus(%q) = %q, want %q", c.status, got, c.health)
		}
		got := exitCodeFromStatus(c.status)
		switch {
		case got == nil && c.exit != nil, got != nil && c.exit == nil, got != nil && *got != *c.exit:
			t.Errorf("exitCodeFromStatus(%q) = %v, want %v", c.status, got, c.exit)
		}
	}
}

func TestListContainers_CarriesHealthExitCodeAndProject(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"Id":"aaaaaaaaaaaaaaaa","Names":["/app"],"Image":"app","State":"running","Status":"Up 5 hours (unhealthy)","Created":1,"Ports":[],
			 "Labels":{"com.docker.compose.project":"media","com.example.other":"ignored"}},
			{"Id":"bbbbbbbbbbbbbbbb","Names":["/job"],"Image":"job","State":"exited","Status":"Exited (137) 40 minutes ago","Created":2,"Ports":[]},
			{"Id":"cccccccccccccccc","Names":["/plain"],"Image":"plain","State":"running","Status":"Up 1 hour","Created":3,"Ports":[]}
		]`))
	}))
	defer srv.Close()

	list, err := ListContainers(context.Background(), srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	if list[0].Health != "unhealthy" || list[0].Project != "media" || list[0].ExitCode != nil {
		t.Errorf("first: %+v", list[0])
	}
	if list[1].ExitCode == nil || *list[1].ExitCode != 137 || list[1].Health != "" || list[1].Project != "" {
		t.Errorf("second: %+v", list[1])
	}
	if list[2].Health != "" || list[2].ExitCode != nil || list[2].Project != "" {
		t.Errorf("a container with nothing to say carries nothing: %+v", list[2])
	}
}

func TestAProjectLabelIsKeptShort(t *testing.T) {
	long := strings.Repeat("あ", 200)
	got := projectFromLabels(map[string]string{projectLabel: "  " + long + "  "})
	if n := len([]rune(got)); n != maxProjectLen {
		t.Errorf("a long label is cut to %d characters, got %d", maxProjectLen, n)
	}
	if projectFromLabels(nil) != "" || projectFromLabels(map[string]string{"x": "y"}) != "" {
		t.Error("no label, no project")
	}
}

func TestProxyUrlFromLabels(t *testing.T) {
	cases := []struct {
		name   string
		labels map[string]string
		want   string
	}{
		{"nothing to read", nil, ""},
		{"no proxy labels", map[string]string{"com.docker.compose.project": "media"}, ""},
		{"a traefik rule", map[string]string{"traefik.http.routers.plex.rule": "Host(`plex.example.com`)"}, "https://plex.example.com"},
		{"the first host of several", map[string]string{"traefik.http.routers.a.rule": "Host(`a.example.com`) || Host(`b.example.com`)"}, "https://a.example.com"},
		{"a host with a path rule beside it", map[string]string{"traefik.http.routers.a.rule": "Host(`a.example.com`) && PathPrefix(`/api`)"}, "https://a.example.com"},
		{"a rule with no host in it", map[string]string{"traefik.http.routers.a.rule": "PathPrefix(`/api`)"}, ""},
		{"a regular expression is not an address", map[string]string{"traefik.http.routers.a.rule": "HostRegexp(`{sub:.+}.example.com`)"}, ""},
		{"a label that is not a router rule", map[string]string{"traefik.http.services.a.rule": "Host(`a.example.com`)"}, ""},
		{"a caddy site", map[string]string{"caddy": "plex.example.com"}, "https://plex.example.com"},
		{"a caddy site with its scheme", map[string]string{"caddy": "http://plex.lan"}, "http://plex.lan"},
		{"a caddy site with a port", map[string]string{"caddy": "plex.lan:8443"}, "https://plex.lan:8443"},
		{"the first caddy address of a list", map[string]string{"caddy": "a.example.com, b.example.com"}, "https://a.example.com"},
		{"a numbered caddy label", map[string]string{"caddy_1": "b.example.com"}, "https://b.example.com"},
		{"a caddy placeholder", map[string]string{"caddy": "{{upstreams 80}}"}, ""},
		{"a caddy port alone", map[string]string{"caddy": ":8080"}, ""},
		{"a caddy wildcard", map[string]string{"caddy": "*.example.com"}, ""},
		{"a caddy directive is not a site", map[string]string{"caddy.reverse_proxy": "{{upstreams 80}}"}, ""},
		{
			// This ends up in a box a person reads, and then an href: a label
			// is free to hold anything, and only a host name becomes an address.
			"nothing that is not a host name",
			map[string]string{"caddy": "javascript:alert(1)", "traefik.http.routers.a.rule": "Host(`a b`)"},
			"",
		},
		{"traefik is read before caddy", map[string]string{"caddy": "c.example.com", "traefik.http.routers.a.rule": "Host(`t.example.com`)"}, "https://t.example.com"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := proxyUrlFromLabels(tc.labels); got != tc.want {
				t.Errorf("proxyUrlFromLabels(%v) = %q, want %q", tc.labels, got, tc.want)
			}
		})
	}
}

// The same container always gives the same answer, however the map is walked.
func TestProxyUrlFromLabelsIsStable(t *testing.T) {
	labels := map[string]string{
		"traefik.http.routers.b.rule": "Host(`b.example.com`)",
		"traefik.http.routers.a.rule": "Host(`a.example.com`)",
		"traefik.http.routers.c.rule": "Host(`c.example.com`)",
	}
	for i := 0; i < 50; i++ {
		if got := proxyUrlFromLabels(labels); got != "https://a.example.com" {
			t.Fatalf("run %d gave %q", i, got)
		}
	}
}

func TestListContainers_CarriesWhereAPortIsPublishedAndHowTheNetworkIs(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[
			{"Id":"aaa","Names":["/web"],"Image":"nginx","State":"running","Created":1,
			 "Ports":[{"IP":"0.0.0.0","PrivatePort":80,"PublicPort":8080,"Type":"tcp"},
			          {"IP":"127.0.0.1","PrivatePort":9000,"PublicPort":9000,"Type":"tcp"},
			          {"PrivatePort":53,"Type":"udp"}],
			 "Labels":{"traefik.http.routers.web.rule":"Host(` + "`web.example.com`" + `)"},
			 "HostConfig":{"NetworkMode":"bridge"}},
			{"Id":"bbb","Names":["/jelly"],"Image":"jellyfin","State":"running","Created":1,"Ports":[],
			 "Labels":{},"HostConfig":{"NetworkMode":"host"}}
		]`))
	}))
	defer srv.Close()

	containers, err := ListContainers(context.Background(), srv.URL)
	if err != nil {
		t.Fatalf("ListContainers: %v", err)
	}
	if got := containers[0].Ports; len(got) != 2 || got[0].IP != "0.0.0.0" || got[1].IP != "127.0.0.1" {
		t.Errorf("the published ports should keep their addresses, got %+v", got)
	}
	if containers[0].NetworkMode != "bridge" || containers[1].NetworkMode != "host" {
		t.Errorf("network modes = %q and %q", containers[0].NetworkMode, containers[1].NetworkMode)
	}
	if containers[0].ProxyUrl != "https://web.example.com" || containers[1].ProxyUrl != "" {
		t.Errorf("proxy addresses = %q and %q", containers[0].ProxyUrl, containers[1].ProxyUrl)
	}
	// The label a person wrote for a dashboard is untouched by all this.
	if containers[0].UrlHint != "" {
		t.Errorf("a proxy rule leaked into UrlHint: %q", containers[0].UrlHint)
	}
}

func TestLabelHint(t *testing.T) {
	cases := []struct {
		name   string
		labels map[string]string
		what   string
		want   string
	}{
		{"nothing", nil, "name", ""},
		{"ours", map[string]string{"lastboard.name": "Plex"}, "name", "Plex"},
		{"homepage's", map[string]string{"homepage.name": "Plex"}, "name", "Plex"},
		{"ours wins over homepage's", map[string]string{"homepage.name": "A", "lastboard.name": "B"}, "name", "B"},
		{"blank is not a value, so the next one is read", map[string]string{"lastboard.name": "  ", "homepage.name": "A"}, "name", "A"},
		{"trimmed", map[string]string{"lastboard.group": "  Media  "}, "group", "Media"},
		{"what is asked for", map[string]string{"lastboard.name": "N", "lastboard.icon": "plex"}, "icon", "plex"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := labelHint(tc.labels, tc.what, 60); got != tc.want {
				t.Errorf("labelHint(%v, %q) = %q, want %q", tc.labels, tc.what, got, tc.want)
			}
		})
	}
	long := strings.Repeat("ぜ", 100)
	if got := labelHint(map[string]string{"lastboard.name": long}, "name", 60); len([]rune(got)) != 60 {
		t.Errorf("a long label was cut to %d characters, want 60 (counted as characters, not bytes)", len([]rune(got)))
	}
}

func TestListContainers_CarriesWhatTheContainerSaysAboutItself(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`[{"Id":"aaa","Names":["/jelly"],"Image":"jellyfin","State":"running","Created":1,"Ports":[],
			"Labels":{"lastboard.name":"Jellyfin","homepage.icon":"jellyfin","lastboard.group":"Media","traefik.enable":"true"}}]`))
	}))
	defer srv.Close()
	containers, err := ListContainers(context.Background(), srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	c := containers[0]
	if c.HintName != "Jellyfin" || c.HintIcon != "jellyfin" || c.HintGroup != "Media" {
		t.Errorf("hints = %q, %q, %q", c.HintName, c.HintIcon, c.HintGroup)
	}
}

// What Podman's Docker-compatible list returned for a pod holding one container
// (read from a real Podman 6.2): the infra entry has no image and shares the
// pod's published port with the container that runs something.
func TestAPodsInfraContainerIsNotListed(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`[
			{"Id":"aaaaaaaaaaaaaaaa","Names":["/4e28cd027619-infra"],"Image":"","State":"running","Status":"Up 3 seconds",
			 "Ports":[{"PublicPort":18081,"PrivatePort":8081,"Type":"tcp","IP":"127.0.0.1"}]},
			{"Id":"bbbbbbbbbbbbbbbb","Names":["/web"],"Image":"docker.io/library/alpine:3.24","State":"running","Status":"Up 3 seconds",
			 "Ports":[{"PublicPort":18081,"PrivatePort":8081,"Type":"tcp","IP":"127.0.0.1"}]},
			{"Id":"cccccccccccccccc","Names":["/my-infra"],"Image":"nginx:alpine","State":"running","Status":"Up 3 seconds"}]`))
	}))
	defer srv.Close()
	containers, err := ListContainers(context.Background(), srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, c := range containers {
		names = append(names, c.Name)
	}
	// The placeholder is gone; a container that merely ends in "-infra" but has an image stays.
	if len(names) != 2 || names[0] != "web" || names[1] != "my-infra" {
		t.Errorf("listed %v, want [web my-infra]", names)
	}
}

func TestHealthOfReadsPodmansField(t *testing.T) {
	withHealth := func(state, status, health string) dockerAPIContainer {
		c := dockerAPIContainer{State: state, Status: status}
		c.Health.Status = health
		return c
	}
	cases := []struct {
		name string
		c    dockerAPIContainer
		want string
	}{
		{"docker, in the status line", withHealth("running", "Up 5 hours (unhealthy)", ""), "unhealthy"},
		{"podman, unhealthy in the field", withHealth("running", "Up 6 seconds", "unhealthy"), "unhealthy"},
		{"podman, healthy", withHealth("running", "Up 6 seconds", "healthy"), "healthy"},
		{"podman, no check", withHealth("running", "Up 6 seconds", "none"), ""},
		{"a stopped container has no verdict", withHealth("exited", "Exited (1) 2 seconds ago", "unhealthy"), ""},
	}
	for _, tc := range cases {
		if got := healthOf(tc.c); got != tc.want {
			t.Errorf("%s: got %q, want %q", tc.name, got, tc.want)
		}
	}
}

// A socket is this machine. A connection to it opened for the administrator is
// kept, and must not carry a request made for an account that may not reach it.
func TestAKeptConnectionToASocketServesNoInternetOnlyRequest(t *testing.T) {
	socket := filepath.Join(t.TempDir(), "d.sock")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatal(err)
	}
	srv := &httptest.Server{Listener: listener, Config: &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`[]`))
	})}}
	srv.Start()
	defer srv.Close()

	if _, err := ListContainers(context.Background(), "unix://"+socket); err != nil {
		t.Fatalf("the socket does not answer: %v", err)
	}
	if _, err := ListContainers(util.InternetOnly(context.Background()), "unix://"+socket); !errors.Is(err, util.ErrLocalAddress) {
		t.Errorf("an internet-only request was answered by the socket: %v", err)
	}
}

// A container that ignores SIGTERM is killed by the daemon after its grace
// period (ten seconds by default), and only then does the daemon answer the
// stop. Giving up on that answer at the time of a read reported an error for a
// container that did stop; an order waits longer than a question does.
func TestAnOrderToAContainerOutlastsTheTimeOfAQuestion(t *testing.T) {
	oldCall, oldOrder := dockerCallTimeout, dockerOrderTimeout
	dockerCallTimeout, dockerOrderTimeout = 100*time.Millisecond, 5*time.Second
	t.Cleanup(func() { dockerCallTimeout, dockerOrderTimeout = oldCall, oldOrder })

	slow := 400 * time.Millisecond
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		time.Sleep(slow)
		if strings.HasSuffix(r.URL.Path, "/json") {
			w.Write([]byte("[]"))
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer srv.Close()

	for _, action := range []string{"stop", "restart", "start"} {
		if err := ContainerAction(context.Background(), srv.URL, "abc", action); err != nil {
			t.Errorf("%s: gave up on a daemon that was still stopping the container: %v", action, err)
		}
	}
	// The same wait on a question is still a failure: the longer time is for orders only.
	if _, err := ListContainers(context.Background(), srv.URL); err == nil {
		t.Error("a read that took longer than the time of a question was waited for")
	}
}
