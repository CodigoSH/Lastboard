package database

import (
	"database/sql"
	"path/filepath"
	"testing"

	_ "modernc.org/sqlite"
)

// A database a development build made has monitor_told without the columns
// that say what a row was about: starting gives it them, and its rows read empty.
func TestAToldTableWithoutItsColumnsGainsThem(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := old.Exec(`CREATE TABLE monitor_told (
		item_id INTEGER NOT NULL, channel TEXT NOT NULL, what TEXT NOT NULL,
		since INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (item_id, what, channel)) WITHOUT ROWID;
		INSERT INTO monitor_told VALUES (1, 'c', 'down', 5);`); err != nil {
		t.Fatal(err)
	}
	old.Close()

	db, err := InitDB(path)
	if err != nil {
		t.Fatalf("starting on the old table: %v", err)
	}
	defer db.Close()
	var address, dest string
	if err := db.QueryRow(`SELECT address, dest FROM monitor_told WHERE item_id = 1`).Scan(&address, &dest); err != nil {
		t.Fatalf("the columns were not added: %v", err)
	}
	if address != "" || dest != "" {
		t.Errorf("an old row should read as about nothing, got %q %q", address, dest)
	}
}
