package web

import (
	"context"
	"crypto/rand"
	"database/sql"
	"embed"
	"encoding/base64"
	"encoding/hex"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	htmltemplate "html/template"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/config"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	// The services a service widget can read and control: each registers itself.
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/adguard"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/arr"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/homeassistant"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/immich"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/jellyfin"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/myspeed"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/pbs"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/pihole"
	_ "git.codigosh.com/CodigoSH/Lastboard/internal/web/services/qbittorrent"
)

// nonceCtxKey carries the per-request CSP nonce through the request context.
type nonceCtxKey struct{}

// cspNonce returns the per-request CSP nonce set by ServeHTTP, or "" if absent.
func cspNonce(r *http.Request) string {
	if v, ok := r.Context().Value(nonceCtxKey{}).(string); ok {
		return v
	}
	return ""
}

//go:embed dist/*
var content embed.FS

type Server struct {
	DB            *sql.DB
	Router        *http.ServeMux
	WSHub         *api.Hub
	health        *api.HealthHistory
	assets        fs.FS
	sessionSecret []byte
	// authProxy is signing in through a proxy in front, read once at start.
	authProxy config.AuthProxy
	// oidc is signing in with a provider, set in the environment or in the settings.
	oidc *api.OIDCHandler
	// locales are the language codes actually shipped, read once from the
	// embedded locale files so the list cannot drift from what exists.
	locales []string
	// backgroundOn is set once the loops that run for the life of the process have started. What reaches out to the
	// release server on a person's behalf waits for it, so a server built for a test never does.
	backgroundOn atomic.Bool
	// forwardedUnread says a proxy's headers have arrived while TRUST_PROXY is
	// off, so About can say the setting is probably wrong.
	forwardedUnread atomic.Bool
	// insecureSeen says somebody reached this server over plain HTTP from
	// another machine.
	insecureSeen atomic.Bool
	// startedAt is when this process started, for the uptime About shows.
	startedAt time.Time
}

func NewServer(db *sql.DB) *Server {
	// Initialize Session Secret
	secret := initSessionSecret(db)

	// Root the assets to the 'dist' folder
	assets, err := fs.Sub(content, "dist")
	if err != nil {
		// Fallback for local dev or build failure (won't happen if strict embed but good safety)
		slog.Warn("Embed 'dist' failed, using local filesystem", "error", err)
		assets = osDir("./web/dist")
	}

	s := &Server{
		startedAt:     time.Now(),
		DB:            db,
		Router:        http.NewServeMux(),
		WSHub:         api.NewHub(),
		health:        api.NewHealthHistory(db),
		assets:        assets,
		sessionSecret: secret,
		locales:       shippedLocales(assets),
	}

	s.routes()
	return s
}

// StartBackground launches the loops that run for the life of the process. They
// stop when ctx is cancelled, and wg is done only once every one of them has
// returned — so a restart cannot catch one mid-write.
func (s *Server) StartBackground(ctx context.Context, wg *sync.WaitGroup) {
	s.backgroundOn.Store(true)
	tasks := map[string]func(){
		"websocket hub":   func() { s.WSHub.Run(ctx) },
		"stats broadcast": func() { s.WSHub.StartBroadcasting(ctx, 1*time.Second) },
		"update check": func() {
			h := api.NewUpdateHandler(s.DB)
			h.Texts, h.Push = alerttext.New(s.assets), api.NewPushSender(s.DB)
			h.CheckForUpdatesBackground(ctx, s.WSHub)
		},
		// This machine once a minute, and the servers some Server Health widget charts.
		"server health history": func() { s.health.Run(ctx) },
		// Idle unless some API widget draws its figure over time.
		"widget history": func() { api.NewWidgetAPIHandler(s.DB).KeepHistory(ctx) },
		// Idle unless monitoring_mode is "background"; then it records status
		// history 24/7 on its own interval.
		"monitor scheduler": func() { api.NewMonitorScheduler(s.DB).WithCatalog(alerttext.New(s.assets)).Run(ctx) },
	}

	for name, task := range tasks {
		wg.Add(1)
		go func(name string, task func()) {
			defer wg.Done()
			task()
			slog.Debug("background task stopped", "task", name)
		}(name, task)
	}
}

func initSessionSecret(db *sql.DB) []byte {
	var secretHex string
	err := db.QueryRow("SELECT value FROM system_settings WHERE key = 'session_secret'").Scan(&secretHex)
	if err == sql.ErrNoRows {
		// Generate new secret
		bytes := make([]byte, 32)
		if _, err := rand.Read(bytes); err != nil {
			slog.Error("Failed to generate session secret", "error", err)
			os.Exit(1)
		}
		secretHex = hex.EncodeToString(bytes)
		_, err := db.Exec("INSERT INTO system_settings (key, value) VALUES ('session_secret', ?)", secretHex)
		if err != nil {
			// Fatal: a non-persisted secret lives only in memory, so the next
			// restart generates a new one and silently invalidates every
			// session. Fail loudly instead of logging a warning nobody sees.
			slog.Error("Failed to persist session secret", "error", err)
			os.Exit(1)
		}
	} else if err != nil {
		slog.Error("Failed to load session secret", "error", err)
		os.Exit(1)
	}

	secret, err := hex.DecodeString(secretHex)
	if err != nil {
		slog.Error("Invalid session secret in DB", "error", err)
		os.Exit(1)
	}
	return secret
}

// Simple wrapper to implement fs.FS for os directories if needed
type osDir string

func (d osDir) Open(name string) (fs.File, error) {
	cleaned := filepath.Clean("/" + name)
	return os.Open(filepath.Join(string(d), cleaned))
}

func (s *Server) routes() {
	// Middleware wrapping
	setupCheck := middleware.SetupRequired(s.DB)
	authCheck := middleware.AuthRequired(s.DB, s.sessionSecret)
	s.authProxy = middleware.LoadAuthProxy()
	// What cannot be used in it is reported with the rest of the configuration.

	protect := func(h http.Handler) http.Handler {
		return middleware.RateLimit(setupCheck(authCheck(h)))
	}
	// The same, for the pictures a board asks for all at once.
	protectPicture := func(h http.Handler) http.Handler {
		return middleware.RateLimitPictures(setupCheck(authCheck(h)))
	}

	// File Server for static assets with gzip compression and cache headers.
	fileServer := middleware.StaticAssets(http.FileServer(http.FS(s.assets)))

	// Dynamic Index Handler (UNPROTECTED wrapper to check for static files first)
	// We need 'protect' middleware available for the fallback
	// Every route behind protect says what it needs: need names the permission,
	// anyAccount is for what every signed-in account may do. A test reads this
	// file and refuses a protected route declared with neither, so one added
	// tomorrow cannot be open to every account by forgetting to say.
	need := func(c access.Cap, h http.HandlerFunc) http.Handler { return api.Need(s.DB, c, h) }
	anyAccount := func(h http.HandlerFunc) http.Handler { return api.AnyAccount(s.DB, h) }

	protectedIndex := protect(http.HandlerFunc(s.serveIndex))

	indexHandler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		path := r.URL.Path

		// Demo-Only mode: redirect all non-asset traffic to /demo
		if config.DemoOnly() {
			// Allow static assets through
			if path != "/" && path != "/index.html" {
				f, err := s.assets.Open(strings.TrimPrefix(path, "/"))
				if err == nil {
					f.Close()
					fileServer.ServeHTTP(w, r)
					return
				}
			}
			if strings.HasPrefix(path, "/api/") {
				http.Error(w, "error.not_found", http.StatusNotFound)
				return
			}
			http.Redirect(w, r, "/demo", http.StatusFound)
			return
		}

		// 1. Explicit Public Pages
		if path == "/login" || path == "/login.html" {
			s.serveLoginPage(w, r)
			return
		}
		// Public too: it is fetched from the login page. It names the
		// account's panel when there is a session.
		if path == "/manifest.json" {
			s.serveManifest(w, r)
			return
		}
		// 2. Try to serve static file (Public)
		// If it's a file that exists in assets, serve it.
		// Avoid serving raw template files as static assets.
		if path != "/" && path != "/index.html" && path != "/login.html" {
			f, err := s.assets.Open(strings.TrimPrefix(path, "/"))
			if err == nil {
				f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
		}

		// An address under /api that no route claims is a missing endpoint, not a
		// page: answering it with the dashboard's HTML and a 200 made a mistyped
		// call look as if it had worked.
		if strings.HasPrefix(path, "/api/") {
			http.Error(w, "error.not_found", http.StatusNotFound)
			return
		}

		// 3. Fallback to Protected Index (SPA Root)
		// If we got here, it's either "/" or a client-side route, OR a real 404.
		// We treat it as SPA root which requires Auth.
		protectedIndex.ServeHTTP(w, r)
	})

	// Mount UNPROTECTED handler because it handles its own static file exemption
	s.Router.Handle("/", indexHandler)

	// Public Health Check (Docker / orchestrator)
	s.Router.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte(`{"status":"ok"}`))
	})

	// Demo Route — only available when DEMO_ONLY=true.
	// In normal production installs this returns 404 so the route is invisible.
	s.Router.HandleFunc("/demo", func(w http.ResponseWriter, r *http.Request) {
		if !config.DemoOnly() {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		s.serveIndexDemo(w, r)
	})

	// A demo is the page and nothing behind it, so nothing below is there to be
	// called. The first-run setup above all: a demo has no account, so whoever
	// asked for one first became the administrator of the server it runs on.
	if config.DemoOnly() {
		return
	}

	// Public Routes requiring explicit handlers to bypass 'protect' wrapper if needed?
	// The previous logic used specific handlers.
	// We need to keep the explicit handlers from strict server.go but updated for FS.

	// Login Page (Public)
	s.Router.HandleFunc("/login", func(w http.ResponseWriter, r *http.Request) {
		// Prevent aggressive caching for HTML
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		w.Header().Set("Pragma", "no-cache")
		w.Header().Set("Expires", "0")

		// Check if setup is needed (Clean Install)
		var exists bool
		if err := s.DB.QueryRow("SELECT EXISTS(SELECT 1 FROM users)").Scan(&exists); err != nil {
			slog.Error("Database error", "error", err)
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		if !exists {
			http.Redirect(w, r, "/setup", http.StatusSeeOther)
			return
		}

		// Already signed in: go to the dashboard.
		if s.hasLiveSession(r) {
			http.Redirect(w, r, "/", http.StatusSeeOther)
			return
		}
		// Render login page with template data (e.g. DemoOnly flag)
		s.serveLoginPage(w, r)
	})

	// Auth API
	authHandler := api.NewAuthHandler(s.DB, s.sessionSecret)
	authHandler.AuthProxy = s.authProxy
	// RefuseCrossSite because these two create the session the CSRF token is
	// compared against, so they have nothing to compare yet — see the comment
	// on the middleware.
	s.Router.Handle("POST /api/login", middleware.RateLimit(middleware.RefuseCrossSite(http.HandlerFunc(authHandler.Login))))
	// The code after the password, for an account with a second step. Public like
	// the sign-in: what it needs is the challenge the password earned.
	s.Router.Handle("POST /api/login/2fa", middleware.RateLimit(middleware.RefuseCrossSite(http.HandlerFunc(authHandler.LoginSecondStep))))
	// Signing in with a passkey, instead of the password. Public like the sign-in.
	s.Router.Handle("POST /api/login/passkey/begin", middleware.RateLimit(middleware.RefuseCrossSite(http.HandlerFunc(authHandler.PasskeyLoginBegin))))
	s.Router.Handle("POST /api/login/passkey/finish", middleware.RateLimit(middleware.RefuseCrossSite(http.HandlerFunc(authHandler.PasskeyLoginFinish))))
	s.Router.Handle("POST /logout", protect(anyAccount(authHandler.Logout)))

	// Signing in with an OpenID Connect provider, when the operator names one. The callback is public: it is
	// where the provider sends the browser, and it trusts only what the journey it closes was started with.
	{
		fromEnv, _ := config.ReadOIDC(os.LookupEnv)
		oidcHandler := api.NewOIDCHandler(s.DB, fromEnv, config.OIDCRedirect(os.LookupEnv), authHandler)
		s.oidc = oidcHandler
		s.Router.Handle("GET /api/oidc/provider", protect(need(access.Admin, oidcHandler.Provider)))
		s.Router.Handle("PUT /api/oidc/provider", protect(need(access.Admin, oidcHandler.SaveProvider)))
		s.Router.Handle("DELETE /api/oidc/provider", protect(need(access.Admin, oidcHandler.RemoveProvider)))
		s.Router.Handle("POST /api/login/oidc/begin", middleware.RateLimit(middleware.RefuseCrossSite(http.HandlerFunc(oidcHandler.LoginBegin))))
		s.Router.Handle("GET "+config.OIDCCallbackPath, middleware.RateLimit(http.HandlerFunc(oidcHandler.Callback)))
		s.Router.Handle("GET /api/oidc", protect(anyAccount(oidcHandler.Status)))
		s.Router.Handle("POST /api/oidc/link", protect(anyAccount(oidcHandler.LinkBegin)))
		s.Router.Handle("POST /api/oidc/unlink", protect(anyAccount(oidcHandler.Unlink)))
	}

	// Where the account is signed in, and ending any of it.
	sessionHandler := &api.SessionHandler{DB: s.DB}
	s.Router.Handle("GET /api/sessions", protect(anyAccount(sessionHandler.List)))
	s.Router.Handle("DELETE /api/sessions/{id}", protect(anyAccount(sessionHandler.Close)))
	s.Router.Handle("POST /api/sessions/close-others", protect(anyAccount(sessionHandler.CloseOthers)))

	// The account's own second step, and the administrator taking it off another.
	twoFactorHandler := &api.TwoFactorHandler{DB: s.DB}
	s.Router.Handle("GET /api/2fa", protect(anyAccount(twoFactorHandler.Status)))
	s.Router.Handle("POST /api/2fa/setup", protect(anyAccount(twoFactorHandler.Setup)))
	s.Router.Handle("POST /api/2fa/enable", protect(anyAccount(twoFactorHandler.Enable)))
	s.Router.Handle("POST /api/2fa/disable", protect(anyAccount(twoFactorHandler.Disable)))
	s.Router.Handle("POST /api/2fa/recovery-codes", protect(anyAccount(twoFactorHandler.RecoveryCodes)))
	s.Router.Handle("POST /api/users/2fa/remove", protect(need(access.Admin, twoFactorHandler.RemoveForUser)))

	// The account's own passkeys.
	passkeyHandler := &api.PasskeyHandler{DB: s.DB}
	s.Router.Handle("GET /api/passkeys", protect(anyAccount(passkeyHandler.List)))
	s.Router.Handle("POST /api/passkeys/register/begin", protect(anyAccount(passkeyHandler.RegisterBegin)))
	s.Router.Handle("POST /api/passkeys/register/finish", protect(anyAccount(passkeyHandler.RegisterFinish)))
	s.Router.Handle("DELETE /api/passkeys/{id}", protect(anyAccount(passkeyHandler.Delete)))

	// Dashboard API
	dashHandler := api.NewDashboardHandler(s.DB)
	s.Router.Handle("/api/dashboard", middleware.GzipJSON(protect(anyAccount(dashHandler.GetDashboard))))
	s.Router.Handle("POST /api/dashboard/item", protect(need(access.BoardEdit, dashHandler.CreateItem)))
	s.Router.Handle("PATCH /api/dashboard/item/{id}/move", protect(need(access.BoardEdit, dashHandler.MoveItem)))
	s.Router.Handle("PATCH /api/dashboard/item/", protect(need(access.BoardEdit, dashHandler.UpdateItem)))
	s.Router.Handle("DELETE /api/dashboard/item/", protect(need(access.BoardEdit, dashHandler.DeleteItem)))
	widgetSecretsHandler := api.NewWidgetSecretsHandler(s.DB)
	s.Router.Handle("GET /api/widget/{id}/secrets", protect(anyAccount(widgetSecretsHandler.List)))
	s.Router.Handle("PUT /api/widget/{id}/secrets", protect(need(access.BoardEdit, widgetSecretsHandler.Update)))
	s.Router.Handle("POST /api/widget/{id}/api-fetch", protect(need(access.WidgetAPI, api.NewWidgetAPIHandler(s.DB).Fetch)))
	remoteStatsHandler := api.NewRemoteStatsHandler(s.DB)
	remoteStatsHandler.History = s.health
	s.Router.Handle("GET /api/server/history", protect(need(access.ServerTelemetry, s.health.Get)))
	// Each core and every disk, for the views that draw them.
	s.Router.Handle("GET /api/server/more", protect(need(access.ServerTelemetry, api.GetHostMore)))
	// What runs on the machine is more than how loaded it is, which is all that permission gives.
	s.Router.Handle("GET /api/server/processes", protect(need(access.Admin, api.GetProcesses)))
	s.Router.Handle("GET /api/widget/{id}/remote-stats", protect(need(access.WidgetRemoteStats, remoteStatsHandler.Get)))
	s.Router.Handle("POST /api/widget/remote-stats/test", protect(need(access.WidgetRemoteStats, remoteStatsHandler.Test)))
	// Service widgets: reading a service is an API widget's reach; its buttons
	// are a permission of their own.
	serviceHandler := api.NewServiceWidgetHandler(s.DB)
	s.Router.Handle("GET /api/services", protect(need(access.WidgetAPI, serviceHandler.Schemas)))
	s.Router.Handle("GET /api/widget/{id}/service", protect(need(access.WidgetAPI, serviceHandler.Get)))
	s.Router.Handle("POST /api/widget/service/test", protect(need(access.WidgetAPI, serviceHandler.Test)))
	s.Router.Handle("POST /api/widget/service/choices", protect(need(access.WidgetAPI, serviceHandler.Choices)))
	// A code only a reading gives, to who may have that reading: a guest of a shared board too.
	s.Router.Handle("GET "+services.PicturePath+"{code}", protectPicture(anyAccount(serviceHandler.Picture)))
	s.Router.Handle("POST /api/widget/{id}/service/action", protect(need(access.ServiceControl, serviceHandler.Action)))
	// An API widget made with a service's preset becomes that service's widget (board_edit checked inside).
	s.Router.Handle("POST /api/widget/{id}/service/convert", protect(need(access.WidgetAPI, serviceHandler.Convert)))
	s.Router.Handle("POST /api/dashboard/health/batch", protect(need(access.WatchStatus, dashHandler.CheckHealthBatch)))

	// Icons, kept locally so the dashboard doesn't ask a CDN on every paint.
	iconHandler := api.NewIconHandler(s.DB)
	s.Router.Handle("POST /api/icons", protect(need(access.IconsInternet, iconHandler.Store)))
	// More specific than the catch-all below it, which ServeMux honours: these
	// two are about the board's icons, not about serving one.
	s.Router.Handle("GET /api/icons/pending", protect(anyAccount(iconHandler.PendingStatus)))
	s.Router.Handle("POST /api/icons/localize", protect(need(access.IconsInternet, iconHandler.Localize)))
	s.Router.Handle("GET /api/icons/", protect(anyAccount(iconHandler.Serve)))

	// Generic API widget (server-side fetch + field extraction)
	widgetHandler := api.NewWidgetHandler()
	s.Router.Handle("POST /api/widget/api-fetch", protect(need(access.WidgetAPI, widgetHandler.ApiFetch)))

	// Multi-Dashboard API
	multiDashHandler := api.NewMultiDashboardHandler(s.DB)
	multiDashHandler.Texts = alerttext.New(s.assets)
	// A board shared with other accounts: who sees it and what, which is the
	// administrator's to say, and what they are answered, which asks for no
	// permission of theirs because it checks that they were given it.
	shareHandler := api.NewBoardShareHandler(s.DB)
	s.Router.Handle("GET /api/dashboards/{id}/shares", protect(need(access.Admin, shareHandler.Get)))
	s.Router.Handle("PUT /api/dashboards/{id}/shares", protect(need(access.Admin, shareHandler.Put)))
	s.Router.Handle("POST /api/dashboards/{id}/shares/preview", middleware.GzipJSON(protect(need(access.Admin, shareHandler.Preview))))
	s.Router.Handle("GET /api/dashboards/{id}/statuses", protect(anyAccount(dashHandler.SharedStatuses)))
	s.Router.Handle("GET /api/dashboards", protect(anyAccount(multiDashHandler.GetDashboards)))
	s.Router.Handle("POST /api/dashboards", protect(need(access.BoardMultiple, multiDashHandler.CreateDashboard)))
	s.Router.Handle("DELETE /api/dashboards/", protect(need(access.BoardEdit, multiDashHandler.DeleteDashboard)))
	s.Router.Handle("PATCH /api/dashboards/", protect(need(access.BoardEdit, multiDashHandler.RenameDashboard)))
	s.Router.Handle("POST /api/dashboards/{id}/default", protect(anyAccount(multiDashHandler.SetDefaultDashboard)))
	s.Router.Handle("PUT /api/dashboards/reorder", protect(need(access.BoardEdit, multiDashHandler.ReorderDashboards)))

	// Proxmox. Each account has its own connections, and the credential never
	// leaves the server, so unlike the Docker widget nothing about it is passed
	// in a query string. Power actions only reach the caller's own hosts — see
	// the handler.
	proxmoxHandler := api.NewProxmoxHandler(s.DB)
	s.Router.Handle("GET /api/proxmox/settings", protect(need(access.ProxmoxView, proxmoxHandler.GetSettings)))
	s.Router.Handle("POST /api/proxmox/settings", protect(need(access.ProxmoxView, proxmoxHandler.UpdateSettings)))
	s.Router.Handle("GET /api/proxmox/overview", middleware.GzipJSON(protect(need(access.ProxmoxView, proxmoxHandler.GetOverview))))
	s.Router.Handle("GET /api/proxmox/curve", middleware.GzipJSON(protect(need(access.ProxmoxView, proxmoxHandler.GetCurve))))
	s.Router.Handle("GET /api/proxmox/series", middleware.GzipJSON(protect(need(access.ProxmoxView, proxmoxHandler.GetSeries))))
	s.Router.Handle("GET /api/proxmox/tasks", middleware.GzipJSON(protect(need(access.ProxmoxView, proxmoxHandler.GetTasks))))
	s.Router.Handle("GET /api/proxmox/task-log", middleware.GzipJSON(protect(need(access.ProxmoxView, proxmoxHandler.GetTaskLog))))
	s.Router.Handle("GET /api/proxmox/journal", middleware.GzipJSON(protect(need(access.ProxmoxView, proxmoxHandler.GetNodeJournal))))
	s.Router.Handle("POST /api/proxmox/power", protect(need(access.ProxmoxControl, proxmoxHandler.Power)))
	s.Router.Handle("POST /api/proxmox/addresses", protect(need(access.ProxmoxView, proxmoxHandler.Addresses)))
	s.Router.Handle("POST /api/proxmox/icon", protect(need(access.ProxmoxView, proxmoxHandler.SetIcon)))

	// What an account chose not to add to its board from a host.
	detectHandler := api.NewDetectHandler(api.NewUserSettings(s.DB))
	s.Router.Handle("GET /api/detect/dismissed", protect(need(access.BoardEdit, detectHandler.Get)))
	s.Router.Handle("POST /api/detect/dismissed", protect(need(access.BoardEdit, detectHandler.Change)))

	lookStyles := api.NewLookStylesHandler(api.NewUserSettings(s.DB))
	s.Router.Handle("GET /api/look-styles", protect(need(access.BoardEdit, lookStyles.Get)))
	s.Router.Handle("PUT /api/look-styles", protect(need(access.BoardEdit, lookStyles.Put)))

	// Docker API
	dockerHandler := api.NewDockerHandler(s.DB)
	// The account's own list of hosts, as Proxmox keeps its hypervisors.
	s.Router.Handle("GET /api/docker/settings", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.GetSettings))))
	s.Router.Handle("POST /api/docker/settings", protect(need(access.DockerView, dockerHandler.UpdateSettings)))
	s.Router.Handle("POST /api/docker/containers", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.ListContainersFor))))
	s.Router.Handle("POST /api/docker/stats", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.StatsFor))))
	s.Router.Handle("POST /api/docker/agent-version", protect(need(access.DockerView, dockerHandler.AgentVersionFor)))
	s.Router.Handle("POST /api/docker/engine", protect(need(access.DockerView, dockerHandler.EngineFor)))
	s.Router.Handle("POST /api/docker/detail", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.Detail))))
	s.Router.Handle("POST /api/docker/host-size", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.HostSize))))
	s.Router.Handle("POST /api/docker/disk-usage", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.DiskUsage))))
	s.Router.Handle("POST /api/docker/icon", protect(need(access.DockerView, dockerHandler.SetIcon)))
	s.Router.Handle("POST /api/docker/logs", middleware.GzipJSON(protect(need(access.DockerView, dockerHandler.Logs))))
	s.Router.Handle("POST /api/docker/action", protect(need(access.DockerControl, dockerHandler.Action)))

	// User API
	userHandler := api.NewUserHandler(s.DB)
	s.Router.Handle("/api/me", protect(anyAccount(userHandler.GetMe)))
	s.Router.Handle("POST /api/user/update-profile", protect(anyAccount(userHandler.UpdateProfile)))
	s.Router.Handle("POST /api/user/change-password", protect(anyAccount(userHandler.ChangePassword)))
	s.Router.Handle("POST /api/user/preferences", protect(anyAccount(userHandler.UpdatePreferences)))
	s.Router.Handle("PUT /api/user/label", protect(need(access.Admin, userHandler.SetOwnLabel)))

	// Admin User Management
	s.Router.Handle("GET /api/users", protect(need(access.Admin, userHandler.GetUsers)))
	s.Router.Handle("POST /api/users", protect(need(access.Admin, userHandler.CreateUser)))
	s.Router.Handle("PUT /api/users", protect(need(access.Admin, userHandler.UpdateUser)))
	s.Router.Handle("POST /api/users/delete", protect(need(access.Admin, userHandler.DeleteUser)))

	// Setup Page (Secured)
	s.Router.HandleFunc("/setup", func(w http.ResponseWriter, r *http.Request) {
		// Prevent aggressive caching for HTML
		w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
		w.Header().Set("Pragma", "no-cache")
		w.Header().Set("Expires", "0")
		// Security Check: If users exist, redirect to login
		var exists bool
		err := s.DB.QueryRow("SELECT EXISTS(SELECT 1 FROM users)").Scan(&exists)
		if err != nil {
			slog.Error("Error checking system state", "error", err)
			http.Error(w, "general.internal_error", http.StatusInternalServerError)
			return
		}

		if exists {
			// Already signed in: go to the dashboard.
			if s.hasLiveSession(r) {
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}

			// CRITICAL: Prevent access to HTML
			http.Redirect(w, r, "/login", http.StatusSeeOther)
			return
		}

		s.serveSetupPage(w, r)
	})

	// Setup API — public and state-changing, so rate limited like /api/login.
	setupHandler := api.NewSetupHandler(s.DB)
	setupHandler.Texts = alerttext.New(s.assets)
	s.Router.Handle("POST /api/setup", middleware.RateLimit(middleware.RefuseCrossSite(http.HandlerFunc(setupHandler.SetupSystem))))

	// System API
	systemHandler := api.NewSystemHandler(s.DB)
	s.Router.Handle("GET /api/system/attention", protect(need(access.Admin, s.handleAttention)))
	s.Router.Handle("GET /api/system/details", protect(need(access.Admin, s.handleServerDetails)))
	s.Router.Handle("POST /api/system/backup", protect(need(access.Admin, systemHandler.DownloadProtectedBackup)))
	s.Router.Handle("POST /api/system/restore", protect(need(access.Admin, systemHandler.RestoreBackup)))
	s.Router.Handle("POST /api/system/reset", protect(need(access.Admin, systemHandler.FactoryReset)))

	// Update API
	updateHandler := api.NewUpdateHandler(s.DB)
	updateHandler.Texts, updateHandler.Push = alerttext.New(s.assets), api.NewPushSender(s.DB)
	s.Router.Handle("GET /api/system/update/check", protect(anyAccount(updateHandler.CheckUpdate)))
	s.Router.Handle("POST /api/system/update/perform", protect(need(access.Admin, updateHandler.PerformUpdate)))

	// Monitoring settings API
	alertTexts := alerttext.New(s.assets)
	monitorHandler := api.NewMonitorHandler(s.DB)
	monitorHandler.Texts = alertTexts
	// A channel switched on for new versions hears of the one that is waiting without waiting for the next look.
	monitorHandler.OnUpdatesChannel = func() {
		if s.backgroundOn.Load() {
			updateHandler.NotifyNow()
		}
	}
	sharedWidgets := api.NewSharedWidgetHandler(s.DB, s.health, monitorHandler)
	s.Router.Handle("POST /api/widget/{id}/shared", middleware.GzipJSON(protect(anyAccount(sharedWidgets.Read))))
	s.Router.Handle("GET /api/monitor/settings", protect(need(access.WatchMonitor, monitorHandler.GetSettings)))
	s.Router.Handle("POST /api/monitor/settings", protect(need(access.WatchMonitor, monitorHandler.UpdateSettings)))
	// Where the alerts go: a list per account, each channel on its own switch, and a test for any of them.
	s.Router.Handle("GET /api/monitor/channels", protect(need(access.WatchAlerts, monitorHandler.GetChannels)))
	s.Router.Handle("POST /api/monitor/channels", protect(need(access.WatchAlerts, monitorHandler.UpdateChannels)))
	s.Router.Handle("POST /api/monitor/channels/test", protect(need(access.WatchAlerts, monitorHandler.TestChannel)))

	// The browsers an account asked to be told, by a notification, when a service of its falls over.
	// Alerts are what they carry, so they are asked for with the permission alerts are.
	pushHandler := api.NewPushHandler(s.DB)
	pushHandler.Texts = alertTexts
	s.Router.Handle("GET /api/push/key", protect(need(access.WatchAlerts, pushHandler.Key)))
	s.Router.Handle("GET /api/push/subscriptions", protect(need(access.WatchAlerts, pushHandler.List)))
	s.Router.Handle("POST /api/push/subscriptions", protect(need(access.WatchAlerts, pushHandler.Subscribe)))
	s.Router.Handle("DELETE /api/push/subscriptions/{id}", protect(need(access.WatchAlerts, pushHandler.Delete)))
	s.Router.Handle("POST /api/push/test", protect(need(access.WatchAlerts, pushHandler.Test)))

	// Import / export API
	impExpHandler := api.NewImportExportHandler(s.DB)
	s.Router.Handle("GET /api/export/native", protect(need(access.BoardTransfer, impExpHandler.ExportNative)))
	s.Router.Handle("POST /api/import/parse", protect(need(access.BoardTransfer, impExpHandler.ImportParse)))
	s.Router.Handle("GET /api/monitor/history", middleware.GzipJSON(protect(need(access.WatchMonitor, monitorHandler.GetHistory))))
	s.Router.Handle("DELETE /api/monitor/history", protect(need(access.WatchMonitor, monitorHandler.ClearHistory)))
	// Hold back the alerts of one service for a while; its checks and history go on.
	s.Router.Handle("POST /api/monitor/mute", protect(need(access.WatchMonitor, monitorHandler.SetMute)))
	s.Router.Handle("DELETE /api/monitor/mute", protect(need(access.WatchMonitor, monitorHandler.ClearMute)))
	s.Router.Handle("GET /api/monitor/checks", middleware.GzipJSON(protect(need(access.WatchMonitor, monitorHandler.GetChecks))))
	s.Router.Handle("GET /api/monitor/overview", middleware.GzipJSON(protect(need(access.WatchMonitor, monitorHandler.GetOverview))))
	s.Router.Handle("GET /api/monitor/trend", middleware.GzipJSON(protect(need(access.WatchMonitor, monitorHandler.GetTrend))))
	s.Router.Handle("GET /api/monitor/incidents", middleware.GzipJSON(protect(need(access.WatchMonitor, monitorHandler.GetIncidents))))

	// WebSocket Endpoint
	s.WSHub.StillAllowed = func(r *http.Request) bool { return api.StillMay(s.DB, access.ServerTelemetry, r) }
	s.Router.Handle("/ws", protect(need(access.ServerTelemetry, s.WSHub.HandleWebSocket)))
}

// hasLiveSession says whether the request carries a session that the
// application itself would accept. Judging by the signature alone is not enough:
// a session from before a password change is perfectly signed and is refused by
// the app, which sends the person to the login page — which, believing the
// signature, sent them straight back. Both ends have to ask the same question.
//
// Behind a proxy that signs people in, the account it names counts too: the
// sign-in page is not shown to somebody the proxy has already signed in.
func (s *Server) hasLiveSession(r *http.Request) bool {
	if _, err := middleware.ResolveSessionBehind(s.DB, s.sessionSecret, s.authProxy, r); err == nil {
		return true
	}
	return middleware.ProxyNamesAnAccount(s.DB, s.authProxy, r)
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Per-request CSP nonce for the handful of inline <script> blocks (the
	// runtime config and the theme bootstrap). This lets script-src drop
	// 'unsafe-inline', so injected markup can no longer execute as script.
	// style-src keeps 'unsafe-inline' intentionally: the UI relies on inline
	// style attributes and per-component <style> injected into shadow roots.
	// form-action is named because default-src does not cover it: a form drawn by
	// injected markup must not be able to send what is typed into it elsewhere.
	// Nor does it cover base-uri: a <base> of its own would move every relative
	// address of the page to another server.
	nonceBytes := make([]byte, 16)
	_, _ = rand.Read(nonceBytes)
	nonce := base64.StdEncoding.EncodeToString(nonceBytes)
	r = r.WithContext(context.WithValue(r.Context(), nonceCtxKey{}, nonce))
	s.noticeForwarded(r)
	s.noticeInsecure(r)

	// Security Headers
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Frame-Options", "SAMEORIGIN")
	w.Header().Set("Referrer-Policy", "strict-origin-when-cross-origin")
	w.Header().Set("Content-Security-Policy",
		"default-src 'self'; "+
			"script-src 'self' 'nonce-"+nonce+"'; "+
			"style-src 'self' 'unsafe-inline'; "+
			"img-src 'self' data: https:; "+
			"connect-src 'self' wss: ws: https://cdn.jsdelivr.net https://api.github.com https://git.codigosh.com https://*.open-meteo.com; "+
			"font-src 'self'; "+
			"object-src 'none'; "+
			"base-uri 'self'; "+
			"form-action 'self'; "+
			"frame-ancestors 'self'")

	// Nothing here belongs in a search engine. A private dashboard has no page anyone should find by
	// searching, and the one a crawler reaches without a session is the login (or, on an instance that
	// has no account yet, the setup page): listing it tells whoever searches for the product's title
	// where instances are. A public demo has one more reason, which is that every URL renders the same
	// page from mock data and it would compete with the real site as duplicate content.
	//
	// It is a header and not a robots.txt rule on purpose. Disallowing crawling would hide this
	// instruction from the crawler, and a page that cannot be fetched cannot be told not to be listed:
	// the address would stay in the index as a blocked one. So crawling is left allowed and every answer,
	// of whatever kind, says not to index it. It stops the search engines that obey; it does not hide an
	// instance from scanners, and the protection that matters is the sign-in.
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")

	// HSTS (HTTP Strict Transport Security)
	// Only send over HTTPS to prevent MITM attacks
	// max-age=31536000 is one year, for this host alone: the others of the domain are not ours to decide for
	if util.IsSecureRequest(r) {
		w.Header().Set("Strict-Transport-Security", "max-age=31536000")
	}

	// Nothing under /api/ may be kept by anything between the server and the
	// person: it is per-account data that changes under their feet (a note edited
	// on another device), and with no instruction at all a proxy or CDN in front
	// is free to decide for itself how long a copy of it is good for. A handler
	// that does want caching — the stored icons are immutable — sets its own,
	// which replaces this.
	if strings.HasPrefix(r.URL.Path, "/api/") {
		w.Header().Set("Cache-Control", "no-store")
	}

	s.Router.ServeHTTP(w, r)
}

// anyPasskey reports whether some account has a passkey. The sign-in page does
// not know who is in front of it, so this is about the installation and not the
// person. When it cannot be read the button stays out: the password still works.
func (s *Server) anyPasskey(r *http.Request) bool {
	var found bool
	if err := s.DB.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM user_passkeys)`).Scan(&found); err != nil {
		slog.Warn("login page: could not look for passkeys", "error", err)
		return false
	}
	return found
}

// serveLoginPage renders login.html as a Go template, injecting server-side flags.
// DemoOnly: when true, the "Try Demo" button is rendered; otherwise completely absent.
// Passkeys: the same for the passkey button, which is of no use until an account has one.
func (s *Server) serveLoginPage(w http.ResponseWriter, r *http.Request) {
	tmpl, err := htmltemplate.ParseFS(s.assets, "login.html")
	if err != nil {
		slog.Error("Error loading login template", "error", err)
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	language := preferredLanguage(r.Header.Get("Accept-Language"), s.locales)
	data := struct {
		DemoOnly   bool
		Passkeys   bool
		Provider   string
		Nonce      string
		Language   string
		Direction  string
		ThemeColor string
	}{
		DemoOnly:   config.DemoOnly(),
		Passkeys:   s.anyPasskey(r),
		Provider:   s.oidc.Name(r.Context()),
		Nonce:      cspNonce(r),
		Language:   language,
		Direction:  directionOf(language),
		ThemeColor: themeColorFromRequest(r),
	}

	if err := tmpl.Execute(w, data); err != nil {
		slog.Error("Error executing login template", "error", err)
	}
}

// serveSetupPage renders setup.html as a Go template so its inline theme-bootstrap
// script can carry the per-request CSP nonce (served as a template, not a static
// file, for that reason). Callers must have already verified no users exist.
func (s *Server) serveSetupPage(w http.ResponseWriter, r *http.Request) {
	tmpl, err := htmltemplate.ParseFS(s.assets, "setup.html")
	if err != nil {
		slog.Error("Error loading setup template", "error", err)
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	language := preferredLanguage(r.Header.Get("Accept-Language"), s.locales)
	data := struct {
		Nonce      string
		Language   string
		Direction  string
		ThemeColor string
	}{
		Nonce:      cspNonce(r),
		Language:   language,
		Direction:  directionOf(language),
		ThemeColor: themeColorFromRequest(r),
	}

	if err := tmpl.Execute(w, data); err != nil {
		slog.Error("Error executing setup template", "error", err)
	}
}

func (s *Server) serveIndex(w http.ResponseWriter, r *http.Request) {
	// Prevent aggressive caching for HTML so we always get fresh asset links
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	w.Header().Set("Expires", "0")

	username := middleware.GetUserFromContext(r)
	var projectName string = "Lastboard"
	var dbTheme string = ""
	var dbLanguage string = ""

	if username != "" {
		// Fetch Project Name, Theme AND language
		err := s.DB.QueryRowContext(r.Context(),
			"SELECT project_name, COALESCE(theme, ''), COALESCE(language, '') FROM users WHERE username = ?",
			username).Scan(&projectName, &dbTheme, &dbLanguage)
		if err != nil && err != sql.ErrNoRows {
			slog.Warn("Error fetching user data", "error", err)
		}
	}

	// Use the per-user database value directly.  A shared cookie would leak
	// the previous user's preference to the next user on the same browser;
	// the DB row is already scoped to the authenticated session.
	//
	// Two answers, both known here, so the page is painted in the right theme
	// from the first byte and the client never has to correct it. Anything that
	// is not "light" is dark, which is the app's default everywhere else.

	tmpl, err := htmltemplate.ParseFS(s.assets, "index.html")
	if err != nil {
		slog.Error("Error loading template", "error", err)
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	// Known here, so the page arrives in the right language and the right
	// reading direction instead of starting English and left-to-right and
	// being corrected once the bundle has loaded.
	data := newIndexPageData(projectName, dbTheme, dbLanguage, false, cspNonce(r))

	if err := tmpl.Execute(w, data); err != nil {
		slog.Error("Error executing template", "error", err)
	}
}

// serveIndexDemo serves the dashboard in fully isolated demo mode.
// No authentication is required. All data is stored in the visitor's localStorage
// via demoService.ts — the production database is never touched.
func (s *Server) serveIndexDemo(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache, no-store, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	w.Header().Set("Expires", "0")

	tmpl, err := htmltemplate.ParseFS(s.assets, "index.html")
	if err != nil {
		slog.Error("Error loading demo template", "error", err)
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}

	data := newIndexPageData("Lastboard", "dark", "", true, cspNonce(r))

	if err := tmpl.Execute(w, data); err != nil {
		slog.Error("Error executing demo template", "error", err)
	}
}

// indexPageData is what index.html is rendered with. Both the dashboard and the
// demo build it through newIndexPageData rather than declaring a struct each:
// when the template grew `lang` and `dir` the demo handler kept its own literal
// without them, and every demo page died at line 2 — twenty-eight bytes and a
// blank screen — because a missing field is an execution error, not a blank.
type indexPageData struct {
	ProjectName string
	ThemeClass  string
	ThemeColor  string
	// FollowsSystem says the account asked to follow the device rather than to
	// be light or dark. The server cannot know which the device is — the client
	// hint that would say is Chromium-only — so the page carries a scrap of
	// script that settles it before the stylesheet is parsed, the same trick the
	// login and setup pages already use for their own theme.
	FollowsSystem bool
	Language      string
	Direction     string
	DemoMode      bool
	Nonce         string
}

// The colour the top bar paints, per theme — which is what the status bar of an
// installed app sits on top of, so it is what theme-color has to say. These are
// the --panel values of web/styles/theme.css, and a test holds them to it.
const (
	panelDark  = "#1a1a1a"
	panelLight = "#ffffff"
)

// themeColorOf maps a theme class to the colour the interface wears under it.
// Anything that is not the light theme is dark, which is how the app decides
// everywhere else.
func themeColorOf(themeClass string) string {
	if themeClass == "" {
		return panelLight
	}
	return panelDark
}

// themeClassOf maps a stored theme to the class the page is served with.
//
// "system" gets the dark class: it is the app's default everywhere, so the
// device that agrees needs no correcting at all, and the one that does not is
// corrected before the stylesheet is parsed rather than after it has painted.
func themeClassOf(theme string) string {
	if theme == "light" {
		return ""
	}
	return "dark-mode"
}

// themeColorFromRequest reads the theme out of the cookie ThemeService writes
// beside its localStorage copy.
//
// The login and setup pages are painted before anyone is logged in, so there is
// no account row to read a theme from — but the visitor's previous choice is
// already on the wire, and using it puts the right colour in the page from the
// first byte instead of leaving the status bar wrong until the bundle loads.
// No cookie means a first visit, which is dark like every other default here.
//
// The value is never interpolated: it only picks between two constants.
func themeColorFromRequest(r *http.Request) string {
	if cookie, err := r.Cookie("lastboard_theme"); err == nil && cookie.Value == "light" {
		return panelLight
	}
	return panelDark
}

// newIndexPageData fills in the pairs that have to agree — a language and the
// direction it reads in, a theme and the colour it wears — so no caller can set
// one and forget the other. An empty language means English, which is what the
// frontend falls back to.
func newIndexPageData(projectName, theme, language string, demo bool, nonce string) indexPageData {
	if language == "" {
		language = "en"
	}
	themeClass := themeClassOf(theme)
	return indexPageData{
		ProjectName:   projectName,
		ThemeClass:    themeClass,
		ThemeColor:    themeColorOf(themeClass),
		FollowsSystem: theme == "system",
		Language:      language,
		Direction:     directionOf(language),
		DemoMode:      demo,
		Nonce:         nonce,
	}
}

// shippedLocales lists the language codes that have a locale file, so nothing
// has to repeat the list of twenty by hand. An unreadable directory yields just
// English, which is the fallback everywhere else too.
func shippedLocales(assets fs.FS) []string {
	entries, err := fs.ReadDir(assets, "locales")
	if err != nil {
		slog.Warn("Could not read the locales directory", "error", err)
		return []string{"en"}
	}
	codes := make([]string, 0, len(entries))
	for _, entry := range entries {
		if name, ok := strings.CutSuffix(entry.Name(), ".json"); ok {
			codes = append(codes, name)
		}
	}
	if len(codes) == 0 {
		return []string{"en"}
	}
	return codes
}

// preferredLanguage picks a shipped language out of an Accept-Language header.
//
// The login and setup pages are painted before anyone is logged in, so there is
// no stored preference to read: the header is the only thing the server knows.
// It gets the first paint right for whoever has not overridden the language,
// and for whoever has, the frontend corrects it as it does today — which beats
// telling every visitor the page is in English.
//
// Quality values order the candidates; a tag with a region ("es-ES") matches on
// its base. Anything unparseable is skipped rather than failing the request.
func preferredLanguage(header string, available []string) string {
	if header == "" {
		return "en"
	}
	shipped := make(map[string]bool, len(available))
	for _, code := range available {
		shipped[code] = true
	}

	type candidate struct {
		code    string
		quality float64
		order   int
	}
	var candidates []candidate

	for index, part := range strings.Split(header, ",") {
		tag, params, _ := strings.Cut(strings.TrimSpace(part), ";")
		tag = strings.TrimSpace(tag)
		if tag == "" || tag == "*" {
			continue
		}
		quality := 1.0
		if value, ok := strings.CutPrefix(strings.TrimSpace(params), "q="); ok {
			parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if err != nil {
				continue
			}
			quality = parsed
		}
		if quality <= 0 {
			continue
		}
		base, _, _ := strings.Cut(tag, "-")
		candidates = append(candidates, candidate{strings.ToLower(base), quality, index})
	}

	// Stable by quality, then by the order they were written in.
	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].quality != candidates[j].quality {
			return candidates[i].quality > candidates[j].quality
		}
		return candidates[i].order < candidates[j].order
	})

	for _, c := range candidates {
		if shipped[c.code] {
			return c.code
		}
	}
	return "en"
}

// directionOf reports how a language reads, for the document's dir attribute.
// The list mirrors the one the frontend keeps in i18n.helpers.ts; both are
// asserted against the shipped locales by a test.
func directionOf(language string) string {
	base, _, _ := strings.Cut(language, "-")
	switch strings.ToLower(base) {
	case "ar", "fa", "ur", "he":
		return "rtl"
	}
	return "ltr"
}
