package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/config"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/oidc"
)

// oidcProviderKey is the row of system_settings holding the provider an
// administrator saved.
const oidcProviderKey = "oidc_provider"

// Where the provider in use was named.
const (
	providerNone     = "none"
	providerServer   = "server"
	providerSettings = "settings"
)

type savedProvider struct {
	Name         string `json:"name"`
	Issuer       string `json:"issuer"`
	ClientID     string `json:"client_id"`
	ClientSecret string `json:"client_secret"`
}

// usable holds what was saved to the same rules as the environment.
func (p savedProvider) usable() config.OIDC {
	values := map[string]string{
		"OIDC_NAME": p.Name, "OIDC_ISSUER": p.Issuer,
		"OIDC_CLIENT_ID": p.ClientID, "OIDC_CLIENT_SECRET": p.ClientSecret,
	}
	c, _ := config.ReadOIDC(func(k string) (string, bool) { v, ok := values[k]; return v, ok })
	return c
}

// saved reads the provider saved in the settings. No row is no provider.
func (h *OIDCHandler) saved(ctx context.Context) (savedProvider, error) {
	var (
		raw string
		p   savedProvider
	)
	err := h.DB.QueryRowContext(ctx, `SELECT value FROM system_settings WHERE key = ?`, oidcProviderKey).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return p, nil
	}
	if err != nil {
		return p, err
	}
	return p, json.Unmarshal([]byte(raw), &p)
}

// configured is the provider in use and where it was named.
func (h *OIDCHandler) configured(ctx context.Context) (config.OIDC, string, error) {
	if h.server.Enabled() {
		return h.server, providerServer, nil
	}
	p, err := h.saved(ctx)
	if err != nil {
		return config.OIDC{}, providerNone, err
	}
	if c := p.usable(); c.Enabled() {
		return c, providerSettings, nil
	}
	return config.OIDC{}, providerNone, nil
}

// current is the provider in use and the client that talks to it. The client is
// kept while the provider stays the same, with what it has read from it.
func (h *OIDCHandler) current(ctx context.Context) (config.OIDC, *oidc.Client, bool) {
	c, _, err := h.configured(ctx)
	if err != nil {
		slog.Error("OIDC: could not read the provider", "error", err)
	}
	if !c.Enabled() {
		return c, nil, false
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.client == nil || h.clientOf != c {
		h.client, h.clientOf = oidc.New(c.Issuer, c.ClientID, c.ClientSecret), c
	}
	return c, h.client, true
}

// Name is what the provider in use is called, or empty when there is none.
func (h *OIDCHandler) Name(ctx context.Context) string {
	c, _, _ := h.current(ctx)
	return c.Name
}

type providerAnswer struct {
	Source      string `json:"source"`
	Name        string `json:"name"`
	Issuer      string `json:"issuer"`
	ClientID    string `json:"client_id"`
	HasSecret   bool   `json:"has_secret"`
	RedirectURL string `json:"redirect_url"`
}

// Provider is the provider as an administrator sees it. The secret is never
// sent back.
func (h *OIDCHandler) Provider(w http.ResponseWriter, r *http.Request) {
	c, source, err := h.configured(r.Context())
	if err != nil {
		slog.Error("OIDC: could not read the provider", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, providerAnswer{
		Source: source, Name: c.Name, Issuer: c.Issuer, ClientID: c.ClientID,
		HasSecret: c.ClientSecret != "", RedirectURL: h.redirectURI(r),
	})
}

// SaveProvider stores a provider, once there is one at the address it names.
func (h *OIDCHandler) SaveProvider(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 16*1024)
	var input struct {
		savedProvider
		CurrentPassword string `json:"current_password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.CurrentPassword == "" {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if h.server.Enabled() {
		http.Error(w, "oidc.set_in_server", http.StatusConflict)
		return
	}
	if !confirmOwnPassword(w, r, h.DB, input.CurrentPassword, wrongCurrentPassword) {
		return
	}
	p := savedProvider{
		Name: strings.TrimSpace(input.Name), Issuer: strings.TrimSpace(input.Issuer),
		ClientID: strings.TrimSpace(input.ClientID), ClientSecret: strings.TrimSpace(input.ClientSecret),
	}
	if p.ClientSecret == "" {
		old, err := h.saved(r.Context())
		if err != nil {
			slog.Error("OIDC: could not read the provider", "error", err)
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		// The secret kept goes on to the same provider only: another address
		// must not be handed it.
		if old.Issuer == p.Issuer {
			p.ClientSecret = old.ClientSecret
		}
	}
	c := p.usable()
	if !c.Enabled() {
		http.Error(w, "oidc.incomplete", http.StatusBadRequest)
		return
	}
	if err := oidc.New(c.Issuer, c.ClientID, c.ClientSecret).Check(r.Context()); err != nil {
		slog.Warn("OIDC: no provider at the address given", "error", err)
		answer := map[string]any{"error": "oidc.no_provider"}
		var refused *oidc.StatusError
		if errors.As(err, &refused) {
			answer["status"] = refused.Code
		}
		writeJSONStatus(w, http.StatusUnprocessableEntity, answer)
		return
	}
	raw, err := json.Marshal(p)
	if err == nil {
		err = h.store(r.Context(), string(raw))
	}
	if err != nil {
		slog.Error("OIDC: could not save the provider", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// RemoveProvider forgets the saved provider. The links of the accounts stay, and
// count again if the same one comes back.
func (h *OIDCHandler) RemoveProvider(w http.ResponseWriter, r *http.Request) {
	if h.server.Enabled() {
		http.Error(w, "oidc.set_in_server", http.StatusConflict)
		return
	}
	if !h.ownPassword(w, r) {
		return
	}
	if err := h.store(r.Context(), ""); err != nil {
		slog.Error("OIDC: could not remove the provider", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// store writes the provider, or removes it when value is empty. Sign-ins on
// their way to the one before are dropped with it.
func (h *OIDCHandler) store(ctx context.Context, value string) error {
	tx, err := h.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if value == "" {
		_, err = tx.ExecContext(ctx, `DELETE FROM system_settings WHERE key = ?`, oidcProviderKey)
	} else {
		_, err = tx.ExecContext(ctx, `INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)`, oidcProviderKey, value)
	}
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM oidc_flows`); err != nil {
		return err
	}
	return tx.Commit()
}
