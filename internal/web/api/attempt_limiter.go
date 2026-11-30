package api

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/password"
)

// The failed-attempt limiter, shared by everything that asks for a password.
//
// The sign-in page counts failures per address. The places that ask again for
// the password of the account already signed in — changing it, deleting an
// account, resetting the instance — count per account, in the same table, so a
// stolen session cookie cannot be used to guess the password without limit.

var (
	errLockedOut     = errors.New("too many attempts")
	errWrongPassword = errors.New("wrong password")
)

// accountAttemptKey is the limiter key of an account's password confirmations.
// It cannot collide with an address: those never contain "account:".
func accountAttemptKey(userID int) string { return fmt.Sprintf("%s%d", accountKeyPrefix, userID) }

const (
	accountKeyPrefix = "account:"
	// accountWindow is how long an account's wrong passwords are remembered.
	accountWindow = time.Hour
)

// attemptLimits is how long a key's failures are remembered and how long its
// lockout lasts. A second-step code is only six digits and whoever is guessing
// it already has the password: with a window of a minute, four codes a minute
// could be tried for ever without once locking.
//
// An account's own password, asked again inside a session, is the same case:
// whoever is guessing it already holds the session, and it is all that stands
// before a backup, a restore or a new account. Its failures are remembered for
// an hour too, so going slowly locks as well; the lockout stays the short one,
// as a slip of the fingers costs no more than it did.
func attemptLimits(key string) (window, lockout time.Duration) {
	if strings.HasPrefix(key, secondStepKeyPrefix) {
		return secondStepWindow, secondStepLockout
	}
	if strings.HasPrefix(key, accountKeyPrefix) {
		return accountWindow, lockoutDuration
	}
	return attemptWindow, lockoutDuration
}

// attemptRow is what is on record for a key; found is false when nothing is.
func attemptRow(ctx context.Context, db *sql.DB, key string) (firstSeen time.Time, lockedUntil sql.NullTime, found bool, err error) {
	err = db.QueryRowContext(ctx,
		"SELECT first_seen, locked_until FROM login_attempts WHERE ip = ?", key,
	).Scan(&firstSeen, &lockedUntil)
	if errors.Is(err, sql.ErrNoRows) {
		return firstSeen, lockedUntil, false, nil
	}
	return firstSeen, lockedUntil, err == nil, err
}

// attemptsLockedOut reports whether the key is locked out right now. It only
// looks: what has run out is started over by the next countAttempt.
func attemptsLockedOut(ctx context.Context, db *sql.DB, key string) (bool, error) {
	_, lockedUntil, _, err := attemptRow(ctx, db, key)
	if err != nil {
		return false, err
	}
	return lockedUntil.Valid && time.Now().Before(lockedUntil.Time), nil
}

// attemptCounting makes starting a key over and counting on it one step. Apart,
// a reset decided on an old reading could land after other tries had been
// reserved, and wipe them: the burst then got more than its five.
var attemptCounting sync.Mutex

// recordFailedAttempt counts one failure for the key and, when that makes
// maxLoginAttempts, locks it. The increment happens inside the database, in one
// statement: attempts that arrive together are each counted, where reading the
// count first and writing back "count + 1" records a burst of N as one.
func recordFailedAttempt(db *sql.DB, key string) {
	if _, err := countAttempt(db, key); err != nil {
		log.Printf("rate-limit: failed to record attempt for %s: %v", key, err)
	}
}

// countAttempt is recordFailedAttempt returning where the count stands. Counted
// before a secret is looked at, it reserves the try: of any number arriving
// together, only those whose count is within maxLoginAttempts may go on. Asking
// first and counting afterwards let a burst through whole. Whoever succeeds
// clears the key.
func countAttempt(db *sql.DB, key string) (int, error) {
	attemptCounting.Lock()
	defer attemptCounting.Unlock()

	now := time.Now()
	window, lockout := attemptLimits(key)
	firstSeen, lockedUntil, found, err := attemptRow(context.Background(), db, key)
	if err != nil {
		return 0, err
	}
	if found {
		ended := lockedUntil.Valid && !now.Before(lockedUntil.Time)
		switch {
		case ended && now.Sub(lockedUntil.Time) <= window:
			// A lockout that has just ended does not start over from nothing: for
			// one more window, counted from its end, the key stands one failure
			// short of the limit, so the next wrong try locks it again. Guessing
			// gets one try per lockout instead of a fresh handful each time; a
			// right one clears the key as ever.
			if _, err := db.Exec(`UPDATE login_attempts SET count = ?, first_seen = ?, locked_until = NULL WHERE ip = ?`,
				maxLoginAttempts-1, lockedUntil.Time, key); err != nil {
				return 0, err
			}
		case ended || (!lockedUntil.Valid && now.Sub(firstSeen) > window):
			// A window gone by with nothing in it: start over.
			if _, err := db.Exec("DELETE FROM login_attempts WHERE ip = ?", key); err != nil {
				return 0, err
			}
		}
	}
	var count int
	err = db.QueryRow(`
		INSERT INTO login_attempts (ip, count, first_seen) VALUES (?, 1, ?)
		ON CONFLICT(ip) DO UPDATE SET
			count = login_attempts.count + 1,
			locked_until = CASE
				WHEN login_attempts.count + 1 >= ? THEN ?
				ELSE login_attempts.locked_until
			END
		RETURNING count`,
		key, now, maxLoginAttempts, now.Add(lockout),
	).Scan(&count)
	return count, err
}

// releaseAttempt gives back one reserved try that turned out right, where the
// failures before it still stand: a right password that has a code to follow.
// A lock that only this reservation had set goes with it.
func releaseAttempt(db *sql.DB, key string) {
	if _, err := db.Exec(`
		UPDATE login_attempts SET
			count = count - 1,
			locked_until = CASE WHEN count - 1 >= ? THEN locked_until END
		WHERE ip = ? AND count > 0`, maxLoginAttempts, key); err != nil {
		log.Printf("rate-limit: failed to give back an attempt for %s: %v", key, err)
	}
}

// pruneAttempts forgets the keys that have nothing left to count: a lockout
// that has ended, or failures whose window has run out. Each is judged in Go,
// by its real time: the stored text carries the offset it was written with,
// and around a change of the clocks a lock still holding sorts before now.
// Under attemptCounting, so a key is never taken from under a reservation.
func pruneAttempts(db *sql.DB, now time.Time) {
	attemptCounting.Lock()
	defer attemptCounting.Unlock()
	rows, err := db.Query(`SELECT ip, first_seen, locked_until FROM login_attempts`)
	if err != nil {
		log.Printf("rate-limit: failed to read attempts to prune: %v", err)
		return
	}
	var done []string
	for rows.Next() {
		var key string
		var firstSeen time.Time
		var lockedUntil sql.NullTime
		if rows.Scan(&key, &firstSeen, &lockedUntil) != nil {
			continue
		}
		// What countAttempt would start over from: a lockout that ended more than
		// a window ago (until then it is still remembered, see countAttempt), or
		// failures whose window has gone by.
		window, _ := attemptLimits(key)
		if lockedUntil.Valid && now.Sub(lockedUntil.Time) > window ||
			!lockedUntil.Valid && now.Sub(firstSeen) > window {
			done = append(done, key)
		}
	}
	rows.Close()
	// What was read before a break is still right to prune.
	if err := rows.Err(); err != nil {
		log.Printf("rate-limit: failed to read attempts to prune: %v", err)
	}
	for _, key := range done {
		if _, err := db.Exec("DELETE FROM login_attempts WHERE ip = ?", key); err != nil {
			log.Printf("rate-limit: failed to prune attempts for %s: %v", key, err)
		}
	}
}

// lastPruned is when pruneNowAndThen last pruned, in Unix seconds.
var lastPruned atomic.Int64

// pruneNowAndThen prunes at most once a minute. Pruning reads every row under
// attemptCounting, and a sign-in that did it each time made a flood of them slow
// every other one; nothing runs out faster than a minute anyway.
func pruneNowAndThen(db *sql.DB, now time.Time) {
	last := lastPruned.Load()
	if now.Unix()-last < 60 || !lastPruned.CompareAndSwap(last, now.Unix()) {
		return
	}
	pruneAttempts(db, now)
}

// clearAttempts forgets the failures of a key after a success.
func clearAttempts(db *sql.DB, key string) {
	if _, err := db.Exec("DELETE FROM login_attempts WHERE ip = ?", key); err != nil {
		log.Printf("rate-limit: failed to clear attempts for %s: %v", key, err)
	}
}

// confirmAccountPassword checks the password of the signed-in account again,
// counting failures against it. It returns errLockedOut while the account is
// locked (without looking at the password: a locked account answers the same
// whatever is guessed) and errWrongPassword when it does not match.
func confirmAccountPassword(ctx context.Context, db *sql.DB, userID int, plain string) error {
	var storedHash string
	if err := db.QueryRowContext(ctx, `SELECT password FROM users WHERE id = ?`, userID).Scan(&storedHash); err != nil {
		return err
	}
	key := accountAttemptKey(userID)
	locked, err := attemptsLockedOut(ctx, db, key)
	if err != nil {
		return err
	}
	if locked {
		return errLockedOut
	}
	// Reserved before the password is looked at: see countAttempt.
	n, err := countAttempt(db, key)
	if err != nil {
		return err
	}
	if n > maxLoginAttempts {
		return errLockedOut
	}
	if password.Verify(plain, storedHash) != nil {
		return errWrongPassword
	}
	clearAttempts(db, key)
	return nil
}
