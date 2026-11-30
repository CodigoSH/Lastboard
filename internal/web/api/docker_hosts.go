package api

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

/* ---------------------------------------------------------------------------
 * Docker hosts belong to the account, as Proxmox hypervisors do
 *
 * They used to live inside each Docker widget: two widgets meant configuring
 * the same host twice, each with its own copy of the agent's token, and a page
 * of all your containers had nowhere to read the list from. Now each account
 * keeps one list, in its own settings, and a widget only chooses which of them
 * to show. The tokens never leave the server.
 *
 * Who may use which kind of host follows one rule: a member reaches a Docker
 * only by presenting a credential for it. An agent is reached with its token; a
 * local socket, or a daemon listening on TCP with nothing in front of it, is
 * reached by being the server — and the server's position is the
 * administrator's, not a member's to borrow. Calling such a daemon an agent
 * changes nothing: it would take any token, so what answers at a member's agent
 * is asked whether it is one each time it is used.
 * ------------------------------------------------------------------------ */

const dockerHostsKey = "docker_hosts"

// dockerMaxHosts is a ceiling, not an expectation: each one is a poll.
const dockerMaxHosts = 50

// The kinds of host. They are what the configuration screen offers, and they
// match what the widget stored before the hosts moved to the account.
const (
	dockerLocal = "local" // the socket on the machine Lastboard runs on
	dockerTCP   = "tcp"   // a daemon listening on TCP
	dockerTLS   = "tls"   // the same, over TLS
	dockerAgent = "agent" // the Lastboard Agent, reached with its token
)

// The engines a host can run. They speak the same API, so this changes what the
// screen explains and offers, not how the host is reached.
const (
	engineDocker = "docker"
	enginePodman = "podman"
)

// engineOf is the engine a stored or submitted value names. Anything else, and
// a host saved before there was a choice, is Docker.
func engineOf(v string) string {
	if strings.EqualFold(strings.TrimSpace(v), enginePodman) {
		return enginePodman
	}
	return engineDocker
}

// A socket path is what a local host reads instead of Docker's usual one. It has
// to be absolute and plain: no ".." and no "//" to hide where it points, and no
// longer than a Unix socket address can be.
const maxSocketPath = 107

func validSocketPath(p string) bool {
	if p == "" || len(p) > maxSocketPath || !strings.HasPrefix(p, "/") || strings.ContainsRune(p, 0) {
		return false
	}
	return filepath.Clean(p) == p
}

type dockerHost struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Type string `json:"type"`
	URL  string `json:"url"`
	// Engine is docker or podman; empty is docker.
	Engine string `json:"engine,omitempty"`
	// Never leaves the server. See dockerSettings.
	Token   string `json:"token,omitempty"`
	Enabled bool   `json:"enabled"`
}

// needsAdmin reports whether only the administrator may use a host of this kind:
// every kind but the agent, which a member reaches with its own credential.
func needsAdmin(kind string) bool { return kind != dockerAgent }

var schemePrefix = regexp.MustCompile(`(?i)^(tcp|http|https|unix|npipe|ssh)://`)

// bareHost drops a scheme the address was typed with: the kind already says how
// to reach the host, and an address pasted from DOCKER_HOST carries tcp://.
func bareHost(raw string) string {
	return strings.TrimRight(schemePrefix.ReplaceAllString(strings.TrimSpace(raw), ""), "/")
}

// address is how the Docker client is told to reach the host. An agent behind a
// reverse proxy is reached over HTTPS, which the address typed for it says.
func (e dockerHost) address() string {
	switch e.Type {
	case dockerLocal:
		// The socket the host was given, or Docker's own when it was given none.
		if validSocketPath(e.URL) {
			return "unix://" + e.URL
		}
		return "local"
	case dockerAgent:
		q := url.Values{}
		if e.Token != "" {
			q.Set("token", e.Token)
		}
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(e.URL)), "https://") {
			q.Set("tls", "1")
		}
		if len(q) == 0 {
			return "agent://" + bareHost(e.URL)
		}
		return "agent://" + bareHost(e.URL) + "?" + q.Encode()
	case dockerTLS:
		return "https://" + bareHost(e.URL)
	}
	return bareHost(e.URL)
}

func validDockerKind(kind string) bool {
	switch kind {
	case dockerLocal, dockerTCP, dockerTLS, dockerAgent:
		return true
	}
	return false
}

func newDockerHostID() string {
	b := make([]byte, 6)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("dk%d", time.Now().UnixNano())
	}
	return "dk" + hex.EncodeToString(b)
}

// dockerScope is the handler looking at one account's hosts.
type dockerScope struct {
	*DockerHandler
	uid   int
	admin bool
}

func (h *DockerHandler) forAccount(r *http.Request) dockerScope {
	uid := middleware.GetUserIDFromContext(r)
	return dockerScope{h, uid, isFirstAdmin(h.DB, uid)}
}

func dockerHostsOf(store *UserSettings, uid int) []dockerHost {
	raw, _ := store.Get(uid, dockerHostsKey)
	if raw == "" {
		return nil
	}
	var out []dockerHost
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil
	}
	return out
}

func (s dockerScope) hosts() []dockerHost {
	return dockerHostsOf(NewUserSettings(s.DB), s.uid)
}

// dockerHostsMu serialises every read-change-write of an account's host list.
// The list is stored whole, so two writers that read it before either saved
// would leave only the last one's change: Settings checks every host's engine
// at once, and each check may correct its host while the person saves the list.
var dockerHostsMu sync.Mutex

func (s dockerScope) saveHosts(list []dockerHost) error {
	blob, err := json.Marshal(list)
	if err != nil {
		return err
	}
	return NewUserSettings(s.DB).Set(s.uid, dockerHostsKey, string(blob))
}

// usable reports whether this account may reach this host: for a member, an
// agent with its token.
func (s dockerScope) usable(e dockerHost) bool {
	return s.admin || (!needsAdmin(e.Type) && e.Token != "")
}

// whyNotUsable names what keeps an account from a host that is not usable.
func whyNotUsable(e dockerHost) string {
	if needsAdmin(e.Type) {
		return "docker.admin_only"
	}
	return "docker.token_required"
}

// resolveError is why a host named by a request cannot be used.
type resolveError struct {
	status int
	key    string
}

// resolve finds the host a request names among this account's own, enabled
// hosts. The browser names a host; it never says where the host is. Whatever
// address a request might carry, the one used is the one stored here.
func (s dockerScope) resolve(id string) (dockerHost, *resolveError) {
	for _, e := range s.hosts() {
		if e.ID != id || id == "" {
			continue
		}
		if !e.Enabled {
			return dockerHost{}, &resolveError{http.StatusNotFound, "docker.unknown_host"}
		}
		if !s.usable(e) {
			return dockerHost{}, &resolveError{http.StatusForbidden, whyNotUsable(e)}
		}
		return e, nil
	}
	return dockerHost{}, &resolveError{http.StatusNotFound, "docker.unknown_host"}
}

/* ---------------------------------------------------------------------------
 * Settings
 * ------------------------------------------------------------------------ */

// dockerSettings is what the configuration screen exchanges. Like Proxmox's,
// there is no field for a token on the way out — not a masked one: absent.
type dockerSettings struct {
	// Enabled says this account has at least one host it can use, switched on:
	// the top bar decides from it whether to offer the Docker page.
	Enabled bool `json:"enabled"`
	// Admin says which kinds the form may offer: a member only the agent.
	Admin bool                 `json:"admin"`
	Hosts []dockerSettingsHost `json:"hosts"`
	// Icons are the faces this account gave its containers, keyed "host/name".
	Icons map[string]string `json:"icons"`
}

type dockerSettingsHost struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Type    string `json:"type"`
	URL     string `json:"url"`
	Engine  string `json:"engine"`
	Enabled bool   `json:"enabled"`
	// HasToken says a token is stored without saying what it is.
	HasToken bool `json:"has_token"`
	// Usable is false for a host this account may not reach: one a member
	// brought over from before hosts belonged to the account, of a kind that is
	// the administrator's, or an agent it saved without a token. It is kept, not
	// deleted, and says so.
	Usable bool `json:"usable"`
}

// GetSettings answers with this account's hosts.
func (h *DockerHandler) GetSettings(w http.ResponseWriter, r *http.Request) {
	s := h.forAccount(r)
	out := dockerSettings{Admin: s.admin, Hosts: []dockerSettingsHost{}, Icons: s.icons()}
	for _, e := range s.hosts() {
		usable := s.usable(e)
		if e.Enabled && usable {
			out.Enabled = true
		}
		out.Hosts = append(out.Hosts, dockerSettingsHost{
			ID: e.ID, Name: e.Name, Type: e.Type, URL: e.URL, Engine: engineOf(e.Engine), Enabled: e.Enabled,
			HasToken: e.Token != "", Usable: usable,
		})
	}
	writeJSON(w, out)
}

// dockerHostInput is one host as the settings screen sends it.
type dockerHostInput struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Type   string `json:"type"`
	URL    string `json:"url"`
	Engine string `json:"engine"`
	Token  string `json:"token"`
	// ClearToken is the emptied box that held the dots. Without it an empty
	// token means "not touched", which is also what a page that has not
	// reloaded sends.
	ClearToken bool `json:"clear_token"`
	Enabled    bool `json:"enabled"`
}

// validHostAddress reports whether the address typed for a Docker or Proxmox
// host can be asked anything. The path of each call is added at its end, so a
// "?" takes that path into a query and a "#" cuts it off, which sends every
// call to "/", an order to stop a container too. The rest is whatever the
// client itself can read, a name and password for a proxy included.
func validHostAddress(address string) bool {
	if strings.ContainsAny(address, "?#") {
		return false
	}
	_, err := url.Parse("http://" + bareHost(address))
	return err == nil
}

// A stored secret is the credential of the server it was typed for. The page is
// never given it, so it must not be possible to have it sent to another by
// changing the address beside it: that asks for it to be typed again.
const keySecretAgain = "error.secret_again"

// sameServer reports whether a secret saved for one address may be sent to
// another: the rule a redirect carrying a key is held to (util.SameOrigin).
func sameServer(saved, now string) bool {
	if saved == now {
		return true
	}
	from, errFrom := url.Parse(saved)
	to, errTo := url.Parse(now)
	return errFrom == nil && errTo == nil && from.Hostname() != "" && util.SameOrigin(from, to)
}

// agentURL is the address an agent's token is sent to.
func agentURL(typed string) string {
	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(typed)), "https://") {
		return "https://" + bareHost(typed)
	}
	return "http://" + bareHost(typed)
}

// judgeHost says why one host of a list may not be saved, or nil when it may.
// old is what the account already had under the host's id, when known.
func judgeHost(in dockerHostInput, admin bool, old dockerHost, known bool) *resolveError {
	kind, address := strings.TrimSpace(in.Type), strings.TrimSpace(in.URL)
	switch {
	case !validDockerKind(kind):
		return &resolveError{http.StatusBadRequest, "general.invalid_input"}
	// Podman's API has no business on the network without a proxy that
	// authenticates it: it is reached through the agent or its socket.
	case engineOf(in.Engine) == enginePodman && (kind == dockerTCP || kind == dockerTLS):
		return &resolveError{http.StatusBadRequest, "general.invalid_input"}
	case kind != dockerLocal && bareHost(address) == "":
		return &resolveError{http.StatusBadRequest, "docker.missing_url"}
	// A member may keep a host of the administrator's kind it already had, as
	// it was, but not add one or point one elsewhere.
	case !admin && needsAdmin(kind) && !(known && old.Type == kind && old.URL == address):
		return &resolveError{http.StatusForbidden, "docker.admin_only"}
	// A member's agent has a token. One saved without it, before it was asked
	// for, may stay as it was, so that the list holding it can still be saved.
	case !admin && kind == dockerAgent && hostFromInput(in, "", old, known).Token == "" &&
		!(known && old.Type == kind && old.URL == address && old.Token == ""):
		return &resolveError{http.StatusBadRequest, "docker.token_required"}
	// Who may is settled before what was typed is judged: a member is told it
	// may not, not that its path is wrong.
	case kind == dockerLocal && address != "" && !validSocketPath(address):
		return &resolveError{http.StatusBadRequest, "docker.invalid_socket"}
	// One saved before this was checked may stay as it was, so that the list
	// holding it can still be saved. A socket path is a file's, judged above.
	case kind != dockerLocal && !validHostAddress(address) && !(known && old.Type == kind && old.URL == address):
		return &resolveError{http.StatusBadRequest, "docker.invalid_address"}
	// The stored token would be kept (only an agent has one) for a new address.
	case kind == dockerAgent && known && old.Token != "" && strings.TrimSpace(in.Token) == "" && !in.ClearToken &&
		!sameServer(agentURL(old.URL), agentURL(address)):
		return &resolveError{http.StatusBadRequest, keySecretAgain}
	}
	return nil
}

// hostFromInput is the host to store for one that judgeHost let through.
func hostFromInput(in dockerHostInput, id string, old dockerHost, known bool) dockerHost {
	kind := strings.TrimSpace(in.Type)
	e := dockerHost{ID: id, Name: strings.TrimSpace(in.Name), Type: kind, URL: strings.TrimSpace(in.URL), Enabled: in.Enabled}
	if engineOf(in.Engine) == enginePodman {
		e.Engine = enginePodman
	}
	switch token := strings.TrimSpace(in.Token); {
	case kind != dockerAgent:
		// Only an agent has a token; a host that stopped being one drops it.
	case token != "":
		e.Token = token
	case in.ClearToken:
	case known:
		e.Token = old.Token
	}
	if e.Name == "" {
		e.Name = "Docker"
		if e.Engine == enginePodman {
			e.Name = "Podman"
		}
	}
	return e
}

// UpdateSettings stores this account's whole list.
//
// As with Proxmox the list arrives complete, so adding, renaming, reordering and
// removing are one request, and ids are the server's: one the browser invented
// or sent twice is replaced. A member may keep a host of an administrator's kind
// that it already had, untouched — it is its own data — but may not add one or
// point one somewhere else.
func (h *DockerHandler) UpdateSettings(w http.ResponseWriter, r *http.Request) {
	s := h.forAccount(r)
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)

	var in struct {
		Hosts []dockerHostInput `json:"hosts"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if len(in.Hosts) > dockerMaxHosts {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	dockerHostsMu.Lock()
	defer dockerHostsMu.Unlock()
	previous := map[string]dockerHost{}
	for _, e := range s.hosts() {
		previous[e.ID] = e
	}

	list := make([]dockerHost, 0, len(in.Hosts))
	seen := map[string]bool{}
	for _, raw := range in.Hosts {
		id := strings.TrimSpace(raw.ID)
		old, known := previous[id]
		if !known || id == "" || seen[id] {
			id, known = "", false
		}
		if id == "" {
			id = newDockerHostID()
		}
		seen[id] = true

		if bad := judgeHost(raw, s.admin, old, known); bad != nil {
			http.Error(w, bad.key, bad.status)
			return
		}
		list = append(list, hostFromInput(raw, id, old, known))
	}

	if err := s.saveHosts(list); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	s.pruneIcons(list)
	kept := map[string]bool{}
	for _, h := range list {
		kept[h.ID] = true
	}
	pruneDismissed(NewUserSettings(s.DB), s.uid, "d:", kept)
	w.WriteHeader(http.StatusNoContent)
}
