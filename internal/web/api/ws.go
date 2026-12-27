package api

import (
	"context"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/net/websocket"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// SystemStats represents the system telemetry broadcasted via WebSocket
type SystemStats struct {
	CPUUsage    float64 `json:"cpu_usage"`
	RAMUsage    float64 `json:"ram_usage"`
	RAMTotal    uint64  `json:"ram_total"`
	RAMUsed     uint64  `json:"ram_used"`
	Temperature float64 `json:"temperature"`
	// What not every machine gives; absent where it does not.
	Disk   *float64 `json:"disk,omitempty"` // Percent of the disk the data is on.
	Load   *float64 `json:"load,omitempty"` // The average of the last minute.
	NetRx  *float64 `json:"net_rx,omitempty"`
	NetTx  *float64 `json:"net_tx,omitempty"` // Bytes a second.
	Uptime int64    `json:"uptime,omitempty"` // Seconds.
	Host   string   `json:"host,omitempty"`
}

// WSMessage represents a typed message sent over WebSocket
type WSMessage struct {
	Type    string      `json:"type"`
	Payload interface{} `json:"payload"`
}

// Hub maintains the set of active clients and broadcasts messages to the clients.
type Hub struct {
	clients    map[*websocket.Conn]*wsClient
	broadcast  chan WSMessage
	register   chan *websocket.Conn
	unregister chan *websocket.Conn
	mu         sync.Mutex
	// open is how many sockets each account has, for maxSocketsPerAccount.
	open map[int]int

	// StillAllowed says whether the request a socket was opened with would still be let in. A socket outlives
	// the request that opened it, so signing out, closing the session, deleting the account or taking the
	// permission away would otherwise leave it receiving. Nil asks nobody.
	StillAllowed func(*http.Request) bool
	// Recheck is how often that is asked, and so the longest a socket outlives what let it in.
	Recheck time.Duration
}

// wsClient is what the hub keeps about one socket.
type wsClient struct {
	// sending is set while a message is on its way to it. A browser that does not
	// read misses the messages of that time and holds up nobody else.
	sending atomic.Bool
}

func NewHub() *Hub {
	return &Hub{
		broadcast: make(chan WSMessage, 10),
		// Buffered so a (dis)connection does not wait for Run().
		register:   make(chan *websocket.Conn, 16),
		unregister: make(chan *websocket.Conn, 16),
		clients:    make(map[*websocket.Conn]*wsClient),
		open:       make(map[int]int),
		Recheck:    5 * time.Second,
	}
}

// CloseAll closes every connected client with a close frame, so a page and any proxy in between see the socket
// closed on purpose rather than cut. Used before the server is replaced; the pages reconnect to the new one.
func (h *Hub) CloseAll() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for client := range h.clients {
		_ = client.Close()
		delete(h.clients, client)
	}
}

// wsWriteTimeout bounds how long a client may take to read one message. Past it
// the send fails and the client is dropped.
const wsWriteTimeout = 5 * time.Second

func (h *Hub) Run(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			// Shutting down: close what is still connected so the clients see
			// a closed socket rather than a silence they have to time out.
			h.mu.Lock()
			for client := range h.clients {
				client.Close()
				delete(h.clients, client)
			}
			h.mu.Unlock()
			return

		case client := <-h.register:
			h.mu.Lock()
			h.clients[client] = &wsClient{}
			h.mu.Unlock()
			slog.Info("WebSocket client registered")

		case client := <-h.unregister:
			h.mu.Lock()
			if _, ok := h.clients[client]; ok {
				delete(h.clients, client)
				client.Close()
				slog.Info("WebSocket client unregistered")
			}
			h.mu.Unlock()

		case message := <-h.broadcast:
			h.mu.Lock()
			for client, state := range h.clients {
				if state.sending.CompareAndSwap(false, true) {
					go h.send(client, state, message)
				}
			}
			h.mu.Unlock()
		}
	}
}

// send writes one message to one client, on its own so that a client that does
// not read delays only itself, and drops the client when it cannot be written to.
func (h *Hub) send(client *websocket.Conn, state *wsClient, message WSMessage) {
	defer state.sending.Store(false)
	_ = client.SetWriteDeadline(time.Now().Add(wsWriteTimeout))
	if err := websocket.JSON.Send(client, message); err != nil {
		slog.Warn("WebSocket send error", "error", err)
		client.Close()
		h.mu.Lock()
		delete(h.clients, client)
		h.mu.Unlock()
	}
}

// StatsBroadcaster gathers system stats and sends them to the hub
func (h *Hub) StartBroadcasting(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	var net netMeter

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}

		// Optimization: Don't gather stats if no one is listening
		h.mu.Lock()
		clientCount := len(h.clients)
		h.mu.Unlock()

		if clientCount == 0 {
			continue
		}

		stats, err := gatherStats()
		if err != nil {
			slog.Warn("Error gathering stats for WS", "error", err)
			continue
		}
		stats.NetRx, stats.NetTx = net.rate(time.Now())

		// Run may already be gone, and nothing would ever read this. Give up on
		// the send instead of leaving the goroutine parked on it forever.
		select {
		case h.broadcast <- WSMessage{Type: "stats", Payload: stats}:
		case <-ctx.Done():
			return
		}
	}
}

func gatherStats() (SystemStats, error) {
	stats := SystemStats{}

	// RAM
	if mem, err := readMemInfo(); err == nil {
		stats.RAMTotal = mem.Total
		stats.RAMUsed = mem.Used
		if mem.Total > 0 {
			stats.RAMUsage = (float64(mem.Used) / float64(mem.Total)) * 100
		}
	}

	// CPU (Take a shorter sample for periodic broadcasting)
	if cpu, err := calculateCPUUsage(100 * time.Millisecond); err == nil {
		stats.CPUUsage = cpu
	}

	// Temp
	if temp, err := readTemp(); err == nil {
		stats.Temperature = temp
	} else {
		stats.Temperature = -1
	}

	stats.more()
	return stats, nil
}

// sameOriginWS reports whether the WebSocket handshake originates from the same
// host it is served on. Browsers always send Origin on WS upgrades; a mismatch
// indicates a cross-site connection attempt (CSWSH). A missing Origin (e.g. a
// non-browser client) is allowed since there is no cross-site risk there.
//
// Self-hosted note: most operators run behind a reverse proxy, where the
// backend's Host may be the internal address while the browser's Origin is the
// public hostname. X-Forwarded-Host is therefore accepted too, so telemetry
// keeps working behind Pangolin/Traefik/NPM/Caddy — but only when the operator
// has said there is a proxy in front. Without that gate the header is just
// something the caller sends: anyone could name their own site in it and have
// their cross-site socket accepted, riding the victim's session cookie.
func sameOriginWS(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	if strings.EqualFold(u.Host, r.Host) {
		return true
	}
	if os.Getenv("TRUST_PROXY") == "true" {
		if fwd := r.Header.Get("X-Forwarded-Host"); fwd != "" && strings.EqualFold(u.Host, fwd) {
			return true
		}
	}
	return false
}

// wsOriginRefused says a socket was refused because the page's origin and the
// address this server was reached at differ: what a proxy in front that changes
// the address does, and the reason the telemetry widget then shows nothing.
var wsOriginRefused atomic.Bool

// WSOriginRefused says whether the telemetry socket has been refused for its
// origin since this process started.
func WSOriginRefused() bool { return wsOriginRefused.Load() }

// HostStats is the machine's processor, memory and temperature, as the
// telemetry widget gets them. A temperature below zero means no sensor.
func HostStats() SystemStats {
	s, _ := gatherStats()
	return s
}

// maxSocketsPerAccount is how many sockets an account may have open at once: one
// for each page it has open, on every device. Each is held in memory and sent to
// every second, and nothing else bounded them.
const maxSocketsPerAccount = 50

// admit counts a socket in for an account, unless it has as many as it may.
func (h *Hub) admit(account int) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.open[account] >= maxSocketsPerAccount {
		return false
	}
	h.open[account]++
	return true
}

func (h *Hub) leave(account int) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.open[account]--; h.open[account] <= 0 {
		delete(h.open, account)
	}
}

func (h *Hub) HandleWebSocket(w http.ResponseWriter, r *http.Request) {
	if !sameOriginWS(r) {
		wsOriginRefused.Store(true)
		http.Error(w, "error.forbidden", http.StatusForbidden)
		return
	}
	account := middleware.GetUserIDFromContext(r)
	if !h.admit(account) {
		http.Error(w, "error.rate_limited", http.StatusTooManyRequests)
		return
	}
	defer h.leave(account)

	handler := func(ws *websocket.Conn) {
		h.register <- ws
		defer func() { h.unregister <- ws }()

		if h.StillAllowed != nil {
			done := make(chan struct{})
			defer close(done)
			go h.closeWhenRefused(ws, r, done)
		}

		// Keep connection alive
		buf := make([]byte, 1024)
		for {
			_, err := ws.Read(buf)
			if err != nil {
				break
			}
		}
	}

	websocket.Handler(handler).ServeHTTP(w, r)
}

// closeWhenRefused closes the socket once its request would no longer be let in. The page then asks again, and is
// answered as any other request is.
func (h *Hub) closeWhenRefused(ws *websocket.Conn, r *http.Request, done <-chan struct{}) {
	ticker := time.NewTicker(h.Recheck)
	defer ticker.Stop()
	for {
		select {
		case <-done:
			return
		case <-ticker.C:
			if !h.StillAllowed(r) {
				_ = ws.Close()
				return
			}
		}
	}
}
