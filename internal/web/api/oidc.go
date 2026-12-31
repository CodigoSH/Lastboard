package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/config"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/oidc"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

/* ---------------------------------------------------------------------------
 * Signing in with an OpenID Connect provider
 *
 * An account joins itself to the provider from My Profile, with its password,
 * and from then on the sign-in page can send the person there instead of asking
 * for a password. The provider creates no accounts: somebody it knows and this
 * panel does not is turned away. The second step is the provider's to ask.
 *
 * Both journeys end at the same address. Which one it was, and for whom, is
 * what was stored under the state when it began; a cookie ties that state to
 * the browser that began it, so nobody can finish it in somebody else's.
 * ------------------------------------------------------------------------ */

const (
	oidcStateCookie = "oidc_state"
	oidcFlowTTL     = 10 * time.Minute
	// maxOIDCFlows bounds what strangers can pile up by starting sign-ins.
	maxOIDCFlows = 500
)

// OIDCHandler is signing in with a provider, and an account's link to it.
type OIDCHandler struct {
	DB   *sql.DB
	Auth *AuthHandler
	// server is the provider named in the server's environment. It comes before
	// the one an administrator saves in the settings.
	server config.OIDC
	// redirect is OIDC_REDIRECT_URL, which holds for either of the two.
	redirect string

	mu       sync.Mutex
	client   *oidc.Client
	clientOf config.OIDC
}

// NewOIDCHandler returns the handler. server is what the environment names, if
// anything, and redirect where it says the provider is to send browsers back.
func NewOIDCHandler(db *sql.DB, server config.OIDC, redirect string, auth *AuthHandler) *OIDCHandler {
	return &OIDCHandler{DB: db, Auth: auth, server: server, redirect: redirect}
}

// redirectURI is where the provider is to send this browser back. Making the
// host up gains nothing: the provider only returns to the addresses it was
// given.
func (h *OIDCHandler) redirectURI(r *http.Request) string {
	if h.redirect != "" {
		return h.redirect
	}
	host := strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Host"), ",")[0])
	if host == "" {
		host = r.Host
	}
	scheme := "http"
	if util.IsSecureRequest(r) {
		scheme = "https"
	}
	return scheme + "://" + host + config.OIDCCallbackPath
}

func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func stateHash(state string) string {
	sum := sha256.Sum256([]byte(state))
	return hex.EncodeToString(sum[:])
}

// begin stores a new journey and answers with the address to go to. userID is
// the account being joined, or 0 for a sign-in.
func (h *OIDCHandler) begin(w http.ResponseWriter, r *http.Request, userID int, remember bool) {
	var state, nonce, verifier string
	for _, into := range []*string{&state, &nonce, &verifier} {
		v, err := randomToken()
		if err != nil {
			http.Error(w, "general.internal_error", http.StatusInternalServerError)
			return
		}
		*into = v
	}
	_, client, ok := h.current(r.Context())
	if !ok {
		http.NotFound(w, r)
		return
	}
	redirect := h.redirectURI(r)
	address, err := client.AuthorizationURL(r.Context(), redirect, state, nonce, verifier)
	if err != nil {
		slog.Error("OIDC: the provider cannot be reached", "error", err)
		http.Error(w, "oidc.unreachable", http.StatusBadGateway)
		return
	}
	if err := h.storeFlow(r.Context(), stateHash(state), userID, nonce, verifier, redirect, remember); err != nil {
		slog.Error("OIDC: could not start a sign-in", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: oidcStateCookie, Value: state, Path: config.OIDCCallbackPath,
		MaxAge: int(oidcFlowTTL.Seconds()), HttpOnly: true,
		// Lax, not Strict: it has to come back with the provider's redirect.
		Secure: util.IsSecureRequest(r), SameSite: http.SameSiteLaxMode,
	})
	writeJSON(w, map[string]string{"url": address})
}

func (h *OIDCHandler) storeFlow(ctx context.Context, hash string, userID int, nonce, verifier, redirect string, remember bool) error {
	now := time.Now()
	if _, err := h.DB.ExecContext(ctx, `DELETE FROM oidc_flows WHERE expires_at < ?`, now.Unix()); err != nil {
		return err
	}
	// The newest are kept, so a flood cannot stop the person signing in now.
	if _, err := h.DB.ExecContext(ctx, `DELETE FROM oidc_flows WHERE state_hash IN
		(SELECT state_hash FROM oidc_flows ORDER BY expires_at DESC LIMIT -1 OFFSET ?)`, maxOIDCFlows-1); err != nil {
		return err
	}
	var owner any
	if userID > 0 {
		owner = userID
	}
	_, err := h.DB.ExecContext(ctx, `INSERT INTO oidc_flows (state_hash, user_id, nonce, verifier, redirect_uri, remember, expires_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)`, hash, owner, nonce, verifier, redirect, remember, now.Add(oidcFlowTTL).Unix())
	return err
}

// LoginBegin starts a sign-in from the sign-in page.
func (h *OIDCHandler) LoginBegin(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1024)
	var input struct {
		RememberMe bool `json:"remember_me"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	h.begin(w, r, 0, input.RememberMe)
}

// LinkBegin starts joining the signed-in account. The password first: an open
// session alone must not be able to add another way in.
func (h *OIDCHandler) LinkBegin(w http.ResponseWriter, r *http.Request) {
	if !h.ownPassword(w, r) {
		return
	}
	h.begin(w, r, middleware.GetUserIDFromContext(r), false)
}

func (h *OIDCHandler) ownPassword(w http.ResponseWriter, r *http.Request) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var input struct {
		CurrentPassword string `json:"current_password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.CurrentPassword == "" {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return false
	}
	return confirmOwnPassword(w, r, h.DB, input.CurrentPassword, wrongCurrentPassword)
}

// Unlink forgets the account's link to the provider.
func (h *OIDCHandler) Unlink(w http.ResponseWriter, r *http.Request) {
	if !h.ownPassword(w, r) {
		return
	}
	if _, err := h.DB.ExecContext(r.Context(), `DELETE FROM user_identities WHERE user_id = ?`,
		middleware.GetUserIDFromContext(r)); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type oidcStatus struct {
	Name       string     `json:"name"`
	Linked     bool       `json:"linked"`
	Email      string     `json:"email,omitempty"`
	LinkedAt   *time.Time `json:"linked_at,omitempty"`
	LastUsedAt *time.Time `json:"last_used_at,omitempty"`
}

// Status is the account's link to the provider.
func (h *OIDCHandler) Status(w http.ResponseWriter, r *http.Request) {
	provider, _, ok := h.current(r.Context())
	if !ok {
		http.NotFound(w, r)
		return
	}
	s := oidcStatus{Name: provider.Name}
	var (
		email  string
		linked int64
		used   sql.NullInt64
	)
	// A link made with another provider, since replaced, is no link.
	err := h.DB.QueryRowContext(r.Context(), `SELECT email, linked_at, last_used_at FROM user_identities
		WHERE user_id = ? AND rtrim(issuer, '/') = rtrim(?, '/')`, middleware.GetUserIDFromContext(r), provider.Issuer).
		Scan(&email, &linked, &used)
	switch {
	case err == nil:
		at := time.Unix(linked, 0)
		s.Linked, s.Email, s.LinkedAt = true, email, &at
		if used.Valid {
			last := time.Unix(used.Int64, 0)
			s.LastUsedAt = &last
		}
	case !errors.Is(err, sql.ErrNoRows):
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	writeJSON(w, s)
}

// Where the browser is sent when a journey ends. The pages say what the word
// means; anything they do not know they ignore.
const (
	oidcToLogin   = "/login?oidc="
	oidcToProfile = "/?view=settings&tab=account&sel=oidc&oidc="
)

// Callback is where the provider sends the browser back, from either journey.
func (h *OIDCHandler) Callback(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := h.current(r.Context()); !ok {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	state := q.Get("state")
	cookie, err := r.Cookie(oidcStateCookie)
	http.SetCookie(w, &http.Cookie{Name: oidcStateCookie, Path: config.OIDCCallbackPath, MaxAge: -1,
		HttpOnly: true, Secure: util.IsSecureRequest(r), SameSite: http.SameSiteLaxMode})
	if err != nil || state == "" || subtle.ConstantTimeCompare([]byte(cookie.Value), []byte(state)) != 1 {
		http.Redirect(w, r, oidcToLogin+"expired", http.StatusSeeOther)
		return
	}

	var (
		owner                     sql.NullInt64
		nonce, verifier, redirect string
		remember                  bool
	)
	// One statement, so the same answer sent twice is accepted once.
	err = h.DB.QueryRowContext(r.Context(), `DELETE FROM oidc_flows WHERE state_hash = ? AND expires_at >= ?
		RETURNING user_id, nonce, verifier, redirect_uri, remember`, stateHash(state), time.Now().Unix()).
		Scan(&owner, &nonce, &verifier, &redirect, &remember)
	if err != nil {
		if !errors.Is(err, sql.ErrNoRows) {
			slog.Error("OIDC: could not read a sign-in", "error", err)
		}
		http.Redirect(w, r, oidcToLogin+"expired", http.StatusSeeOther)
		return
	}
	back := oidcToLogin
	if owner.Valid {
		back = oidcToProfile
		// Joining is for the account that asked, still signed in here.
		session, err := middleware.ResolveSessionBehind(h.DB, h.Auth.Secret, h.Auth.AuthProxy, r)
		if err != nil || int64(session.ID) != owner.Int64 {
			http.Redirect(w, r, oidcToLogin+"expired", http.StatusSeeOther)
			return
		}
	}

	code := q.Get("code")
	if code == "" {
		slog.Warn("OIDC: the provider did not sign the person in", "error", q.Get("error"))
		http.Redirect(w, r, back+"refused", http.StatusSeeOther)
		return
	}
	_, client, ok := h.current(r.Context())
	if !ok {
		http.Redirect(w, r, back+"failed", http.StatusSeeOther)
		return
	}
	who, err := client.Exchange(r.Context(), code, redirect, verifier, nonce)
	if err != nil {
		slog.Error("OIDC: the provider's answer was not accepted", "error", err)
		http.Redirect(w, r, back+"failed", http.StatusSeeOther)
		return
	}
	if owner.Valid {
		h.finishLink(w, r, int(owner.Int64), who)
		return
	}
	h.finishLogin(w, r, who, remember)
}

func (h *OIDCHandler) finishLink(w http.ResponseWriter, r *http.Request, userID int, who oidc.Identity) {
	// Whose this account at the provider already is, if anybody's.
	var holder int
	err := h.DB.QueryRowContext(r.Context(), `SELECT user_id FROM user_identities WHERE issuer = ? AND subject = ?`,
		who.Issuer, who.Subject).Scan(&holder)
	switch {
	case err == nil && holder != userID:
		http.Redirect(w, r, oidcToProfile+"taken", http.StatusSeeOther)
		return
	case err != nil && !errors.Is(err, sql.ErrNoRows):
		slog.Error("OIDC: could not look for a link", "error", err)
		http.Redirect(w, r, oidcToProfile+"failed", http.StatusSeeOther)
		return
	}
	if _, err := h.DB.ExecContext(r.Context(), `INSERT INTO user_identities (user_id, issuer, subject, email, linked_at)
		VALUES (?, ?, ?, ?, ?)
		ON CONFLICT (user_id) DO UPDATE SET issuer = excluded.issuer, subject = excluded.subject,
			email = excluded.email, linked_at = excluded.linked_at, last_used_at = NULL`,
		userID, who.Issuer, who.Subject, who.Email, time.Now().Unix()); err != nil {
		slog.Error("OIDC: could not store a link", "error", err)
		http.Redirect(w, r, oidcToProfile+"failed", http.StatusSeeOther)
		return
	}
	http.Redirect(w, r, oidcToProfile+"linked", http.StatusSeeOther)
}

func (h *OIDCHandler) finishLogin(w http.ResponseWriter, r *http.Request, who oidc.Identity, remember bool) {
	var userID, passwordVersion int
	err := h.DB.QueryRowContext(r.Context(), `SELECT u.id, u.password_version
		FROM user_identities i JOIN users u ON u.id = i.user_id
		WHERE i.issuer = ? AND i.subject = ?`, who.Issuer, who.Subject).Scan(&userID, &passwordVersion)
	if errors.Is(err, sql.ErrNoRows) {
		http.Redirect(w, r, oidcToLogin+"unknown", http.StatusSeeOther)
		return
	}
	if err == nil {
		err = h.Auth.openSession(w, r, userID, passwordVersion, remember)
	}
	if err != nil {
		slog.Error("OIDC: could not sign in", "error", err)
		http.Redirect(w, r, oidcToLogin+"failed", http.StatusSeeOther)
		return
	}
	if _, err := h.DB.ExecContext(r.Context(), `UPDATE user_identities SET last_used_at = ?, email = ? WHERE user_id = ?`,
		time.Now().Unix(), who.Email, userID); err != nil {
		slog.Warn("OIDC: could not note the sign-in", "error", err)
	}
	http.Redirect(w, r, "/", http.StatusSeeOther)
}
