package api

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func seedAttempts(t *testing.T, db *sql.DB, key string, count int, since time.Duration) {
	t.Helper()
	if _, err := db.Exec(`INSERT INTO login_attempts (ip, count, first_seen) VALUES (?, ?, ?)`,
		key, count, time.Now().Add(-since)); err != nil {
		t.Fatal(err)
	}
}

// Asking whether a key is locked changes nothing. It used to delete a row whose
// window had run out, and a delete decided on an old reading took with it the
// tries other requests had reserved in the meantime.
func TestAskingAboutALockTouchesNothing(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	seedAttempts(t, db, "192.0.2.1", 3, 2*time.Minute)
	locked, err := attemptsLockedOut(context.Background(), db, "192.0.2.1")
	if err != nil || locked {
		t.Fatalf("locked=%v err=%v, want not locked", locked, err)
	}
	var count int
	if err := db.QueryRow(`SELECT count FROM login_attempts WHERE ip = '192.0.2.1'`).Scan(&count); err != nil || count != 3 {
		t.Errorf("after asking, the row is %d (%v), want it as it was", count, err)
	}
}

// Failures whose window has run out start over inside the reservation, so of any
// number arriving together each still gets a number of its own.
func TestOldFailuresStartOverWithoutLosingATry(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1) // an in-memory database is one per connection
	for round := range 20 {
		key := "account:" + string(rune('a'+round))
		seedAttempts(t, db, key, 3, 2*time.Hour)
		const tries = 30
		got := make([]int, tries)
		var wg sync.WaitGroup
		start := make(chan struct{})
		for i := range tries {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				// As the handlers do: ask first, then reserve.
				if _, err := attemptsLockedOut(context.Background(), db, key); err != nil {
					t.Error(err)
				}
				n, err := countAttempt(db, key)
				if err != nil {
					t.Error(err)
				}
				got[i] = n
			}()
		}
		close(start)
		wg.Wait()
		slices.Sort(got)
		for i, n := range got {
			if n != i+1 {
				t.Fatalf("round %d: the tries were numbered %v, want 1 to %d each once", round, got, tries)
			}
		}
	}
}

// Pruning goes by the real time of each lock, not by how its text sorts. Around
// a change of the clocks a lock is written with one offset and the time is read
// with another: "13:30+01:00" sorts before "14:20+02:00" although it is ten
// minutes later, and the cleanup that compared text took a lock away while it held.
func TestPruningKeepsALockThatStillHolds(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	winter, summer := time.FixedZone("CET", 3600), time.FixedZone("CEST", 2*3600)
	now := time.Now()
	until := now.Add(10 * time.Minute).In(winter)
	if _, err := db.Exec(`INSERT INTO login_attempts (ip, count, first_seen, locked_until) VALUES ('held', 5, ?, ?)`,
		until.Add(-15*time.Minute), until); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO login_attempts (ip, count, first_seen, locked_until) VALUES ('ended', 5, ?, ?)`,
		now.Add(-3*time.Hour).In(summer), now.Add(-2*time.Hour).In(summer)); err != nil {
		t.Fatal(err)
	}
	// A lock that ended a minute ago is still remembered: the next failure locks
	// again (see countAttempt).
	if _, err := db.Exec(`INSERT INTO login_attempts (ip, count, first_seen, locked_until) VALUES ('account:3', 5, ?, ?)`,
		now.Add(-10*time.Minute).In(summer), now.Add(-time.Minute).In(summer)); err != nil {
		t.Fatal(err)
	}
	pruneAttempts(db, now.In(summer))
	locked, err := attemptsLockedOut(context.Background(), db, "held")
	if err != nil || !locked {
		t.Errorf("a lock that still holds was pruned: locked=%v err=%v", locked, err)
	}
	var left int
	db.QueryRow(`SELECT COUNT(*) FROM login_attempts WHERE ip = 'ended'`).Scan(&left)
	if left != 0 {
		t.Errorf("a lock that ended two hours ago was kept")
	}
	db.QueryRow(`SELECT COUNT(*) FROM login_attempts WHERE ip = 'account:3'`).Scan(&left)
	if left != 1 {
		t.Errorf("a lock that ended a minute ago was forgotten, and with it the next failure's lock")
	}
}

// A lock that has ended starts over too.
func TestAnEndedLockStartsOver(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`INSERT INTO login_attempts (ip, count, first_seen, locked_until) VALUES ('k', 9, ?, ?)`,
		time.Now().Add(-time.Hour), time.Now().Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	if n, err := countAttempt(db, "k"); err != nil || n != 1 {
		t.Errorf("the first try after a lock = %d (%v), want 1", n, err)
	}
}

// A second-step code is six digits and whoever guesses it already has the
// password: its failures are remembered for an hour, not a minute, and the wait
// is longer. A sign-in from an address keeps the short ones.
func TestTheSecondStepRemembersLonger(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)

	seedAttempts(t, db, secondStepAttemptKey(7), 4, 50*time.Minute)
	n, err := countAttempt(db, secondStepAttemptKey(7))
	if err != nil || n != 5 {
		t.Fatalf("a fifth code within the hour = %d (%v), want 5", n, err)
	}
	var until time.Time
	if err := db.QueryRow(`SELECT locked_until FROM login_attempts WHERE ip = ?`, secondStepAttemptKey(7)).Scan(&until); err != nil {
		t.Fatalf("it did not lock: %v", err)
	}
	if left := time.Until(until); left < 14*time.Minute || left > 15*time.Minute {
		t.Errorf("locked for %v, want 15 minutes", left)
	}

	seedAttempts(t, db, secondStepAttemptKey(8), 4, 61*time.Minute)
	if n, err := countAttempt(db, secondStepAttemptKey(8)); err != nil || n != 1 {
		t.Errorf("after more than an hour = %d (%v), want 1", n, err)
	}
	seedAttempts(t, db, "198.51.100.7", 4, 2*time.Minute)
	if n, err := countAttempt(db, "198.51.100.7"); err != nil || n != 1 {
		t.Errorf("a sign-in from an address after two minutes = %d (%v), want 1", n, err)
	}
}

// An account's password asked again inside a session is guessed by whoever holds
// the session. Its failures are remembered for an hour, so four a minute for ever
// is not a way round the lock; an address's are still forgotten after a minute.
func TestSlowGuessesAtAnAccountsPasswordStillLock(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	ctx := context.Background()

	account := accountAttemptKey(7)
	seedAttempts(t, db, account, 4, 50*time.Minute)
	if _, err := countAttempt(db, account); err != nil {
		t.Fatal(err)
	}
	if locked, err := attemptsLockedOut(ctx, db, account); err != nil || !locked {
		t.Errorf("a fifth wrong password within the hour: locked=%v err=%v, want locked", locked, err)
	}

	seedAttempts(t, db, "192.0.2.9", 4, 2*time.Minute)
	if _, err := countAttempt(db, "192.0.2.9"); err != nil {
		t.Fatal(err)
	}
	if locked, err := attemptsLockedOut(ctx, db, "192.0.2.9"); err != nil || locked {
		t.Errorf("an address's failures from two minutes ago: locked=%v err=%v, want them forgotten", locked, err)
	}

	// Pruning keeps an account's failures, with no lock yet, as long as they
	// count: within the hour, though not within a minute.
	quiet := accountAttemptKey(8)
	seedAttempts(t, db, quiet, 3, 50*time.Minute)
	pruneAttempts(db, time.Now())
	var left int
	db.QueryRow(`SELECT COUNT(*) FROM login_attempts WHERE ip = ?`, quiet).Scan(&left)
	if left != 1 {
		t.Errorf("pruning forgot an account's failures from 50 minutes ago, which still count")
	}
}

// When a lockout ends, the key is not wiped: for one more window, counted from
// the lock's end, it stands one failure short of the limit. One more wrong try
// locks it again, so guessing gets one try per lockout rather than five; a
// window gone by with nothing in it starts over.
func TestAfterALockoutOneMoreFailureLocksAgain(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	ctx := context.Background()
	key := accountAttemptKey(4)
	endLock := func(ago time.Duration) {
		t.Helper()
		if _, err := db.Exec(`UPDATE login_attempts SET locked_until = ? WHERE ip = ?`, time.Now().Add(-ago), key); err != nil {
			t.Fatal(err)
		}
	}
	for range maxLoginAttempts {
		if _, err := countAttempt(db, key); err != nil {
			t.Fatal(err)
		}
	}
	if locked, _ := attemptsLockedOut(ctx, db, key); !locked {
		t.Fatal("not locked after five failures")
	}

	// Its lock ran out a minute ago: one failure locks it again, and only one gets through.
	endLock(time.Minute)
	if n, err := countAttempt(db, key); err != nil || n != maxLoginAttempts {
		t.Fatalf("the first try after the lockout = %d (%v), want %d: the one try allowed", n, err, maxLoginAttempts)
	}
	if locked, _ := attemptsLockedOut(ctx, db, key); !locked {
		t.Error("a failure right after a lockout did not lock again")
	}
	if n, _ := countAttempt(db, key); n <= maxLoginAttempts {
		t.Errorf("a second try during the new lockout = %d, want it refused", n)
	}

	// A burst arriving as the lock ends gets one try between them, not five.
	endLock(time.Minute)
	allowed := 0
	for range 10 {
		if n, _ := countAttempt(db, key); n <= maxLoginAttempts {
			allowed++
		}
	}
	if allowed != 1 {
		t.Errorf("ten tries as a lockout ended: %d went on, want 1", allowed)
	}

	// A whole window since the lock ended, with nothing in it: start over.
	endLock(2 * time.Hour)
	if n, err := countAttempt(db, key); err != nil || n != 1 {
		t.Errorf("a try two hours after the lockout = %d (%v), want 1", n, err)
	}
}

// A sign-in prunes at most once a minute: pruning reads every row, and doing it
// on each one let a flood of sign-ins slow all the others.
func TestPruningRunsAtMostOnceAMinute(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	lastPruned.Store(0)
	t.Cleanup(func() { lastPruned.Store(0) })
	stale := func(key string) {
		t.Helper()
		seedAttempts(t, db, key, 1, 2*time.Minute)
	}
	left := func(key string) bool {
		t.Helper()
		var n int
		db.QueryRow(`SELECT COUNT(*) FROM login_attempts WHERE ip = ?`, key).Scan(&n)
		return n == 1
	}
	now := time.Now()
	stale("192.0.2.10")
	pruneNowAndThen(db, now)
	if left("192.0.2.10") {
		t.Fatal("the first sign-in did not prune")
	}
	stale("192.0.2.11")
	pruneNowAndThen(db, now.Add(10*time.Second))
	if !left("192.0.2.11") {
		t.Error("a sign-in ten seconds later pruned again")
	}
	pruneNowAndThen(db, now.Add(61*time.Second))
	if left("192.0.2.11") {
		t.Error("a sign-in a minute later did not prune")
	}
}

// Five tries, then wait: also for whoever has more addresses than tries. The
// lock holds at every way of signing in, and the next network over is not
// held by it.
func TestChangingAddressWithinAnIPv6NetworkGetsNoMoreTries(t *testing.T) {
	db, secret := setupTestDB(t)
	h := NewAuthHandler(db, secret)
	try := func(handler http.HandlerFunc, from, body string) int {
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		r.RemoteAddr = "[" + from + "]:40000"
		w := httptest.NewRecorder()
		handler(w, r)
		return w.Code
	}
	wrong := `{"username":"nobody","password":"wrong"}`

	for i := 1; i <= maxLoginAttempts; i++ {
		if code := try(h.Login, fmt.Sprintf("2001:db8:1:2::%x", i), wrong); code != http.StatusUnauthorized {
			t.Fatalf("try %d = %d, want 401", i, code)
		}
	}

	for name, handler := range map[string]http.HandlerFunc{
		"password": h.Login, "second step": h.LoginSecondStep, "passkey": h.PasskeyLoginFinish,
	} {
		if code := try(handler, "2001:db8:1:2:ffff::1", wrong); code != http.StatusTooManyRequests {
			t.Errorf("%s from another address of the same network = %d, want 429", name, code)
		}
		if code := try(handler, "2001:db8:1:3::1", wrong); code == http.StatusTooManyRequests {
			t.Errorf("%s from the next network is locked too", name)
		}
	}
}

// Every way of signing in counts against the same /64, and gives back there the
// try a right password had reserved.
func TestEachWayOfSigningInCountsAgainstTheIPv6Network(t *testing.T) {
	db, secret := setupTestDB(t)
	h := NewAuthHandler(db, secret)
	hash, err := bcrypt.GenerateFromPassword([]byte("right"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	res, err := db.Exec(`INSERT INTO users (username, password, role) VALUES ('ana', ?, 'user'), ('bea', ?, 'user')`, hash, hash)
	if err != nil {
		t.Fatal(err)
	}
	bea, _ := res.LastInsertId()
	if _, err := db.Exec(`INSERT INTO user_totp (user_id, secret, enabled, last_step, created_at) VALUES (?, 'JBSWY3DPEHPK3PXP', 1, 0, 0)`, bea); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO login_challenges (token_hash, user_id, expires_at, generation)
		SELECT ?, id, ?, password_version FROM users WHERE id = ?`, challengeHash("c"), time.Now().Add(time.Hour).Unix(), bea); err != nil {
		t.Fatal(err)
	}
	last := 0
	try := func(handler http.HandlerFunc, body string) int {
		last++
		r := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body))
		r.RemoteAddr = fmt.Sprintf("[2001:db8:5:5::%x]:40000", last)
		r.Host = "localhost" // where passkeys work over plain http
		w := httptest.NewRecorder()
		handler(w, r)
		return w.Code
	}
	counted := func() (n int) {
		err := db.QueryRow(`SELECT count FROM login_attempts WHERE ip = '2001:db8:5:5::/64'`).Scan(&n)
		if err != nil && !errors.Is(err, sql.ErrNoRows) {
			t.Fatal(err)
		}
		return n
	}

	for i := range maxLoginAttempts + 2 {
		if code := try(h.Login, `{"username":"ana","password":"right"}`); code != http.StatusOK {
			t.Fatalf("right password, time %d = %d, want 200", i+1, code)
		}
	}
	if n := counted(); n != 0 {
		t.Errorf("right passwords left %d tries counted", n)
	}

	if code := try(h.LoginSecondStep, `{"challenge":"c","code":"000000x"}`); code != http.StatusUnauthorized || counted() != 1 {
		t.Errorf("a wrong code = %d, counted %d, want 401 and 1", code, counted())
	}
	passkey := `{"credentialId":"YWJj","clientDataJSON":"YWJj","authenticatorData":"YWJj","signature":"YWJj"}`
	if code := try(h.PasskeyLoginFinish, passkey); code != http.StatusUnauthorized || counted() != 2 {
		t.Errorf("a refused passkey = %d, counted %d, want 401 and 2", code, counted())
	}
}
