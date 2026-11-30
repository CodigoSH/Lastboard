package database

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

// Nearly every transaction reads something and then writes. If another
// connection commits in between, SQLite refuses that write at once, without
// waiting its five seconds, so a transaction has to take the write lock when it
// begins.
func TestATransactionThatReadsAndThenWritesIsNotRefusedByAnotherWrite(t *testing.T) {
	// Both ways the connection options are added to what InitDB is given.
	for name, dsn := range map[string]func(path string) string{
		"a path":         func(path string) string { return path },
		"with a setting": func(path string) string { return "file:" + path + "?_pragma=synchronous(1)" },
	} {
		t.Run(name, func(t *testing.T) {
			db, err := InitDB(dsn(filepath.Join(t.TempDir(), "x.db")))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { db.Close() })
			tx, err := db.BeginTx(context.Background(), nil)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback()
			var n int
			if err := tx.QueryRow(`SELECT COUNT(*) FROM system_settings`).Scan(&n); err != nil {
				t.Fatal(err)
			}

			other := make(chan error, 1)
			go func() {
				_, err := db.Exec(`INSERT INTO system_settings (key, value) VALUES ('other', '1')`)
				other <- err
			}()
			// The other write either lands now, between the read and the write,
			// or waits for the transaction to end.
			finished := false
			var otherErr error
			select {
			case otherErr = <-other:
				finished = true
			case <-time.After(300 * time.Millisecond):
			}
			// Reading never waits, whoever holds the write lock.
			if err := db.QueryRow(`SELECT COUNT(*) FROM system_settings`).Scan(&n); err != nil {
				t.Errorf("reading while a transaction is open: %v", err)
			}

			if _, err := tx.Exec(`INSERT INTO system_settings (key, value) VALUES ('mine', '1')`); err != nil {
				t.Errorf("writing after having read: %v", err)
			}
			if err := tx.Commit(); err != nil {
				t.Errorf("commit: %v", err)
			}
			if !finished {
				select {
				case otherErr = <-other:
				case <-time.After(10 * time.Second):
					t.Fatal("the other write never finished")
				}
			}
			if otherErr != nil {
				t.Errorf("the other write: %v", otherErr)
			}
		})
	}
}
