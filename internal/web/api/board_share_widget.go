package api

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/dashboard"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

/* ---------------------------------------------------------------------------
 * What a shared board's widgets say to who it is shared with
 *
 * One door for all of them: it names a widget, and the server decides from what
 * is saved of it what is read and what of that is answered. The routes the
 * owner's widgets use ask for permissions a guest does not have, and stay so.
 * ------------------------------------------------------------------------ */

// guestContent is what a guest is given of the settings of a widget that reads
// the owner's services: how it is drawn, and never where it reads from. One that
// is not here is given its name and its look.
var guestContent = map[string][]string{
	"telemetry": {"source", "metrics", "show", "interval"},
	"api":       {"viewMode", "arrayPath", "mappings", "figures", "refreshSec", "show", "rows"},
	"service":   {"service", "icon", "show", "interval"},
	"docker":    {"show", "metrics", "showNode", "refreshSec"},
	"proxmox":   {"show", "metrics", "showNode", "refreshSec"},
	"monitor":   {"items", "itemOrder", "show", "showNode", "refreshSec"},
}

// ownerOnly is what a bookmark holds for its owner: what it is tied to and how it is checked.
var ownerOnly = []string{"proxmox", "docker", "checkType", "okCodes", "noRedirect"}

// forGuest is the items of a board as its guest is given them.
func forGuest(s share) []dashboard.Item {
	out := []dashboard.Item{}
	for _, i := range s.Items {
		if !s.Visible[i.ID] {
			continue
		}
		var c map[string]any
		if json.Unmarshal([]byte(i.Content), &c) != nil {
			// What cannot be read cannot be looked over either.
			if i.Type == "widget" {
				continue
			}
			c = nil
		}
		switch kind := widgetKind(i); {
		case i.Type == "bookmark":
			for _, key := range ownerOnly {
				delete(c, key)
			}
			if c != nil {
				c["shared"] = true
			}
		case i.Type == "widget" && !seenUnlessHidden[kind]:
			c = widgetForGuest(kind, c, s.Visible)
			i.Url = ""
		}
		if c != nil {
			if text, err := json.Marshal(c); err == nil {
				i.Content = string(text)
			}
		}
		out = append(out, i)
	}
	return out
}

func widgetForGuest(kind string, c map[string]any, visible map[int]bool) map[string]any {
	out := map[string]any{"shared": true, "showAll": false}
	for _, key := range append([]string{"widgetId", "title", "look"}, guestContent[kind]...) {
		if v, ok := c[key]; ok {
			out[key] = v
		}
	}
	// A list of services says nothing of the ones that are not seen.
	for _, key := range []string{"items", "itemOrder"} {
		if list, ok := out[key].([]any); ok {
			out[key] = slices.DeleteFunc(slices.Clone(list), func(v any) bool {
				id, _ := v.(float64)
				return !visible[int(id)]
			})
		}
	}
	return out
}

// SharedWidgetHandler reads a widget for somebody its board is shared with, and
// for its owner looking at what that person sees.
type SharedWidgetHandler struct {
	DB      *sql.DB
	API     *WidgetAPIHandler
	Service *ServiceWidgetHandler
	Stats   *RemoteStatsHandler
	Docker  *DockerHandler
	Proxmox *ProxmoxHandler
	Monitor *MonitorHandler
	known   *knownParts
	net     sharedNet
}

func NewSharedWidgetHandler(db *sql.DB, history *HealthHistory, monitor *MonitorHandler) *SharedWidgetHandler {
	stats := NewRemoteStatsHandler(db)
	stats.History = history
	return &SharedWidgetHandler{
		DB: db, API: NewWidgetAPIHandler(db), Service: NewServiceWidgetHandler(db), Stats: stats,
		Docker: NewDockerHandler(db), Proxmox: NewProxmoxHandler(db), Monitor: monitor,
		known: newKnownParts(db),
		// As far apart as a widget may be set to read.
		net: sharedNet{meter: netMeter{span: 10 * time.Minute}},
	}
}

// sharedNet is this machine's traffic for everybody who looks: two who ask at
// once get the same figure, and not one measured over the moment between them.
type sharedNet struct {
	sync.Mutex
	meter   netMeter
	at      time.Time
	in, out *float64
}

func (n *sharedNet) read() (in, out *float64) {
	n.Lock()
	defer n.Unlock()
	if now := time.Now(); now.Sub(n.at) >= time.Second {
		n.at = now
		n.in, n.out = n.meter.rate(now)
	}
	return n.in, n.out
}

type sharedWidgetInput struct {
	// As is the person the owner looks as, and Items what was decided for them
	// and is not saved. A guest is who they are: neither is read from them.
	As    int          `json:"as"`
	Items map[int]bool `json:"items"`
	// Want is what the size of the tile has room for, of what the widget shows.
	Want    string `json:"want"`
	History bool   `json:"history"`
}

// Read answers with what the widget shows.
//
// POST /api/widget/{id}/shared
func (h *SharedWidgetHandler) Read(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.Atoi(r.PathValue("id"))
	if err != nil || id <= 0 {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxShareBody)
	var in sharedWidgetInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	s, item, err := h.find(r, id, in)
	if errors.Is(err, sql.ErrNoRows) {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	guest := middleware.GetUserIDFromContext(r) != s.Owner
	// From here on it is the owner's widget being read, with what its owner may reach.
	r = middleware.ActAs(r, s.Owner)
	r = r.WithContext(ownerContext(r))
	var out any
	switch widgetKind(item) {
	case "api":
		out, err = h.api(r.Context(), item, in)
	case "service":
		out, err = h.service(r.Context(), item)
	case "telemetry":
		out, err = h.telemetry(r.Context(), item, in)
	case "docker":
		out, err = h.docker(r, item, guest)
	case "proxmox":
		out, err = h.proxmox(r, item, guest)
	case "monitor":
		out, err = h.monitor(r.Context(), s, item)
	default:
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	if err != nil {
		slog.Error("A widget of a shared board could not be read", "error", err)
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	writeFresh(w, out)
}

// find is the widget, when the caller may see it; sql.ErrNoRows when not.
func (h *SharedWidgetHandler) find(r *http.Request, id int, in sharedWidgetInput) (share, dashboard.Item, error) {
	caller := middleware.GetUserIDFromContext(r)
	var board, owner int
	err := h.DB.QueryRowContext(r.Context(), `SELECT d.id, d.user_id FROM items i JOIN dashboards d ON d.id = i.dashboard_id
		WHERE i.id = ? AND i.type = 'widget'`, id).Scan(&board, &owner)
	if err != nil {
		return share{}, dashboard.Item{}, err
	}
	var s share
	if owner == caller {
		// Looking as somebody else is part of sharing, which is the administrator's.
		if in.As <= 0 || !isFirstAdmin(h.DB, caller) {
			return share{}, dashboard.Item{}, sql.ErrNoRows
		}
		s, err = boardFor(r.Context(), h.DB, owner, in.As, board, in.Items)
	} else {
		var found bool
		if s, found, err = sharedWith(r.Context(), h.DB, caller, board); err == nil && !found {
			err = sql.ErrNoRows
		}
	}
	if err != nil {
		return share{}, dashboard.Item{}, err
	}
	at := slices.IndexFunc(s.Items, func(i dashboard.Item) bool { return i.ID == id })
	if at < 0 || !s.Visible[id] {
		return share{}, dashboard.Item{}, sql.ErrNoRows
	}
	return s, s.Items[at], nil
}

/* ---------------------------------------------------------------- one address */

func (h *SharedWidgetHandler) api(ctx context.Context, item dashboard.Item, in sharedWidgetInput) (any, error) {
	c, ok := readAPIWidget(item.Content)
	if !ok {
		return map[string]any{"ok": false}, nil
	}
	reply, refused, err := h.API.read(ctx, item.ID, c, c.paths(), in.History && c.Show.History)
	if refused != "" {
		reply = map[string]any{"ok": false, "error": refused}
	}
	return reply, err
}

// paths is what the widget shows of the answer, as its page asks for it.
func (c apiWidget) paths() []string {
	fields, out := c.Mappings, []string{}
	if c.isList() {
		fields = c.Figures
		out = append(out, c.ArrayPath)
	}
	for _, f := range fields {
		out = append(out, f.Path)
	}
	return out
}

type sharedService struct {
	serviceReply
	Schema *services.Schema `json:"schema,omitempty"`
}

func (h *SharedWidgetHandler) service(ctx context.Context, item dashboard.Item) (any, error) {
	var c serviceContent
	_ = json.Unmarshal([]byte(item.Content), &c)
	a, ok := services.Get(c.Service)
	if !ok {
		return sharedService{}, nil
	}
	reply, err := h.Service.read(ctx, item.ID, c, a, true)
	if err != nil {
		return nil, err
	}
	if reply.View != nil {
		reply.View.Actions, reply.View.Toggles, reply.View.Link = nil, nil, ""
		// A copy: the reading is kept, and its owner's next one still has its links
		// and its buttons.
		reply.View.Posters = slices.Clone(reply.View.Posters)
		for i := range reply.View.Posters {
			reply.View.Posters[i].Link = ""
		}
		reply.View.Rows = slices.Clone(reply.View.Rows)
		for i := range reply.View.Rows {
			reply.View.Rows[i].Act = nil
		}
	}
	// The page needs the names of what it draws, and nothing to press or fill in.
	schema := a.Schema()
	schema.Actions, schema.Fields, schema.URLHint = []services.Action{}, []services.Field{}, ""
	return sharedService{reply, &schema}, nil
}

/* ------------------------------------------------------------- server health */

type telemetryContent struct {
	Metrics []string        `json:"metrics"`
	Show    map[string]bool `json:"show"`
	Look    struct {
		View string `json:"view"`
	} `json:"look"`
}

func (c telemetryContent) shows(part string) bool {
	if on, said := c.Show[part]; said {
		return on
	}
	return part != "net" && part != "processes"
}

// limit takes from what is asked for what the widget does not show.
func (c telemetryContent) limit(w remoteWant) remoteWant {
	return remoteWant{
		disk:      w.disk && c.shows("disk"),
		load:      w.load && (c.shows("load") || c.shows("name")),
		net:       w.net && (c.shows("net") || c.Look.View == "net"),
		uptime:    w.uptime && c.shows("name"),
		processes: w.processes && c.shows("processes"),
		cores:     w.cores && c.Look.View == "cores",
		disks:     w.disks && c.Look.View == "disks",
	}
}

func (h *SharedWidgetHandler) telemetry(ctx context.Context, item dashboard.Item, in sharedWidgetInput) (any, error) {
	var remote remoteConfig
	if json.Unmarshal([]byte(item.Content), &remote) != nil {
		return remoteReplyJSON{Error: errRemoteUnreachable.Error()}, nil
	}
	// A setting written oddly is one nobody set.
	var c telemetryContent
	_ = json.Unmarshal([]byte(item.Content), &c)
	want := c.limit(parseWant(in.Want))
	history := in.History && (c.shows("history") || c.Look.View == "net")

	var out remoteReplyJSON
	if remote.remote() {
		secret, ok, err := h.Stats.storedFor(item.ID, remote)
		if err != nil {
			return nil, err
		}
		if !ok {
			return remoteReplyJSON{Error: remoteSecretAgain}, nil
		}
		out = h.Stats.read(ctx, remote, secret, want, history)
	} else {
		out = h.thisMachine(c, want, history)
	}
	c.trim(&out, want)
	return out, nil
}

// thisMachine reads the machine Lastboard runs on as another server is read.
func (h *SharedWidgetHandler) thisMachine(c telemetryContent, want remoteWant, history bool) remoteReplyJSON {
	now, err := gatherStats()
	if err != nil {
		return remoteReplyJSON{Error: errRemoteUnreachable.Error()}
	}
	s := RemoteStats{CPU: round1(now.CPUUsage), RAM: round1(now.RAMUsage), Disk: now.Disk, Load: now.Load, Uptime: now.Uptime}
	if now.Temperature >= 0 {
		s.Temp = round1(now.Temperature)
	}
	if c.shows("name") {
		s.Host = now.Host
	}
	if want.net {
		s.NetRx, s.NetTx = h.net.read()
	}
	if want.processes {
		// A machine that cannot say has none to list.
		s.Processes, _ = hostProcesses()
	}
	more := readHostMore(want)
	nameless(more.Disks)
	s.Cores, s.Loads, s.Disks = more.Cores, more.Loads, more.Disks
	out := remoteReplyJSON{OK: true, Stats: &s}
	if history && h.Stats.History != nil {
		out.History = h.Stats.History.line(thisHost)
	}
	return out
}

// trim takes out what the machine said and the widget does not show.
func (c telemetryContent) trim(out *remoteReplyJSON, want remoteWant) {
	chosen := slices.ContainsFunc(c.Metrics, func(m string) bool { return m == "cpu" || m == "ram" || m == "temp" })
	hides := func(m string) bool { return chosen && !slices.Contains(c.Metrics, m) }
	if s := out.Stats; s != nil {
		if hides("cpu") {
			s.CPU = nil
		}
		if hides("ram") {
			s.RAM = nil
		}
		if hides("temp") {
			s.Temp = nil
		}
		if !want.disk {
			s.Disk = nil
		}
		if !want.load {
			s.Load = nil
		}
		if !want.net {
			s.NetRx, s.NetTx = nil, nil
		}
		if !want.uptime {
			s.Uptime = 0
		}
		if !want.processes {
			s.Processes = nil
		}
		if !want.disks {
			s.Disks = nil
		}
		if !want.cores {
			s.Cores, s.Loads = nil, nil
		}
		s.Version = ""
	}
	for i := range out.History {
		p := &out.History[i]
		if hides("cpu") {
			p.cpu = nil
		}
		if hides("ram") {
			p.ram = nil
		}
		if hides("temp") {
			p.temp = nil
		}
		if !c.shows("net") && c.Look.View != "net" {
			p.rx, p.tx = nil, nil
		}
	}
}

/* -------------------------------------------------------- containers, machines */

// partCfg is what the owner set on one container or machine.
type partCfg struct {
	Hidden *bool  `json:"hidden,omitempty"`
	Label  string `json:"label,omitempty"`
}

// infraContent is what decides which containers or machines a widget shows, and
// which of their figures. The two widgets keep the same settings, each under
// names of its own.
type infraContent struct {
	HostIDs  []string
	Parts    map[string]partCfg
	Order    map[string][]string
	ShowNew  *bool
	Show     map[string]bool
	Metrics  map[string]bool
	ShowNode *bool
}

func readInfra(content string) (c infraContent, err error) {
	var raw map[string]json.RawMessage
	if err := json.Unmarshal([]byte(content), &raw); err != nil {
		return c, err
	}
	// Any of these read wrong could show what was hidden, so nothing is shown.
	for name, into := range map[string]any{
		"hostIds": &c.HostIDs, "showNew": &c.ShowNew, "show": &c.Show, "metrics": &c.Metrics, "showNode": &c.ShowNode,
		"containerConfig": &c.Parts, "guestConfig": &c.Parts, "containerOrder": &c.Order, "guestOrder": &c.Order,
	} {
		if v, ok := raw[name]; ok {
			if err := json.Unmarshal(v, into); err != nil {
				return c, err
			}
		}
	}
	return c, nil
}

// shows says whether a figure is drawn, as the page decides it.
func (c infraContent) shows(part string) bool {
	if on, said := c.Show[part]; said {
		return on
	}
	metric, row := strings.CutPrefix(part, "row_")
	if row || part == "cpu" || part == "mem" || part == "disk" {
		on, said := c.Metrics[metric]
		return (!said || on) && (row || c.ShowNode == nil || *c.ShowNode)
	}
	return part != "images"
}

func (c infraContent) showsAny(parts ...string) bool { return slices.ContainsFunc(parts, c.shows) }

// part is what is set on one container or machine; old is the key it may be under since before.
func (c infraContent) part(host, name, old string) (partCfg, bool) {
	if p, ok := c.Parts[host+"/"+name]; ok || old == "" {
		return p, ok
	}
	p, ok := c.Parts[old]
	return p, ok
}

// visible says whether a container or machine is on the tile for a guest. One
// nobody has set anything on is there while the owner shows the new ones, and
// even then only if it was already there when the owner last looked.
func (c infraContent) visible(host, name, old string, known []string) bool {
	p, set := c.part(host, name, old)
	if c.ShowNew != nil && !*c.ShowNew {
		return p.Hidden != nil && !*p.Hidden
	}
	if p.Hidden != nil && *p.Hidden {
		return false
	}
	return set || slices.Contains(c.Order[host], name) || slices.Contains(known, name)
}

// guestSettings is what the page needs to name and arrange what it is given,
// and says nothing of what it is not.
type guestSettings struct {
	Parts map[string]partCfg  `json:"parts"`
	Order map[string][]string `json:"order"`
}

// add names and arranges what is seen of a host; old finds the key a name may be under since before.
func (g *guestSettings) add(c infraContent, host string, seen []string, old func(name string) string) {
	for _, name := range seen {
		if p, _ := c.part(host, name, old(name)); p.Label != "" {
			g.Parts[host+"/"+name] = partCfg{Label: p.Label}
		}
	}
	order := slices.DeleteFunc(slices.Clone(c.Order[host]), func(n string) bool { return !slices.Contains(seen, n) })
	if len(order) > 0 {
		g.Order[host] = order
	}
}

// sharedContainer is a container as a guest is given it.
type sharedContainer struct {
	ID       string
	Name     string
	Status   string
	State    string
	Health   string
	ExitCode *int
}

type sharedDockerHost struct {
	ID         string            `json:"id"`
	Name       string            `json:"name"`
	Error      string            `json:"error,omitempty"`
	Containers []sharedContainer `json:"containers"`
	Size       *DockerHostSize   `json:"size,omitempty"`
	Images     *int              `json:"images,omitempty"`
}

type sharedDocker struct {
	Hosts    []sharedDockerHost     `json:"hosts"`
	Stats    map[string]DockerStats `json:"stats"`
	Icons    map[string]string      `json:"icons"`
	Settings guestSettings          `json:"settings"`
}

func (h *SharedWidgetHandler) docker(r *http.Request, item dashboard.Item, guest bool) (any, error) {
	c, err := readInfra(item.Content)
	if err != nil {
		return nil, err
	}
	known, err := h.known.of(r.Context(), item.ID)
	if err != nil {
		return nil, err
	}
	scope := h.Docker.forAccount(r)
	var hosts []dockerHost
	for _, e := range scope.hosts() {
		if e.Enabled && scope.usable(e) && (len(c.HostIDs) == 0 || slices.Contains(c.HostIDs, e.ID)) {
			hosts = append(hosts, e)
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()

	out := sharedDocker{
		Hosts: make([]sharedDockerHost, len(hosts)), Stats: map[string]DockerStats{}, Icons: map[string]string{},
		Settings: guestSettings{map[string]partCfg{}, map[string][]string{}},
	}
	icons, linked := scope.icons(), h.linkedIcons(ctx, scope.uid)
	var mu sync.Mutex
	var wg sync.WaitGroup
	for n, e := range hosts {
		wg.Go(func() {
			res := sharedDockerHost{ID: e.ID, Name: e.Name, Containers: []sharedContainer{}}
			defer func() { out.Hosts[n] = res }()
			list, err := ListContainers(ctx, e.address())
			if err != nil {
				res.Error = connectionKey(err)
				if errors.Is(err, errDockerUnauthorized) {
					res.Error = "docker.unauthorized"
				}
				return
			}
			was, looked := known[e.ID]
			if !looked {
				for _, x := range list {
					was = append(was, x.Name)
				}
				if guest {
					h.known.adopt(ctx, item.ID, e.ID, was)
				}
			}
			var running, seen []string
			ids := map[string]string{}
			for _, x := range list {
				if !c.visible(e.ID, x.Name, x.ID, was) {
					continue
				}
				res.Containers = append(res.Containers, sharedContainer{x.ID, x.Name, x.Status, x.State, x.Health, x.ExitCode})
				seen, ids[x.Name] = append(seen, x.Name), x.ID
				if x.Status == "running" {
					running = append(running, x.ID)
				}
			}
			mu.Lock()
			out.Settings.add(c, e.ID, seen, func(name string) string { return ids[name] })
			for _, name := range seen {
				key := dockerIconKey(e.ID, name)
				if icon := cmp.Or(icons[key], linked["docker "+key]); icon != "" {
					out.Icons[key] = icon
				}
			}
			mu.Unlock()

			// A figure that does not come is left out: the list is what matters.
			var side sync.WaitGroup
			if c.showsAny("cpu", "mem", "row_cpu", "row_mem") {
				side.Go(func() {
					for some := range slices.Chunk(running, maxStatsBatch) {
						stats, err := GetContainersStats(ctx, e.address(), some)
						if err != nil {
							return
						}
						mu.Lock()
						maps.Copy(out.Stats, stats)
						mu.Unlock()
					}
				})
			}
			var size *DockerHostSize
			if c.shows("cpu") {
				side.Go(func() {
					if s, err := HostSize(ctx, e.address()); err == nil {
						size = &s
					}
				})
			}
			if c.shows("images") {
				res.Images = imagesOf(e.address())
			}
			side.Wait()
			res.Size = size
		})
	}
	wg.Wait()
	return out, nil
}

// imagesKept is how long a count of images is kept: to have it, the daemon
// measures its disk.
const imagesKept = 30 * time.Minute

var imageCounts = struct {
	sync.Mutex
	at     map[string]time.Time
	counts map[string]*int
}{at: map[string]time.Time{}, counts: map[string]*int{}}

// imagesOf is how many images a host has, as it was last counted. Counting is
// left running and shows at a later reading: it may take a minute.
func imagesOf(address string) *int {
	imageCounts.Lock()
	defer imageCounts.Unlock()
	if time.Since(imageCounts.at[address]) > imagesKept {
		imageCounts.at[address] = time.Now()
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), dockerDiskWait)
			defer cancel()
			if disk, err := DiskUsage(ctx, address); err == nil && disk.Available {
				imageCounts.Lock()
				imageCounts.counts[address] = &disk.Images.Count
				imageCounts.Unlock()
			}
		}()
	}
	return imageCounts.counts[address]
}

// linkedIcons is the icon of each bookmark tied to a container or a machine, by
// what it is tied to: the face the owner sees where they chose no other.
func (h *SharedWidgetHandler) linkedIcons(ctx context.Context, owner int) map[string]string {
	out := map[string]string{}
	contents, err := queryAll(ctx, h.DB, `SELECT content FROM items WHERE user_id = ? AND type = 'bookmark'
		AND (content LIKE '%"docker"%' OR content LIKE '%"proxmox"%') ORDER BY id`,
		func(rows *sql.Rows) (s string, err error) { return s, rows.Scan(&s) }, owner)
	if err != nil {
		// Without them each has the plain face.
		return out
	}
	for _, content := range contents {
		var c struct {
			Icon     string `json:"icon"`
			IconName string `json:"iconName"`
			Docker   *struct {
				Host string `json:"host"`
				Name string `json:"name"`
			} `json:"docker"`
			Proxmox *struct {
				Host string `json:"host"`
				VMID int    `json:"vmid"`
			} `json:"proxmox"`
		}
		if json.Unmarshal([]byte(content), &c) != nil {
			continue
		}
		key := ""
		switch {
		case c.Docker != nil:
			key = "docker " + dockerIconKey(c.Docker.Host, c.Docker.Name)
		case c.Proxmox != nil:
			key = "proxmox " + c.Proxmox.Host + "/" + strconv.Itoa(c.Proxmox.VMID)
		}
		if out[key] == "" {
			out[key] = cmp.Or(c.Icon, c.IconName)
		}
	}
	return out
}

type sharedProxmox struct {
	Hosts    []proxmoxHostOverview `json:"hosts"`
	Settings guestSettings         `json:"settings"`
}

func (h *SharedWidgetHandler) proxmox(r *http.Request, item dashboard.Item, guest bool) (any, error) {
	c, err := readInfra(item.Content)
	if err != nil {
		return nil, err
	}
	known, err := h.known.of(r.Context(), item.ID)
	if err != nil {
		return nil, err
	}
	scope := h.Proxmox.forUser(r)
	icons, linked := scope.icons(), h.linkedIcons(r.Context(), scope.uid)
	hosts := scope.enabledHosts()
	out := sharedProxmox{make([]proxmoxHostOverview, len(hosts)), guestSettings{map[string]partCfg{}, map[string][]string{}}}
	var wg sync.WaitGroup
	for n, e := range hosts {
		wg.Go(func() {
			ctx, cancel := context.WithTimeout(r.Context(), proxmoxHostBudget)
			defer cancel()
			out.Hosts[n] = h.Proxmox.overviewOf(ctx, e, nil)
		})
	}
	wg.Wait()
	for n := range out.Hosts {
		e := &out.Hosts[n]
		e.Caps, e.Stores, e.Icons = proxmoxCaps{}, []proxmoxStore{}, map[string]string{}
		was, looked := known[e.ID]
		if !looked && e.Error == "" {
			for _, g := range e.Guests {
				was = append(was, strconv.Itoa(g.VMID))
			}
			if guest {
				h.known.adopt(r.Context(), item.ID, e.ID, was)
			}
		}
		e.Guests = slices.DeleteFunc(e.Guests, func(g proxmoxGuest) bool { return !c.visible(e.ID, strconv.Itoa(g.VMID), "", was) })
		var seen []string
		for _, g := range e.Guests {
			vmid := strconv.Itoa(g.VMID)
			seen = append(seen, vmid)
			key := proxmoxIconKey(e.ID, g.Node, g.VMID)
			if icon := cmp.Or(icons[key], linked["proxmox "+e.ID+"/"+vmid], linked["proxmox /"+vmid]); icon != "" {
				e.Icons[key] = icon
			}
		}
		out.Settings.add(c, e.ID, seen, func(string) string { return "" })
		if !c.showsAny("nodes", "cpu", "mem", "disk") {
			e.Nodes = []proxmoxNode{}
		}
		// How many machines a node has counts the ones that are not seen.
		for i := range e.Nodes {
			e.Nodes[i].Guests = 0
		}
	}
	return out, nil
}

/* --------------------------------------------------------------- monitoring */

// sharedRow is a service as a guest is given it.
type sharedRow struct {
	ItemID    int               `json:"item_id"`
	Name      string            `json:"name"`
	Status    string            `json:"status"`
	UptimePct float64           `json:"uptime_pct"`
	LatencyMs *int              `json:"latency_ms"`
	Heartbeat []heartbeatBucket `json:"heartbeat"`
	Icon      string            `json:"icon"`
	DownSince *time.Time        `json:"down_since"`
}

func (h *SharedWidgetHandler) monitor(ctx context.Context, s share, item dashboard.Item) (any, error) {
	var c struct {
		Items []int `json:"items"`
	}
	if err := json.Unmarshal([]byte(item.Content), &c); err != nil {
		return nil, err
	}
	rows, err := h.Monitor.overview(ctx, s.Owner)
	if err != nil {
		return nil, err
	}
	out := []sharedRow{}
	for _, row := range rows {
		if s.Visible[row.ItemID] && (len(c.Items) == 0 || slices.Contains(c.Items, row.ItemID)) {
			out = append(out, sharedRow{row.ItemID, row.Name, row.Status, row.UptimePct, row.LatencyMs, row.Heartbeat, row.Icon, row.DownSince})
		}
	}
	return out, nil
}

/* ---------------------------------------------------------------------------
 * The containers and machines the owner has looked at
 * ------------------------------------------------------------------------ */

// knownParts keeps, for each shared widget, what each host had when its owner
// last looked. A host that is not kept yet is taken as it is the first time it
// answers: there is nothing newer than the first look.
type knownParts struct {
	db      *sql.DB
	docker  *DockerHandler
	proxmox *ProxmoxHandler
}

func newKnownParts(db *sql.DB) *knownParts {
	return &knownParts{db, NewDockerHandler(db), NewProxmoxHandler(db)}
}

func (k *knownParts) of(ctx context.Context, item int) (map[string][]string, error) {
	var raw string
	err := k.db.QueryRowContext(ctx, "SELECT known FROM board_share_known WHERE item_id = ?", item).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out map[string][]string
	err = json.Unmarshal([]byte(raw), &out)
	return out, err
}

// adopt keeps what a host has, unless it is kept already.
func (k *knownParts) adopt(ctx context.Context, item int, host string, names []string) {
	k.write(ctx, item, map[string][]string{host: names}, "json_patch(excluded.known, known)")
}

// replace keeps what each host has now; one that did not answer stays as it was.
func (k *knownParts) replace(ctx context.Context, item int, hosts map[string][]string) {
	k.write(ctx, item, hosts, "json_patch(known, excluded.known)")
}

func (k *knownParts) write(ctx context.Context, item int, hosts map[string][]string, merged string) {
	kept := map[string][]string{}
	for host, names := range hosts {
		// None is an empty list: null is how a merge takes a key away.
		kept[host] = append([]string{}, names...)
	}
	text, err := json.Marshal(kept)
	if err != nil || len(kept) == 0 {
		return
	}
	if _, err := k.db.ExecContext(ctx, `INSERT INTO board_share_known (item_id, known) VALUES (?, ?)
		ON CONFLICT (item_id) DO UPDATE SET known = `+merged, item, string(text)); err != nil {
		slog.Warn("What a shared widget shows could not be kept", "error", err)
	}
}

// read is what each host of an account has now, of the ones that answer.
func (k *knownParts) read(ctx context.Context, owner int, kind string) map[string][]string {
	out := map[string][]string{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	keep := func(host string, names []string) {
		mu.Lock()
		out[host] = names
		mu.Unlock()
	}
	switch kind {
	case "docker":
		scope := dockerScope{k.docker, owner, isFirstAdmin(k.db, owner)}
		for _, e := range scope.hosts() {
			if !e.Enabled || !scope.usable(e) {
				continue
			}
			wg.Go(func() {
				list, err := ListContainers(ctx, e.address())
				if err != nil {
					return
				}
				names := make([]string, len(list))
				for i, c := range list {
					names[i] = c.Name
				}
				keep(e.ID, names)
			})
		}
	case "proxmox":
		for _, e := range (proxmoxScope{k.proxmox, owner}).enabledHosts() {
			wg.Go(func() {
				res := k.proxmox.overviewOf(ctx, e, nil)
				if res.Error != "" {
					return
				}
				names := make([]string, len(res.Guests))
				for i, g := range res.Guests {
					names[i] = strconv.Itoa(g.VMID)
				}
				keep(e.ID, names)
			})
		}
	}
	wg.Wait()
	return out
}

// look reads what the widgets show in the background: it asks other machines,
// and whoever saved is not made to wait for them.
func (k *knownParts) look(owner int, items []dashboard.Item) {
	if len(items) == 0 {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		read := map[string]map[string][]string{}
		for _, i := range items {
			kind := widgetKind(i)
			if read[kind] == nil {
				read[kind] = k.read(ctx, owner, kind)
			}
			k.replace(ctx, i.ID, read[kind])
		}
	}()
}

// firstLook looks at the widgets somebody now sees that were not looked at yet.
func (k *knownParts) firstLook(ctx context.Context, owner, board int, shown map[int]bool) {
	items, err := boardItems(ctx, k.db, board)
	if err != nil {
		return
	}
	k.look(owner, slices.DeleteFunc(items, func(i dashboard.Item) bool {
		if kind := widgetKind(i); !shown[i.ID] || kind != "docker" && kind != "proxmox" {
			return true
		}
		was, err := k.of(ctx, i.ID)
		return err != nil || was != nil
	}))
}

// savedWidget is called when the owner saves a widget: whoever saves it has its
// containers or machines in front of them. One that nobody sees has nothing kept.
func (k *knownParts) savedWidget(ctx context.Context, owner, id int) {
	if was, err := k.of(ctx, id); err != nil || was == nil {
		return
	}
	items, err := readItems(ctx, k.db, "SELECT "+itemColumns+" FROM items WHERE id = ? AND user_id = ?", id, owner)
	if err == nil {
		k.look(owner, items)
	}
}
