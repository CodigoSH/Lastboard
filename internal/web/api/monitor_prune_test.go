package api

import (
	"context"
	"testing"
	"time"
)

// seedOldChecks records n checks from 40 days ago, each a second after the one
// before; the newest of them answers 999.
func seedOldChecks(t *testing.T, store *MonitorStore, itemID, n int) {
	t.Helper()
	if _, err := store.DB.Exec(`WITH RECURSIVE n(k) AS (SELECT 1 UNION ALL SELECT k+1 FROM n WHERE k < ?)
		INSERT INTO monitor_checks (item_id, checked_at, up, status_code)
		SELECT ?, datetime('now', '-40 days', '+' || k || ' seconds'), 1, iif(k = ?, 999, 200) FROM n`,
		n, itemID, n); err != nil {
		t.Fatalf("seed: %v", err)
	}
}

func checksKept(t *testing.T, store *MonitorStore) int {
	t.Helper()
	var n int
	if err := store.DB.QueryRow(`SELECT COUNT(*) FROM monitor_checks`).Scan(&n); err != nil {
		t.Fatalf("count: %v", err)
	}
	return n
}

// Removed in one statement, a day of many services holds the write lock long
// enough, on a slow disk, for the checks recorded meanwhile to give up waiting.
// So it goes in batches, each a write of its own: what one has removed stays
// removed, whatever happens to the next.
func TestThePruneRemovesInWritesOfTheirOwn(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1) // ":memory:" is a different database on each connection
	store := NewMonitorStore(db)
	seedOldChecks(t, store, seedItem(t, store), 2*pruneBatch+500)
	if _, err := db.Exec(`CREATE TRIGGER stop_at_the_last BEFORE DELETE ON monitor_checks
		WHEN OLD.status_code = 999 BEGIN SELECT RAISE(ABORT, 'no'); END`); err != nil {
		t.Fatal(err)
	}
	removed, err := store.Prune(context.Background(), 30)
	if err == nil {
		t.Error("the batch that could not be removed was not reported")
	}
	if kept := checksKept(t, store); removed != 2*pruneBatch || kept != 500 {
		t.Errorf("removed %d and kept %d, want the two whole batches gone and 500 left", removed, kept)
	}
}

// Between two batches the prune stands aside, or a write that is waiting never
// finds the lock free; and a server that is stopping does not wait for the rest.
func TestThePruneRestsBetweenBatchesAndStopsThere(t *testing.T) {
	if pruneRest < 100*time.Millisecond {
		t.Errorf("pruneRest = %v: SQLite leaves up to 100 ms between two tries of a waiting write", pruneRest)
	}
	rest := pruneRest
	pruneRest = time.Hour
	t.Cleanup(func() { pruneRest = rest })
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1) // ":memory:" is a different database on each connection
	store := NewMonitorStore(db)
	seedOldChecks(t, store, seedItem(t, store), 2*pruneBatch+500)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	type result struct {
		removed int64
		err     error
	}
	done := make(chan result, 1)
	go func() {
		removed, err := store.Prune(ctx, 30)
		done <- result{removed, err}
	}()
	for deadline := time.Now().Add(10 * time.Second); checksKept(t, store) == 2*pruneBatch+500; {
		if time.Now().After(deadline) {
			t.Fatal("the first batch never went")
		}
		time.Sleep(5 * time.Millisecond)
	}
	select {
	case r := <-done:
		t.Fatalf("it did not rest after the first batch: removed %d (%v)", r.removed, r.err)
	case <-time.After(300 * time.Millisecond):
	}
	if kept := checksKept(t, store); kept != pruneBatch+500 {
		t.Errorf("kept %d while resting, want %d", kept, pruneBatch+500)
	}
	cancel()
	select {
	case r := <-done:
		if r.err != nil || r.removed != pruneBatch {
			t.Errorf("stopped with %d removed and %v, want one batch and no error", r.removed, r.err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("it did not stop when it was told to")
	}
}
