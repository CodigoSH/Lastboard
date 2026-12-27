package middleware

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"sync/atomic"
	"time"
	"unicode"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/config"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

/* ---------------------------------------------------------------------------
 * Signing in through a proxy (forward-auth)
 *
 * A proxy in front of Lastboard that has already signed the person in says who
 * it is in a header; Lastboard believes it only from the proxy's own addresses,
 * and only for an account that already exists by that name. It never makes an
 * account and never changes what an account may do: the administrator decides
 * both, as always. The proxy is the sign-in, so nothing more is asked — not a
 * password, not a code.
 *
 * What it opens is an ordinary stored session, so the rest of the server needs
 * to know nothing about proxies: Active sessions lists it, and closing it ends it.
 * ------------------------------------------------------------------------ */

// proxySessionLife is how long a session opened by the proxy lasts. The proxy
// is asked again by every request anyway; this only bounds a cookie that
// outlives the proxy's own session.
const proxySessionLife = 24 * time.Hour

// maxProxyName bounds the header's value, in characters.
const maxProxyName = 128

// LoadAuthProxy reads signing in through a proxy from the environment. The
// server reads it once, at start; config.CheckEnvironment reports what was set
// and cannot be used.
func LoadAuthProxy() config.AuthProxy {
	p, _ := config.ReadAuthProxy(os.LookupEnv)
	return p
}

// FromAuthProxy says whether the request came from the trusted proxy — judged
// by the address that opened the connection, never by a header.
func FromAuthProxy(p config.AuthProxy, r *http.Request) bool {
	if !p.Enabled() {
		return false
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	addr, err := netip.ParseAddr(host)
	return err == nil && p.Trusts(addr)
}

// ProxiedName is the user name the proxy says is signed in, or "".
//
// A header that arrives more than once says nothing: a proxy that adds its own
// instead of replacing the visitor's leaves both, and the visitor's comes first.
func ProxiedName(p config.AuthProxy, r *http.Request) string {
	if !FromAuthProxy(p, r) {
		return ""
	}
	values := r.Header.Values(p.Header)
	if len(values) != 1 {
		return ""
	}
	name := strings.TrimSpace(values[0])
	if name == "" || len([]rune(name)) > maxProxyName || strings.IndexFunc(name, unicode.IsControl) >= 0 {
		return ""
	}
	return name
}

// proxiedAccount is the account the proxy names, if one exists by that name.
func proxiedAccount(db *sql.DB, p config.AuthProxy, r *http.Request) (Session, int, bool, error) {
	name := ProxiedName(p, r)
	if name == "" {
		return Session{}, 0, false, nil
	}
	var (
		s          Session
		generation int
	)
	err := db.QueryRow(`SELECT id, username, role, password_version FROM users WHERE username = ?`, name).
		Scan(&s.ID, &s.Username, &s.Role, &generation)
	if errors.Is(err, sql.ErrNoRows) {
		return Session{}, 0, false, nil
	}
	return s, generation, err == nil, err
}

// followsProxy says whether a session may be used in a request where the proxy
// names nobody with an account here. Without a name — no proxy, or nobody signed
// in at it — any session may. With one, only the session that person signed in
// to: the browser may still carry somebody else's, whose turn at it is over.
func followsProxy(p config.AuthProxy, r *http.Request, s Session) bool {
	name := ProxiedName(p, r)
	return name == "" || s.proxyName == name
}

// ResolveSessionBehind is ResolveSession for a server that may have a sign-in
// proxy in front: a session of somebody other than the person the proxy names is
// not theirs to use, here as in AuthRequired.
func ResolveSessionBehind(db *sql.DB, secret []byte, p config.AuthProxy, r *http.Request) (Session, error) {
	s, err := ResolveSession(db, secret, r)
	if err != nil {
		return Session{}, err
	}
	account, _, named, err := proxiedAccount(db, p, r)
	if err != nil {
		return Session{}, err
	}
	if named && account.ID != s.ID || !named && !followsProxy(p, r, s) {
		return Session{}, ErrNoSession
	}
	return s, nil
}

// ProxyNamesAnAccount says whether the proxy signed this request in as an
// account that exists — what the sign-in page asks before showing itself.
func ProxyNamesAnAccount(db *sql.DB, p config.AuthProxy, r *http.Request) bool {
	_, _, ok, _ := proxiedAccount(db, p, r)
	return ok
}

// lastSessionPrune is when the proxy's sign-ins last forgot old sessions, in Unix seconds.
var lastSessionPrune atomic.Int64

// pruneSessionsNowAndThen forgets the sessions that have run out, at most once a
// minute. A sign-in with a password does it every time, but behind a proxy
// there may never be one, and every request that arrives without a cookie opens
// a session: the table only grew. Not on every one, since a program that keeps
// no cookies makes a sign-in of each request. A failure is left in the log and
// signs nobody out.
func pruneSessionsNowAndThen(ctx context.Context, db *sql.DB) {
	now, last := time.Now().Unix(), lastSessionPrune.Load()
	if now-last < 60 || !lastSessionPrune.CompareAndSwap(last, now) {
		return
	}
	if err := PruneSessions(ctx, db); err != nil {
		slog.Warn("auth proxy: could not forget expired sessions", "error", err)
	}
}

// startProxySession opens a stored session for the account the proxy named and
// hands the browser its cookies, as a sign-in does.
func startProxySession(w http.ResponseWriter, r *http.Request, db *sql.DB, secret []byte, p config.AuthProxy, s Session, generation int) (Session, error) {
	pruneSessionsNowAndThen(r.Context(), db)
	expiry := time.Now().Add(proxySessionLife)
	token, id, err := CreateSession(r.Context(), db, secret, r, NewSession{UserID: s.ID, Generation: generation, Expiry: expiry, ProxyName: ProxiedName(p, r)})
	if err != nil {
		return Session{}, err
	}
	SetSessionCookie(w, r, token, expiry)
	csrf := make([]byte, 32)
	if _, err := rand.Read(csrf); err != nil {
		return Session{}, err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     "csrf_token",
		Value:    hex.EncodeToString(csrf),
		Path:     "/",
		Expires:  expiry,
		HttpOnly: false,
		Secure:   util.IsSecureRequest(r),
		SameSite: http.SameSiteLaxMode,
	})
	s.SessionID = id
	return s, nil
}

// withSession is the request as the handlers see a signed-in one.
func withSession(r *http.Request, s Session) *http.Request {
	ctx := context.WithValue(r.Context(), userContextKey, s.Username)
	ctx = context.WithValue(ctx, userIDContextKey, s.ID)
	ctx = context.WithValue(ctx, sessionIDContextKey, s.SessionID)
	return r.WithContext(ctx)
}
