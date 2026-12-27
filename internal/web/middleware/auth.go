package middleware

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

type contextKey string

const (
	userContextKey   contextKey = "user"
	userIDContextKey contextKey = "user_id"
	// sessionIDContextKey holds the stored session the request came in on.
	sessionIDContextKey contextKey = "session_id"
)

// accountHeader is the account the page that asks was drawn for, in its id. The
// page's own requests carry it; without it nothing is compared.
const accountHeader = "X-Lastboard-Account"

// Why a cookie did not become an account.
var (
	// ErrNoSession: there is no session cookie at all.
	ErrNoSession = errors.New("no session")
	// ErrInvalidSession: the cookie is not ours, has run out, or names an
	// account that no longer exists.
	ErrInvalidSession = errors.New("invalid session")
	// ErrSessionExpired: the account exists but its password has changed since
	// this session was minted, which ends it.
	ErrSessionExpired = errors.New("session expired")
)

// Session is the account a valid cookie belongs to.
type Session struct {
	ID       int
	Username string
	Role     string
	// SessionID is the stored session the cookie names. It is zero only for a
	// cookie from before sessions were stored, until it has been converted.
	SessionID int64

	lastSeen time.Time
	// proxyName is who the sign-in proxy said was there when the session began.
	proxyName string
	// legacy marks a cookie from before sessions were stored, and generation
	// is the password generation it was minted under.
	legacy     bool
	generation int
}

// lookupSession turns a verified token payload into the account it belongs to,
// and refuses it if the session was closed, or the password has changed since
// it began.
//
// A payload that names a stored session is read from the table. The two older
// forms — an account id, or before that a name — are read as they always were,
// unless the session they were converted into has been closed.
func lookupSession(db *sql.DB, secret []byte, cookie, payload string, expiry time.Time) (Session, error) {
	if sid, ok := parseSessionPayload(payload); ok {
		return storedSession(db, sid)
	}
	if !legacyMayStillBeGenuine(db, expiry) || legacyClosed(db, secret, cookie) {
		return Session{}, ErrInvalidSession
	}
	id, name, tokenVersion := util.ParseSession(payload)

	var (
		s       Session
		version int
		err     error
	)
	if id > 0 {
		err = db.QueryRow("SELECT id, username, role, password_version FROM users WHERE id = ?", id).
			Scan(&s.ID, &s.Username, &s.Role, &version)
	} else {
		err = db.QueryRow("SELECT id, username, role, password_version FROM users WHERE username = ?", name).
			Scan(&s.ID, &s.Username, &s.Role, &version)
	}
	if err != nil {
		return Session{}, ErrInvalidSession
	}
	// The generation the token was minted under has to still be current. This
	// is what makes changing a password end the sessions that were open under
	// the old one.
	if tokenVersion != version {
		return Session{}, ErrSessionExpired
	}
	s.legacy, s.generation = true, version
	return s, nil
}

// ResolveSession is the one place a request's cookie becomes an account. Every
// page that decides what to do with someone who "has a session" has to ask this
// and not the signature alone: a cookie can be perfectly signed and belong to a
// password that has since changed, and treating it as a login sends the person
// round a loop between the login page and the app.
func ResolveSession(db *sql.DB, secret []byte, r *http.Request) (Session, error) {
	cookie, err := r.Cookie("session_token")
	if err != nil || cookie.Value == "" {
		return Session{}, ErrNoSession
	}
	payload, expiry, err := util.VerifyTokenExpiry(cookie.Value, secret)
	if err != nil {
		return Session{}, ErrInvalidSession
	}
	return lookupSession(db, secret, cookie.Value, payload, expiry)
}

// AuthRequired checks for a valid session cookie.
// If valid, it allows the request.
// If invalid, it redirects to /login for page requests, or returns 401 for API requests.
//
// It has no list of public paths, and must not grow one. A route is public by
// being registered without this middleware, which is a decision visible where
// the route is declared. The list that used to live here also let anything
// under /dist/ or /styles/ through — including paths with no file behind them,
// which fall back to the application shell — so an unauthenticated caller got
// the page by asking for an asset that did not exist.
func AuthRequired(db *sql.DB, secret []byte) func(http.Handler) http.Handler {
	proxy := LoadAuthProxy()
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {

			// Signed in by the proxy in front: the session the browser carries
			// is used only if it is that person's. Otherwise — none yet, or
			// somebody else's from before the proxy changed who is signed in —
			// a page load opens one for the account the proxy names. A write
			// never does: its CSRF token belongs to the session it came with.
			//
			// A failure to read the accounts is not "no account": it stops the
			// request, since the session it would fall back to may be anybody's.
			account, generation, named, err := proxiedAccount(db, proxy, r)
			if err != nil {
				http.Error(w, "general.internal_error", http.StatusInternalServerError)
				return
			}
			if named {
				if current, err := ResolveSession(db, secret, r); err != nil || current.ID != account.ID {
					if r.Method != http.MethodGet && r.Method != http.MethodHead {
						if strings.HasPrefix(r.URL.Path, "/api/") {
							http.Error(w, "auth.unauthorized", http.StatusUnauthorized)
						} else {
							http.Redirect(w, r, "/", http.StatusSeeOther)
						}
						return
					}
					opened, err := startProxySession(w, r, db, secret, proxy, account, generation)
					if err != nil {
						http.Error(w, "general.internal_error", http.StatusInternalServerError)
						return
					}
					next.ServeHTTP(w, withSession(r, opened))
					return
				}
			}

			// Check for Session Cookie
			// What an unauthenticated request gets: the API says so, a page goes
			// to the login screen.
			deny := func(apiMessage string) {
				if strings.HasPrefix(r.URL.Path, "/api/") {
					http.Error(w, apiMessage, http.StatusUnauthorized)
					return
				}
				http.Redirect(w, r, "/login", http.StatusFound)
			}

			cookie, err := r.Cookie("session_token")
			if err != nil || cookie.Value == "" {
				deny("auth.unauthorized")
				return
			}
			payload, expiry, err := util.VerifyTokenExpiry(cookie.Value, secret)
			if err != nil {
				deny("auth.unauthorized")
				return
			}

			// CSRF check for state-changing methods
			if r.Method == http.MethodPost || r.Method == http.MethodPut ||
				r.Method == http.MethodPatch || r.Method == http.MethodDelete {

				// A write from another site is refused before the token is
				// even looked at — see IsCrossSiteWrite for why the browser is
				// the one party here that cannot be lied to.
				if IsCrossSiteWrite(r) {
					http.Error(w, "error.forbidden", http.StatusForbidden)
					return
				}

				csrfCookie, err := r.Cookie("csrf_token")
				csrfHeader := r.Header.Get("X-CSRF-Token")
				if err != nil || csrfCookie.Value == "" || csrfHeader == "" || subtle.ConstantTimeCompare([]byte(csrfCookie.Value), []byte(csrfHeader)) != 1 {
					http.Error(w, "error.forbidden", http.StatusForbidden)
					return
				}
			}

			// The account the session belongs to, so handlers can scope queries
			// without another round-trip. An account deleted while its session was
			// still live, or a password changed since, ends it here.
			session, err := lookupSession(db, secret, cookie.Value, payload, expiry)
			if err != nil {
				if errors.Is(err, ErrSessionExpired) {
					deny("auth.session_expired")
				} else {
					deny("auth.unauthorized")
				}
				return
			}
			// The proxy names somebody with no account here, and this session is
			// not one they signed in to: it is what the last person left behind.
			if !named && !followsProxy(proxy, r, session) {
				deny("auth.unauthorized")
				return
			}
			// A page drawn for another account: the tabs of a browser share one
			// session, and what is done in the old tab must not reach the new one's.
			if page := r.Header.Get(accountHeader); page != "" && page != strconv.Itoa(session.ID) {
				http.Error(w, "auth.account_changed", http.StatusConflict)
				return
			}
			if session.legacy {
				// A cookie from before sessions were stored becomes one now,
				// and the browser gets a cookie of the new kind. If the row
				// cannot be written the request still goes ahead on the old
				// cookie; the next one tries again.
				if fresh, err := convertLegacy(r.Context(), db, secret, r, cookie.Value, &session, session.generation, expiry); err == nil {
					SetSessionCookie(w, r, fresh, expiry)
				}
			} else {
				touchSession(r.Context(), db, r, session)
			}
			username, userID := session.Username, session.ID

			ctx := context.WithValue(r.Context(), userContextKey, username)
			ctx = context.WithValue(ctx, userIDContextKey, userID)
			ctx = context.WithValue(ctx, sessionIDContextKey, session.SessionID)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func GetUserFromContext(r *http.Request) string {
	if u, ok := r.Context().Value(userContextKey).(string); ok {
		return u
	}
	return ""
}

// GetSessionIDFromContext is the stored session the request came in on, or zero.
func GetSessionIDFromContext(r *http.Request) int64 {
	if id, ok := r.Context().Value(sessionIDContextKey).(int64); ok {
		return id
	}
	return 0
}

// ActAs is the request as another account would make it, for what that account
// shared: the caller has checked that it did, and what it is answered is limited
// to that. The name and the session stay those of who is asking.
func ActAs(r *http.Request, userID int) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), userIDContextKey, userID))
}

func GetUserIDFromContext(r *http.Request) int {
	if id, ok := r.Context().Value(userIDContextKey).(int); ok {
		return id
	}
	return 0
}
