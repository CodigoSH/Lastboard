package api

import (
	"context"
	"database/sql"
	"slices"
	"sync"
	"testing"
	"time"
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
		now.Add(-time.Hour).In(summer), now.Add(-time.Minute).In(summer)); err != nil {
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
		t.Errorf("a lock that ended was kept")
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
