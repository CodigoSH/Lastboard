package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"sync"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// ServiceWidgetHandler serves the service widget: reading a service, trying a
// configuration before it is saved, and pressing one of its buttons. The page
// only names the widget; the address, the configuration and the credential are
// read here, so the credential never travels to the page.
type ServiceWidgetHandler struct {
	DB      *sql.DB
	secrets *WidgetSecrets
	acting  actionGate
}

func NewServiceWidgetHandler(db *sql.DB) *ServiceWidgetHandler {
	return &ServiceWidgetHandler{DB: db, secrets: NewWidgetSecrets(db), acting: actionGate{running: map[int]bool{}}}
}

// actionGate lets one action at a time run for a widget: a speed test lasts up
// to a minute and a half, and a script holding the session asking for it many times
// a second would otherwise pin a connection and a goroutine for each.
type actionGate struct {
	mu      sync.Mutex
	running map[int]bool
}

// start says whether the widget's action may begin now, and notes that it did.
func (g *actionGate) start(id int) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.running[id] {
		return false
	}
	g.running[id] = true
	return true
}

func (g *actionGate) finish(id int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	delete(g.running, id)
}

// serviceContent is the part of a service widget's content the server reads.
type serviceContent struct {
	WidgetID string            `json:"widgetId"`
	Service  string            `json:"service"`
	URL      string            `json:"url"`
	Values   map[string]string `json:"values"`
	Show     map[string]bool   `json:"show"`
}

func (c serviceContent) config() services.Config {
	return services.Config{URL: c.URL, Values: c.Values, Show: c.Show}
}

type serviceReply struct {
	OK    bool           `json:"ok"`
	Error string         `json:"error,omitempty"`
	View  *services.View `json:"view,omitempty"`
	// Choices: by field key, for the settings.
	Choices map[string][]services.Choice `json:"choices,omitempty"`
}

func writeServiceReply(w http.ResponseWriter, out serviceReply) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(out)
}

// failure is the reason the widget gives. Anything that is not one of the
// services' own reasons is a service that cannot be read.
func failure(err error) string {
	for _, known := range []error{
		services.ErrUnreachable, services.ErrStarting, services.ErrAuthRequired, services.ErrAuthRejected,
		services.ErrUnsupported, services.ErrBadURL, services.ErrRefused, services.ErrReadOnly, services.ErrNoChange,
		services.ErrNothing,
		services.ErrLocalNetwork,
	} {
		if errors.Is(err, known) {
			return known.Error()
		}
	}
	return services.ErrUnsupported.Error()
}

// owned loads a service widget the caller owns. Anything else — another
// person's widget, another kind of widget — is not found; a database that cannot
// answer is an error, not a widget that is not there.
func (h *ServiceWidgetHandler) owned(r *http.Request, id int) (c serviceContent, found bool, err error) {
	var content sql.NullString
	switch err := h.DB.QueryRowContext(r.Context(),
		`SELECT content FROM items WHERE id = ? AND user_id = ? AND type = 'widget'`,
		id, middleware.GetUserIDFromContext(r)).Scan(&content); {
	case errors.Is(err, sql.ErrNoRows):
		return serviceContent{}, false, nil
	case err != nil:
		return serviceContent{}, false, err
	}
	if json.Unmarshal([]byte(content.String), &c) != nil || c.WidgetID != "service" || c.Service == "" {
		return serviceContent{}, false, nil
	}
	return c, true, nil
}

// stored is the widget's saved secrets the service uses, each only if it was
// typed for the address it would now be sent to; ok is false when one was not.
// The ones in typed are not looked at: a secret just typed replaces them.
func (h *ServiceWidgetHandler) stored(id int, s services.Schema, address string, typed map[string]string) (map[string]string, bool, error) {
	saved, err := h.secrets.All(id)
	if err != nil {
		return nil, false, err
	}
	out := map[string]string{}
	for _, key := range s.SecretKeys() {
		sec, has := saved[key]
		if !has || typed[key] != "" {
			continue
		}
		if !sec.mayGoTo(address) {
			return nil, false, nil
		}
		out[key] = sec.value
	}
	return out, true, nil
}

func widgetID(r *http.Request) (int, bool) {
	id, err := strconv.Atoi(r.PathValue("id"))
	return id, err == nil && id > 0
}

// GET /api/services — what each service asks for, shows and does, for the
// configuration form.
func (h *ServiceWidgetHandler) Schemas(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(services.Schemas())
}

// GET /api/widget/{id}/service
func (h *ServiceWidgetHandler) Get(w http.ResponseWriter, r *http.Request) {
	id, ok := widgetID(r)
	if !ok {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	c, found, err := h.owned(r, id)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if !found {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	a, ok := services.Get(c.Service)
	if !ok {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	reply, err := h.read(r.Context(), id, c, a, false)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	writeServiceReply(w, reply)
}

// read asks the widget's service with what is saved of it, for its owner or for a
// guest of its dashboard; an error is the database's.
func (h *ServiceWidgetHandler) read(ctx context.Context, id int, c serviceContent, a services.Adapter, guest bool) (serviceReply, error) {
	secrets, ok, err := h.stored(id, a.Schema(), c.URL, nil)
	if err != nil {
		return serviceReply{}, err
	}
	if !ok {
		return serviceReply{Error: remoteSecretAgain}, nil
	}
	cfg := c.config()
	cfg.Secrets, cfg.Guest = secrets, guest
	view, err := services.Read(ctx, a, cfg)
	if err != nil {
		return serviceReply{Error: failure(err)}, nil
	}
	return serviceReply{OK: true, View: &view}, nil
}

// GET /api/service/picture/{code} — a picture a reading named (see services.Picture).
func (h *ServiceWidgetHandler) Picture(w http.ResponseWriter, r *http.Request) {
	data, mime, ok := services.FetchPicture(r.Context(), r.PathValue("code"))
	if !ok {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// The code changes with the picture, and it is only for who was given it.
	w.Header().Set("Cache-Control", "private, max-age=86400")
	_, _ = w.Write(data)
}

// tried reads what is in the settings, which may not be saved yet, and answers
// for itself when it cannot. A secret typed in the form wins; otherwise the
// stored one of a widget the caller owns is used, if it was typed for this
// address, so changing another field does not mean typing it again.
func (h *ServiceWidgetHandler) tried(w http.ResponseWriter, r *http.Request) (a services.Adapter, cfg services.Config, ok bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	var in struct {
		ID      int               `json:"id"`
		Config  serviceContent    `json:"config"`
		Secrets map[string]string `json:"secrets"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return nil, cfg, false
	}
	a, known := services.Get(in.Config.Service)
	if !known {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return nil, cfg, false
	}
	secrets := map[string]string{}
	if in.ID > 0 {
		_, owned, err := h.owned(r, in.ID)
		if err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return nil, cfg, false
		}
		if owned {
			stored, mayGo, err := h.stored(in.ID, a.Schema(), in.Config.URL, in.Secrets)
			if err != nil {
				http.Error(w, "general.db_error", http.StatusInternalServerError)
				return nil, cfg, false
			}
			if !mayGo {
				writeServiceReply(w, serviceReply{Error: remoteSecretAgain})
				return nil, cfg, false
			}
			secrets = stored
		}
	}
	for _, key := range a.Schema().SecretKeys() {
		if v := in.Secrets[key]; v != "" {
			secrets[key] = v
		}
	}
	cfg = in.Config.config()
	cfg.Secrets = secrets
	return a, cfg, true
}

// POST /api/widget/service/test — try what is in the settings.
func (h *ServiceWidgetHandler) Test(w http.ResponseWriter, r *http.Request) {
	a, cfg, ok := h.tried(w, r)
	if !ok {
		return
	}
	view, err := services.Try(r.Context(), a, cfg)
	if err != nil {
		writeServiceReply(w, serviceReply{Error: failure(err)})
		return
	}
	writeServiceReply(w, serviceReply{OK: true, View: &view})
}

// POST /api/widget/service/choices — what the service has to choose from, for
// the fields of the settings that only it can fill.
func (h *ServiceWidgetHandler) Choices(w http.ResponseWriter, r *http.Request) {
	a, cfg, ok := h.tried(w, r)
	if !ok {
		return
	}
	choices, err := services.Choices(r.Context(), a, cfg)
	if err != nil {
		writeServiceReply(w, serviceReply{Error: failure(err)})
		return
	}
	writeServiceReply(w, serviceReply{OK: true, Choices: choices})
}

// POST /api/widget/{id}/service/action — {"action": "pause", "value": "3600000"}.
// One done to the thing of a row says which in "on". Only an action the service
// declares, with one of its choices, is done; the
// route itself needs the account's permission to control services.
func (h *ServiceWidgetHandler) Action(w http.ResponseWriter, r *http.Request) {
	id, ok := widgetID(r)
	if !ok {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var in struct {
		Action string `json:"action"`
		On     string `json:"on"`
		Value  string `json:"value"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	c, found, err := h.owned(r, id)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if !found {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	a, ok := services.Get(c.Service)
	if !ok {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	action, declared := a.Schema().FindAction(in.Action)
	if !declared || !action.Accepts(in.Value) || action.Row != (in.On != "") {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	secrets, ok, err := h.stored(id, a.Schema(), c.URL, nil)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if !ok {
		writeServiceReply(w, serviceReply{Error: remoteSecretAgain})
		return
	}
	cfg := c.config()
	cfg.Secrets = secrets
	// A button its owner chose not to show is not one to press, by hand or script.
	if action.Option != "" && !cfg.Shows(a.Schema(), action.Option) {
		writeServiceReply(w, serviceReply{Error: services.ErrRefused.Error()})
		return
	}
	if !h.acting.start(id) {
		writeServiceReply(w, serviceReply{Error: services.ErrRefused.Error()})
		return
	}
	defer h.acting.finish(id)
	if action.Row {
		err = services.ActOn(r.Context(), a, cfg, action.ID, in.On, in.Value)
	} else {
		err = services.Act(r.Context(), a, cfg, action.ID, in.Value)
	}
	if err != nil {
		writeServiceReply(w, serviceReply{Error: failure(err)})
		return
	}
	writeServiceReply(w, serviceReply{OK: true})
}
