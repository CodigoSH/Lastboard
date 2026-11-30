package middleware

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"
)

// With a proxy in front nobody signs in with a password, which is what used to
// forget the sessions that had run out: every request without a cookie opens one
// of a day, and the table only grew.
func TestSigningInThroughAProxyForgetsSessionsThatRanOut(t *testing.T) {
	t.Setenv("AUTH_PROXY_HEADER", "Remote-User")
	t.Setenv("AUTH_PROXY_TRUSTED", "10.0.0.2")
	db, secret := newAuthTestDB(t)
	lastSessionPrune.Store(0)
	t.Cleanup(func() { lastSessionPrune.Store(0) })
	if _, err := db.Exec(`INSERT INTO users (id, username, password, role) VALUES (7, 'ana', 'x', 'user')`); err != nil {
		t.Fatal(err)
	}
	seed := func(name string, ends time.Duration, revoked int) {
		t.Helper()
		at := time.Now().Add(ends).Unix()
		if _, err := db.Exec(`INSERT INTO sessions (token_hash, user_id, generation, created_at, last_seen, expires_at, revoked)
			VALUES (?, 7, 0, 0, 0, ?, ?)`, name, at, revoked); err != nil {
			t.Fatal(err)
		}
	}
	reached := false
	protected := AuthRequired(db, secret)(okHandler(&reached))
	// One request from the proxy with no cookie: it opens a session.
	arrive := func() {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/me", nil)
		r.RemoteAddr = "10.0.0.2:4000"
		r.Header.Set("Remote-User", "ana")
		reached = false
		protected.ServeHTTP(httptest.NewRecorder(), r)
		if !reached {
			t.Fatal("the proxy did not sign ana in")
		}
	}

	seed("ran out", -time.Minute, 0)
	seed("closed and ran out", -time.Minute, 1)
	seed("open", time.Hour, 0)
	// A closed one is kept until it would have run out: it is what refuses the
	// old cookie it came from.
	seed("closed", time.Hour, 1)
	arrive()
	assertSeeded(t, db, "closed", "open")

	// At most once a minute, however many requests arrive.
	seed("ran out since", -time.Minute, 0)
	arrive()
	assertSeeded(t, db, "closed", "open", "ran out since")

	lastSessionPrune.Store(time.Now().Unix() - 61)
	arrive()
	assertSeeded(t, db, "closed", "open")
}

// assertSeeded compares the seeded sessions still stored; the ones the proxy
// opened have hashes of their own, 64 characters long.
func assertSeeded(t *testing.T, db *sql.DB, want ...string) {
	t.Helper()
	rows, err := db.Query(`SELECT token_hash FROM sessions WHERE length(token_hash) < 64 ORDER BY token_hash`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	got := []string{}
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			t.Fatal(err)
		}
		got = append(got, name)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(got, want) {
		t.Errorf("sessions left = %q, want %q", got, want)
	}
}

// Forgetting is housekeeping: if it fails, the person is still signed in.
func TestTheProxySignsInEvenIfOldSessionsCannotBeForgotten(t *testing.T) {
	t.Setenv("AUTH_PROXY_HEADER", "Remote-User")
	t.Setenv("AUTH_PROXY_TRUSTED", "10.0.0.2")
	db, secret := newAuthTestDB(t)
	lastSessionPrune.Store(0)
	t.Cleanup(func() { lastSessionPrune.Store(0) })
	for _, q := range []string{
		`INSERT INTO users (id, username, password, role) VALUES (7, 'ana', 'x', 'user')`,
		`INSERT INTO sessions (token_hash, user_id, generation, created_at, last_seen, expires_at) VALUES ('ran out', 7, 0, 0, 0, 1)`,
		`CREATE TRIGGER keep_sessions BEFORE DELETE ON sessions BEGIN SELECT RAISE(ABORT, 'no'); END`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	reached := false
	r := httptest.NewRequest(http.MethodGet, "/api/me", nil)
	r.RemoteAddr = "10.0.0.2:4000"
	r.Header.Set("Remote-User", "ana")
	w := httptest.NewRecorder()
	AuthRequired(db, secret)(okHandler(&reached)).ServeHTTP(w, r)
	if !reached || w.Code != http.StatusOK {
		t.Errorf("signing in = %d, reached the page: %v", w.Code, reached)
	}
}
