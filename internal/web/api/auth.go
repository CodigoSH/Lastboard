package api

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/config"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/password"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

const (
	maxLoginAttempts = 5
	lockoutDuration  = 5 * time.Minute
	attemptWindow    = 1 * time.Minute
	defaultSession   = 24 * time.Hour
	extendedSession  = 30 * 24 * time.Hour
)

type AuthHandler struct {
	DB     *sql.DB
	Secret []byte
	// AuthProxy is signing in through a proxy in front, when the operator
	// turned it on: signing out then also sends the person to its sign-out.
	AuthProxy config.AuthProxy
}

func NewAuthHandler(db *sql.DB, secret []byte) *AuthHandler {
	return &AuthHandler{DB: db, Secret: secret}
}

func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	from := util.ClientKey(r)

	// Keeps the table lean: what has run out goes (see pruneAttempts).
	pruneNowAndThen(h.DB, time.Now())

	locked, err := attemptsLockedOut(r.Context(), h.DB, from)
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	if locked {
		http.Error(w, "auth.too_many_attempts", http.StatusTooManyRequests)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var input struct {
		Username   string `json:"username"`
		Password   string `json:"password"`
		RememberMe bool   `json:"remember_me"`
	}

	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	// The try is reserved before anything is verified (see countAttempt): every
	// failure below is then already counted, and a success gives it back.
	tries, err := countAttempt(h.DB, from)
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	if tries > maxLoginAttempts {
		http.Error(w, "auth.too_many_attempts", http.StatusTooManyRequests)
		return
	}

	if password.TooLong(input.Password) {
		// Spend what a verification spends, so the reason for failing does not
		// show in how long it took.
		password.Waste(input.Password)
		http.Error(w, "auth.invalid_credentials", http.StatusUnauthorized)
		return
	}

	// Fetch user
	var userID, passwordVersion int
	var storedHash string
	err = h.DB.QueryRowContext(r.Context(), "SELECT id, password, password_version FROM users WHERE username = ?", input.Username).
		Scan(&userID, &storedHash, &passwordVersion)
	if err != nil {
		password.Waste(input.Password)
		http.Error(w, "auth.invalid_credentials", http.StatusUnauthorized)
		return
	}

	if err := password.Verify(input.Password, storedHash); err != nil {
		http.Error(w, "auth.invalid_credentials", http.StatusUnauthorized)
		return
	}

	// The password was right, so its try was no failure, whatever happens next.
	// Given back here, where no later error can leave it counted.
	releaseAttempt(h.DB, from)

	h.upgradeHash(r, input.Username, input.Password, storedHash)

	// An account with a second step does not get a session for the password
	// alone. It gets a challenge that the code completes; the failed attempts
	// of this address are cleared only when it does.
	enabled, err := twoFactorEnabled(r.Context(), h.DB, userID)
	if err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	if enabled {
		challenge, err := newLoginChallenge(r.Context(), h.DB, userID, passwordVersion, input.RememberMe)
		if err != nil {
			http.Error(w, "general.internal_error", http.StatusInternalServerError)
			return
		}
		writeJSON(w, map[string]any{"two_factor": true, "challenge": challenge})
		return
	}

	// Success. The address keeps its count of failures: they were made against
	// other accounts too, and wiping them would let anyone with an account guess
	// another's password four at a time, for ever. This try was given back above.
	h.startSession(w, r, userID, passwordVersion, input.RememberMe)
}

// startSession is the end of every sign-in the page makes, with or without a
// second step: the session, and the welcome.
func (h *AuthHandler) startSession(w http.ResponseWriter, r *http.Request, userID, passwordVersion int, remember bool) {
	if err := h.openSession(w, r, userID, passwordVersion, remember); err != nil {
		http.Error(w, "general.internal_error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"message": "auth.welcome"})
}

// openSession gives this browser a session: stored, its cookie and the CSRF
// cookie.
func (h *AuthHandler) openSession(w http.ResponseWriter, r *http.Request, userID, passwordVersion int, remember bool) error {
	duration := defaultSession
	if remember {
		duration = extendedSession
	}
	expiry := time.Now().Add(duration)
	// The session is stored, so signing out — here or from another device —
	// ends it. The password generation goes with it, so changing the password
	// ends every session that was open under the old one.
	if err := middleware.PruneSessions(r.Context(), h.DB); err != nil {
		log.Printf("login: could not forget expired sessions: %v", err)
	}
	token, _, err := middleware.CreateSession(r.Context(), h.DB, h.Secret, r, middleware.NewSession{
		UserID: userID, Generation: passwordVersion, Expiry: expiry, Remember: remember,
		ProxyName: middleware.ProxiedName(h.AuthProxy, r),
	})
	if err != nil {
		return err
	}
	secure := util.IsSecureRequest(r)
	middleware.SetSessionCookie(w, r, token, expiry)

	// CSRF double-submit cookie (non-HttpOnly so JS can read it)
	csrfToken, err := generateCSRFToken()
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "csrf_token",
		Value:    csrfToken,
		Path:     "/",
		Expires:  expiry,
		HttpOnly: false,
		Secure:   secure,
		SameSite: http.SameSiteLaxMode,
	})
	return nil
}

// Logout ends the session on the server, not only in this browser: a copy of
// the cookie taken elsewhere stops working too.
func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if id := middleware.GetSessionIDFromContext(r); id > 0 {
		err := middleware.RevokeSession(r.Context(), h.DB, middleware.GetUserIDFromContext(r), id)
		if err != nil && !errors.Is(err, middleware.ErrSessionNotFound) {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
	}
	invalidateSession(w, r)
	// Behind a proxy that signs people in, signing out here alone would be
	// undone by the next request; the page goes on to the proxy's sign-out.
	if h.AuthProxy.LogoutURL != "" && middleware.FromAuthProxy(h.AuthProxy, r) {
		writeJSON(w, map[string]string{"logout_url": h.AuthProxy.LogoutURL})
		return
	}
	w.WriteHeader(http.StatusOK)
}

func generateCSRFToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// upgradeHash replaces a hash from an earlier version — bcrypt, or Argon2id with
// other parameters — now that the password is known to be right. Nobody has to
// reset anything: the move happens at each account's next sign-in.
//
// password_version is left alone on purpose. It is the generation that ends
// sessions when a password changes, and the password has not changed.
// The UPDATE matches the old hash so a password changed in the meantime is not
// overwritten. A failure is logged and the sign-in goes on: the old hash still
// works, and the next sign-in tries again.
func (h *AuthHandler) upgradeHash(r *http.Request, username, plain, stored string) {
	if !password.NeedsRehash(stored) {
		return
	}
	fresh, err := password.Hash(plain)
	if err != nil {
		log.Printf("login: could not rehash password for %s: %v", username, err)
		return
	}
	if _, err := h.DB.ExecContext(r.Context(),
		"UPDATE users SET password = ? WHERE username = ? AND password = ?", fresh, username, stored); err != nil {
		log.Printf("login: could not store rehashed password for %s: %v", username, err)
	}
}
