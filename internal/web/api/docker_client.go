package api

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// dockerSocketPath is the default Unix socket used to communicate with the
// local Docker Engine. Mount it read-only in docker-compose.yml to enable
// the Docker widget without granting write access.
const dockerSocketPath = "/var/run/docker.sock"

// errDockerUnauthorized is a host that answered and refused the credentials —
// for an agent, a wrong or missing token. It is kept apart from every other
// failure because the fix is in the widget's settings, not in the network:
// shown as "could not connect", it sent people to check a firewall that was fine.
var errDockerUnauthorized = errors.New("docker.unauthorized")

// agentTransport injects an Authorization: Bearer header on every request
// so that ListContainers / GetContainerStats / ContainerAction work unchanged
// against the Lastboard Agent running on a remote host.
//
// Only on requests to the agent's own host. A transport adds its header again on
// every hop, so a redirect to another server would have carried the token there;
// the client's redirect policy no longer follows one, and this keeps the token
// home even if something else ever does.
type agentTransport struct {
	token     string
	host      string
	transport http.RoundTripper
}

func (t *agentTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	req = req.Clone(req.Context())
	if strings.EqualFold(req.URL.Hostname(), t.host) {
		req.Header.Set("Authorization", "Bearer "+t.token)
	}
	return t.transport.RoundTrip(req)
}

// hostnameOf is the host part of an address, without port or brackets; empty
// when the address does not parse, which then matches nothing.
func hostnameOf(address string) string {
	u, err := url.Parse(address)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

// ─── Public Types ──────────────────────────────────────────────────────────────

// DockerPort holds a single port mapping exposed by a container.
type DockerPort struct {
	PublicPort  uint16 `json:"PublicPort"`
	PrivatePort uint16 `json:"PrivatePort"`
	Type        string `json:"Type"`
	// IP is the address the port is published on: "0.0.0.0" or "::" for every
	// interface, "127.0.0.1" for the machine alone. A port bound to the machine
	// alone is not one a browser elsewhere can reach.
	IP string `json:"IP"`
}

// DockerContainer holds the normalised representation of a Docker container.
type DockerContainer struct {
	ID      string // Short 12-char container ID
	Name    string // Name without leading "/"
	Image   string
	Status  string // "running" | "stopped" | "paused" | "exited" | "restarting"
	State   string // Raw state string returned by Docker
	Created int64
	Ports   []DockerPort // Host-exposed port mappings
	// UrlHint is the address the container labels itself with, when it does.
	// Only the two keys we understand are carried: a container can hold dozens
	// of labels (reverse-proxy rules, build metadata) and none of the rest is
	// the browser's business.
	UrlHint string
	// Health is what the container's own check says: "healthy", "unhealthy" or
	// "starting". Empty when it has no check, which is most containers.
	Health string
	// ExitCode is how a container that stopped, or keeps restarting, last ended.
	// Nil for one that is running, or when the daemon does not say.
	ExitCode *int
	// Project is the Compose project the container was started by, if any.
	Project string
	// NetworkMode is how the container is attached to the network: "host"
	// means it publishes no ports at all, because it shares the machine's own.
	NetworkMode string
	// HintName, HintIcon and HintGroup are what the container says about itself for a
	// dashboard (`lastboard.*`, then `homepage.*`): the name to show, an icon
	// (a library name or an address) and the section it belongs in. Empty when it
	// says nothing. They only suggest: a person looks them over before anything is made.
	HintName  string
	HintIcon  string
	HintGroup string
	// ProxyUrl is the address a reverse proxy serves it on, read from its
	// Traefik or Caddy labels. It is separate from UrlHint on purpose: a label
	// written for a dashboard is the author's word, this is a guess at where a
	// proxy puts the container, and only the service detector uses it.
	ProxyUrl string
}

// DockerStats holds CPU and memory metrics for a running container.
type DockerStats struct {
	CPUPercent float64
	MemPercent float64
	MemUsed    uint64
	MemLimit   uint64
	// NetRx and NetTx are the bytes the container has received and sent over all its
	// interfaces since it started, as the daemon counts them: a total, not a rate, and
	// back to zero when the container is. HasNet is false when the daemon gave no
	// interfaces at all (a container on the host's own network, or an engine that
	// does not report them), so a zero that means "none" is not drawn as a reading.
	NetRx  uint64
	NetTx  uint64
	HasNet bool
}

// ─── Private Helper ────────────────────────────────────────────────────────────

// dockerIdleTimeout is how long an unused connection to a daemon is kept.
const dockerIdleTimeout = 90 * time.Second

// maxDockerClients bounds the cache below. A handful of hosts is the normal
// case; the bound is for the person who tries many addresses while setting one up.
const maxDockerClients = 32

type dockerEndpoint struct {
	client *http.Client
	base   string
}

var (
	dockerClientsMu sync.Mutex
	dockerClients   = map[string]dockerEndpoint{}
)

// newDockerClient returns the client for a daemon, the same one every time it is
// asked for the same address.
//
// It used to build a new client on every call, and with it a new connection pool
// that nobody closed: the widget asks every few seconds for as long as the board
// is open, and each ask left a connection and the goroutines serving it behind
// (measured against a real daemon: two hundred asks took the process from 12 to
// 134 open files). One client per address means one pooled connection, reused.
//
// The address includes the agent's token, so two hosts never share a client and
// one host's token is never sent to another.
func newDockerClient(hostURL string) (*http.Client, string, error) {
	dockerClientsMu.Lock()
	defer dockerClientsMu.Unlock()

	if e, ok := dockerClients[hostURL]; ok {
		return e.client, e.base, nil
	}
	client, base, err := buildDockerClient(hostURL)
	if err != nil {
		return nil, "", err
	}
	if len(dockerClients) >= maxDockerClients {
		for _, old := range dockerClients {
			old.client.CloseIdleConnections()
		}
		dockerClients = map[string]dockerEndpoint{}
	}
	dockerClients[hostURL] = dockerEndpoint{client: client, base: base}
	return client, base, nil
}

// dockerCallTimeout is how long a question to a daemon (a list, a reading) is
// waited for. dockerOrderTimeout is for an order to a container: the daemon
// answers a stop or a restart only once the container is down, and one that
// ignores SIGTERM is killed after the daemon's ten seconds of grace, so an
// answer within the time of a question would never come. Variables so the tests
// do not have to wait for them.
var (
	dockerCallTimeout  = 10 * time.Second
	dockerOrderTimeout = 60 * time.Second
)

// buildDockerClient returns a configured *http.Client and the base URL to use
// for the given hostURL.
//
// The schemes Docker itself uses in DOCKER_HOST are understood, so an address
// copied from a Docker guide or from `docker context ls` works as written:
//
//   - "" or "local"          → Unix socket at dockerSocketPath
//   - "unix:///path/to.sock" → that Unix socket
//   - "tcp://host:port"      → plain TCP, the form DOCKER_HOST uses
//   - "http://host:port"     → the same thing, spelt the other way
//   - "https://host:port"    → TCP with TLS (InsecureSkipVerify: true)
//   - "agent://host?token"   → plain HTTP with an Authorization: Bearer header
//   - "host:port"            → plain TCP, for an address typed without a scheme
//
// "npipe://" and "ssh://" are refused by name rather than mangled: both are
// valid DOCKER_HOST values that this cannot reach, and saying so beats a
// four-second timeout and "could not connect".
func buildDockerClient(hostURL string) (*http.Client, string, error) {
	timeout := dockerCallTimeout

	// A Unix socket, wherever it lives.
	unixClient := func(socket string) *http.Client {
		transport := util.ByReach(func() *http.Transport {
			return &http.Transport{
				MaxIdleConnsPerHost: statsParallelism,
				IdleConnTimeout:     dockerIdleTimeout,
				DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
					return util.NewDialer(timeout, 0).DialContext(ctx, "unix", socket)
				},
			}
		})
		return &http.Client{Transport: transport, Timeout: timeout, CheckRedirect: util.KeepToOrigin}
	}

	switch {
	case hostURL == "" || strings.EqualFold(hostURL, "local"):
		// Docker requires a dummy HTTP host; the real routing happens via the socket.
		return unixClient(dockerSocketPath), "http://localhost", nil

	case strings.HasPrefix(hostURL, "unix://"):
		socket := strings.TrimPrefix(hostURL, "unix://")
		if socket == "" {
			return nil, "", fmt.Errorf("docker.invalid_host")
		}
		return unixClient(socket), "http://localhost", nil

	case strings.HasPrefix(hostURL, "npipe://"), strings.HasPrefix(hostURL, "ssh://"):
		// Both are legitimate DOCKER_HOST values, and neither is reachable from
		// here: a Windows named pipe is not on this machine, and an SSH tunnel
		// would have to be set up outside Lastboard.
		return nil, "", fmt.Errorf("docker.unsupported_scheme")

	case strings.HasPrefix(hostURL, "agent://"):
		// Strip scheme to get "host:port?token=secret"
		raw := strings.TrimPrefix(hostURL, "agent://")
		host := raw
		token := ""
		tlsOn := false
		if idx := strings.IndexByte(raw, '?'); idx >= 0 {
			host = raw[:idx]
			// url.ParseQuery handles percent-decoding and multiple params correctly.
			if q, err := url.ParseQuery(raw[idx+1:]); err == nil {
				token = q.Get("token")
				tlsOn = q.Get("tls") == "1"
			}
		}
		// tls=1 is an agent reached over HTTPS — almost always a reverse proxy
		// in front of it, which is where the guide suggests putting one. The
		// agent itself speaks plain HTTP; the proxy holds the certificate. It
		// is verified as leniently as the Remote TLS type, for the same reason:
		// self-signed certificates and internal CAs are normal here.
		scheme, tlsCfg := "http://", (*tls.Config)(nil)
		if tlsOn {
			scheme, tlsCfg = "https://", &tls.Config{InsecureSkipVerify: true} //nolint:gosec
		}
		base := scheme + strings.TrimRight(host, "/")
		transport := &agentTransport{
			token:     token,
			host:      hostnameOf(base),
			transport: pooledTransport(tlsCfg),
		}
		client := &http.Client{Transport: transport, Timeout: timeout, CheckRedirect: util.KeepToOrigin}
		return client, base, nil

	case strings.HasPrefix(hostURL, "https://"):
		transport := pooledTransport(&tls.Config{InsecureSkipVerify: true}) //nolint:gosec
		client := &http.Client{Transport: transport, Timeout: timeout, CheckRedirect: util.KeepToOrigin}
		return client, strings.TrimRight(hostURL, "/"), nil

	default:
		// Plain TCP. `tcp://` is what DOCKER_HOST uses and what every Docker
		// guide writes, so it is translated rather than left to fall through —
		// prepending http:// to it produced `http://tcp://host:2375`, which
		// fails four seconds later with nothing to explain why.
		base := strings.TrimPrefix(hostURL, "tcp://")
		if !strings.HasPrefix(base, "http://") {
			base = "http://" + base
		}
		client := &http.Client{Transport: pooledTransport(nil), Timeout: timeout, CheckRedirect: util.KeepToOrigin}
		return client, strings.TrimRight(base, "/"), nil
	}
}

// pooledTransport builds a transport that will keep as many idle connections
// to the daemon as we ask questions in parallel, apart for the accounts that may
// only reach the internet (see util.ByReach).
//
// The stock default keeps two. A batch of stats reads is the only place we
// talk to one host many times at once, and with the default the other six
// would dial and hang up on every pass — the pool exists precisely so they
// don't.
func pooledTransport(tlsCfg *tls.Config) http.RoundTripper {
	return util.ByReach(func() *http.Transport {
		return &http.Transport{
			Proxy:               http.ProxyFromEnvironment,
			TLSClientConfig:     tlsCfg.Clone(),
			MaxIdleConns:        statsParallelism * 2,
			MaxIdleConnsPerHost: statsParallelism,
			IdleConnTimeout:     dockerIdleTimeout,
			DialContext:         util.NewDialer(10*time.Second, 30*time.Second).DialContext,
		}
	})
}

// dockerGet asks a daemon under ctx, which carries what the account asking may
// reach: every call to a daemon goes through this or builds its request with it.
func dockerGet(ctx context.Context, client *http.Client, target string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	return client.Do(req)
}

// ─── ListContainers ────────────────────────────────────────────────────────────

// dockerAPIPort mirrors one entry in the "Ports" array returned by the Docker API.
type dockerAPIPort struct {
	IP          string `json:"IP"`
	PublicPort  uint16 `json:"PublicPort"`
	PrivatePort uint16 `json:"PrivatePort"`
	Type        string `json:"Type"`
}

// dockerAPIContainer is the raw shape returned by GET /containers/json.
type dockerAPIContainer struct {
	Id      string            `json:"Id"`
	Names   []string          `json:"Names"`
	Image   string            `json:"Image"`
	State   string            `json:"State"`
	Status  string            `json:"Status"`
	Created int64             `json:"Created"`
	Ports   []dockerAPIPort   `json:"Ports"`
	Labels  map[string]string `json:"Labels"`

	HostConfig struct {
		NetworkMode string `json:"NetworkMode"`
	} `json:"HostConfig"`

	// Podman reports the result of a container's own check here and leaves it
	// out of Status; Docker writes it into Status and has no such field.
	Health struct {
		Status string `json:"Status"`
	} `json:"Health"`
}

// urlLabelKeys are read in order: the first one present wins. `lastboard.url`
// comes first so an instance can override a label a container already carries
// for someone else's dashboard.
var urlLabelKeys = []string{"lastboard.url", "homepage.href"}

// urlFromLabels returns the address a container advertises, if any.
//
// Only http(s) is accepted: this value ends up in an href, and a container is
// free to label itself with anything.
func urlFromLabels(labels map[string]string) string {
	for _, key := range urlLabelKeys {
		v := strings.TrimSpace(labels[key])
		if v == "" {
			continue
		}
		if strings.HasPrefix(v, "http://") || strings.HasPrefix(v, "https://") {
			return v
		}
	}
	return ""
}

const (
	maxHintNameLen = 60
	maxHintIconLen = 512
)

// labelHint reads one thing a container says about itself: `lastboard.<what>`
// first, so an instance can override a label written for someone else's
// dashboard, then `homepage.<what>`. It is cut to a length a card can show.
func labelHint(labels map[string]string, what string, max int) string {
	for _, prefix := range []string{"lastboard.", "homepage."} {
		v := strings.TrimSpace(labels[prefix+what])
		if v == "" {
			continue
		}
		if r := []rune(v); len(r) > max {
			v = string(r[:max])
		}
		return v
	}
	return ""
}

// projectLabel is what Compose, and Podman's compose, stamp on every container
// they start. It is the only label besides the two URL ones that is carried.
const projectLabel = "com.docker.compose.project"

// maxProjectLen keeps a label somebody wrote by hand from becoming a wall of
// text on a card.
const maxProjectLen = 64

// projectFromLabels returns the Compose project of a container, if it has one.
func projectFromLabels(labels map[string]string) string {
	v := strings.TrimSpace(labels[projectLabel])
	if r := []rune(v); len(r) > maxProjectLen {
		v = string(r[:maxProjectLen])
	}
	return v
}

// exitedPattern reads how a container ended out of the status line the daemon
// writes for it: "Exited (137) 40 minutes ago", "Restarting (1) 12 seconds ago".
var exitedPattern = regexp.MustCompile(`^(?:Exited|Restarting) \((-?\d+)\)`)

// healthFromStatus reads the result of a container's own check out of the
// status line: "Up 6 days (healthy)", "Up 5 hours (unhealthy)",
// "Up 2 seconds (health: starting)". The daemon writes these in English whatever
// the host's language is, which is what makes reading them safe.
func healthFromStatus(status string) string {
	s := strings.ToLower(status)
	switch {
	case strings.Contains(s, "(unhealthy)"):
		return "unhealthy"
	case strings.Contains(s, "(healthy)"):
		return "healthy"
	case strings.Contains(s, "(health: starting)"):
		return "starting"
	}
	return ""
}

// healthOf is the result of a container's own check, from wherever the engine
// says it: the status line for Docker, the Health field for Podman. Only a
// container that is running has one worth showing.
func healthOf(c dockerAPIContainer) string {
	if h := healthFromStatus(c.Status); h != "" {
		return h
	}
	if !strings.EqualFold(c.State, "running") {
		return ""
	}
	switch strings.ToLower(c.Health.Status) {
	case "healthy", "unhealthy", "starting":
		return strings.ToLower(c.Health.Status)
	}
	return ""
}

// exitCodeFromStatus returns how a stopped or restarting container last ended,
// or nil when the status line does not say.
func exitCodeFromStatus(status string) *int {
	m := exitedPattern.FindStringSubmatch(strings.TrimSpace(status))
	if m == nil {
		return nil
	}
	n, err := strconv.Atoi(m[1])
	if err != nil {
		return nil
	}
	return &n
}

// normaliseStatus maps Docker's raw container state to the set of values
// expected by the caller.
func normaliseStatus(state string) string {
	switch strings.ToLower(state) {
	case "running":
		return "running"
	case "paused":
		return "paused"
	case "restarting":
		return "restarting"
	case "exited", "stopped", "dead", "removing", "created":
		return "stopped"
	default:
		return "stopped"
	}
}

// isPodInfra reports whether a listed container is the placeholder Podman
// starts for a pod, which holds the pod's network and ports and runs nothing
// of its own. Podman's Docker-compatible list does not mark it: it is the one
// entry with no image, named `<id>-infra`. It is left out because the pod's own
// containers already show the pod's published ports, so keeping it would count
// every pod as one more container and propose the same service twice.
func isPodInfra(image, name string) bool {
	return image == "" && strings.HasSuffix(name, "-infra")
}

// ListContainers fetches all containers (running and stopped) from the Docker
// Engine at hostURL and returns them as normalised DockerContainer values.
func ListContainers(ctx context.Context, hostURL string) ([]DockerContainer, error) {
	client, base, err := newDockerClient(hostURL)
	if err != nil {
		return nil, fmt.Errorf("docker: build client: %w", err)
	}

	resp, err := dockerGet(ctx, client, base+"/containers/json?all=true")
	if err != nil {
		return nil, fmt.Errorf("docker: GET /containers/json: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusUnauthorized {
		return nil, errDockerUnauthorized
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("docker: GET /containers/json returned %d", resp.StatusCode)
	}

	var raw []dockerAPIContainer
	if err := decodeLimited(resp.Body, dockerMaxAnswer, &raw); err != nil {
		return nil, fmt.Errorf("docker: decode containers: %w", err)
	}

	containers := make([]DockerContainer, 0, len(raw))
	for _, c := range raw {
		name := ""
		if len(c.Names) > 0 {
			name = strings.TrimPrefix(c.Names[0], "/")
		}
		if isPodInfra(c.Image, name) {
			continue
		}

		// Short ID: first 12 hex chars.
		shortID := c.Id
		if len(shortID) > 12 {
			shortID = shortID[:12]
		}

		// Build port list — only include host-exposed ports (PublicPort > 0).
		var ports []DockerPort
		for _, p := range c.Ports {
			if p.PublicPort > 0 {
				ports = append(ports, DockerPort{
					PublicPort:  p.PublicPort,
					PrivatePort: p.PrivatePort,
					Type:        p.Type,
					IP:          p.IP,
				})
			}
		}
		if ports == nil {
			ports = []DockerPort{}
		}

		containers = append(containers, DockerContainer{
			ID:       shortID,
			Name:     name,
			Image:    c.Image,
			State:    c.State,
			Status:   normaliseStatus(c.State),
			Created:  c.Created,
			Ports:    ports,
			UrlHint:  urlFromLabels(c.Labels),
			Health:   healthOf(c),
			ExitCode: exitCodeFromStatus(c.Status),
			Project:  projectFromLabels(c.Labels),

			NetworkMode: c.HostConfig.NetworkMode,
			ProxyUrl:    proxyUrlFromLabels(c.Labels),
			HintName:    labelHint(c.Labels, "name", maxHintNameLen),
			HintIcon:    labelHint(c.Labels, "icon", maxHintIconLen),
			HintGroup:   labelHint(c.Labels, "group", maxProjectLen),
		})
	}
	return containers, nil
}

// ─── GetContainerStats ─────────────────────────────────────────────────────────

// dockerAPIStats mirrors the relevant part of the stats JSON returned by Docker.
type dockerAPIStats struct {
	CPUStats struct {
		CPUUsage struct {
			TotalUsage uint64 `json:"total_usage"`
		} `json:"cpu_usage"`
		SystemCPUUsage uint64 `json:"system_cpu_usage"`
		OnlineCPUs     int    `json:"online_cpus"`
	} `json:"cpu_stats"`

	PreCPUStats struct {
		CPUUsage struct {
			TotalUsage uint64 `json:"total_usage"`
		} `json:"cpu_usage"`
		SystemCPUUsage uint64 `json:"system_cpu_usage"`
	} `json:"precpu_stats"`

	MemoryStats struct {
		Usage uint64 `json:"usage"`
		Limit uint64 `json:"limit"`
		// What of the usage is files the kernel keeps at hand and gives back
		// when asked: the first name under cgroup v1, the second under v2.
		Stats struct {
			TotalInactiveFile uint64 `json:"total_inactive_file"`
			InactiveFile      uint64 `json:"inactive_file"`
		} `json:"stats"`
	} `json:"memory_stats"`

	// Networks is one entry per interface, keyed by its name.
	Networks map[string]struct {
		RxBytes uint64 `json:"rx_bytes"`
		TxBytes uint64 `json:"tx_bytes"`
	} `json:"networks"`
}

// ─── ContainerAction ──────────────────────────────────────────────────────────

// ContainerAction sends a lifecycle command to a container.
// Accepted actions: "start", "stop", "restart".
// HTTP 304 (Not Modified) is treated as success for start/stop actions
// (Docker returns it when the container is already in the desired state).
func ContainerAction(ctx context.Context, hostURL, containerID, action string) error {
	switch action {
	case "start", "stop", "restart":
		// valid
	default:
		return fmt.Errorf("docker: unknown action %q (must be start, stop, or restart)", action)
	}

	client, base, err := newDockerClient(hostURL)
	if err != nil {
		return fmt.Errorf("docker: build client: %w", err)
	}

	// The client is shared and its transport is kept; only the wait is longer.
	order := *client
	order.Timeout = dockerOrderTimeout
	client = &order

	target := fmt.Sprintf("%s/containers/%s/%s", base, url.PathEscape(containerID), action)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, target, nil)
	if err != nil {
		return fmt.Errorf("docker: POST /%s: %w", action, err)
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("docker: POST /%s: %w", action, err)
	}
	defer resp.Body.Close()

	switch resp.StatusCode {
	case http.StatusNoContent, http.StatusOK:
		return nil
	case http.StatusNotModified:
		// Container already in the desired state — not an error.
		return nil
	case http.StatusUnauthorized:
		return errDockerUnauthorized
	default:
		return fmt.Errorf("docker: POST /%s returned %d", action, resp.StatusCode)
	}
}

var errNotAgent = errors.New("docker: what answers is not a Lastboard Agent")

// checkAgent asks what answers at an agent's address for the public /health
// every release of the agent has, and nothing a Docker or Podman engine answers.
// It sends no request the agent would write down as refused. A server error is
// not an answer about what is there: a proxy gives one when the agent is down.
func checkAgent(ctx context.Context, hostURL string) error {
	client, base, err := newDockerClient(hostURL)
	if err != nil {
		return fmt.Errorf("docker: build client: %w", err)
	}
	resp, err := dockerGet(ctx, client, base+"/health")
	if err != nil {
		return fmt.Errorf("docker: GET /health: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= http.StatusInternalServerError {
		return fmt.Errorf("docker: GET /health returned %d", resp.StatusCode)
	}
	var health struct {
		Status string `json:"status"`
	}
	if resp.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&health) != nil || health.Status != "ok" {
		return errNotAgent
	}
	return nil
}

// maxAgentVersion bounds what an agent may report as its version. It is text
// another machine writes and this one shows; anything longer is not a version.
const maxAgentVersion = 32

// AgentVersion asks a Lastboard Agent which release it is, on its public
// /health endpoint. An agent from before v1.1.0 answers without a version, and
// that comes back as "" with no error: it is reachable, just older.
func AgentVersion(ctx context.Context, hostURL string) (string, error) {
	if !strings.HasPrefix(hostURL, "agent://") {
		return "", fmt.Errorf("docker: not an agent")
	}
	client, base, err := newDockerClient(hostURL)
	if err != nil {
		return "", fmt.Errorf("docker: build client: %w", err)
	}
	resp, err := dockerGet(ctx, client, base+"/health")
	if err != nil {
		return "", fmt.Errorf("docker: GET /health: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("docker: GET /health returned %d", resp.StatusCode)
	}
	var health struct {
		Version string `json:"version"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&health); err != nil {
		return "", fmt.Errorf("docker: decode health: %w", err)
	}
	v := strings.TrimSpace(health.Version)
	if len(v) > maxAgentVersion {
		return "", fmt.Errorf("docker: implausible agent version")
	}
	return v, nil
}
