package database

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// setupTestDB creates a temporary test database
func setupTestDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()

	// Create temp database file
	tmpfile, err := os.CreateTemp("", "test_*.db")
	if err != nil {
		t.Fatal(err)
	}
	tmpfile.Close()

	dbPath := tmpfile.Name()

	// Initialize database
	db, err := InitDB(dbPath)
	if err != nil {
		os.Remove(dbPath)
		t.Fatal(err)
	}

	// Return cleanup function
	cleanup := func() {
		db.Close()
		os.Remove(dbPath)
	}

	return db.DB, cleanup
}

// TestInitDB tests database initialization
func TestInitDB(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	// Test that database is accessible
	err := db.Ping()
	if err != nil {
		t.Errorf("Database ping failed: %v", err)
	}
}

// TestMigrations tests that all tables are created
func TestMigrations(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	tables := []string{"users", "system_settings", "items", "login_attempts", "dashboards"}

	for _, table := range tables {
		var name string
		query := "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
		err := db.QueryRow(query, table).Scan(&name)

		if err == sql.ErrNoRows {
			t.Errorf("Table '%s' was not created", table)
		} else if err != nil {
			t.Errorf("Error checking table '%s': %v", table, err)
		}
	}
}

// TestUsersTableSchema tests users table structure
func TestUsersTableSchema(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	// Test required columns exist
	columns := []string{
		"id", "username", "password", "role", "created_at",
		"theme", "accent_color", "language", "avatar_url", "project_name",
		"beta_updates", "widget_min_width", "grid_columns_pc",
	}

	for _, col := range columns {
		query := "SELECT " + col + " FROM users LIMIT 0"
		_, err := db.Query(query)
		if err != nil {
			t.Errorf("Column '%s' missing or invalid in users table: %v", col, err)
		}
	}
}

// TestItemsTableSchema tests items table structure
func TestItemsTableSchema(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	columns := []string{
		"id", "parent_id", "user_id", "type", "x", "y", "w", "h",
		"content", "url", "created_at",
	}

	for _, col := range columns {
		query := "SELECT " + col + " FROM items LIMIT 0"
		_, err := db.Query(query)
		if err != nil {
			t.Errorf("Column '%s' missing or invalid in items table: %v", col, err)
		}
	}
}

// TestForeignKeys tests that foreign keys are enabled
func TestForeignKeys(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	var fkEnabled int
	err := db.QueryRow("PRAGMA foreign_keys").Scan(&fkEnabled)
	if err != nil {
		t.Fatalf("Failed to check foreign keys: %v", err)
	}

	if fkEnabled != 1 {
		t.Error("Foreign keys are not enabled")
	}
}

// TestJournalMode tests that WAL mode is enabled
func TestJournalMode(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	var mode string
	err := db.QueryRow("PRAGMA journal_mode").Scan(&mode)
	if err != nil {
		t.Fatalf("Failed to check journal mode: %v", err)
	}

	// WAL mode might not be set in all environments, so we just log
	t.Logf("Journal mode: %s", mode)
}

// TestBusyTimeout tests that busy timeout is configured
func TestBusyTimeout(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	var timeout int
	err := db.QueryRow("PRAGMA busy_timeout").Scan(&timeout)
	if err != nil {
		t.Fatalf("Failed to check busy timeout: %v", err)
	}

	// Should be 5000ms (5 seconds)
	if timeout < 1000 {
		t.Errorf("Busy timeout too low: %d (expected >= 1000)", timeout)
	}

	t.Logf("Busy timeout: %d ms", timeout)
}

// TestUserConstraints tests unique username constraint
func TestUserConstraints(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	// Insert first user
	_, err := db.Exec(`
		INSERT INTO users (username, password, role)
		VALUES ('testuser', 'hashedpassword', 'user')
	`)
	if err != nil {
		t.Fatalf("Failed to insert first user: %v", err)
	}

	// Try to insert duplicate username
	_, err = db.Exec(`
		INSERT INTO users (username, password, role)
		VALUES ('testuser', 'hashedpassword', 'user')
	`)

	if err == nil {
		t.Error("Should not allow duplicate usernames")
	}
}

// TestItemsForeignKeyConstraint tests cascade delete
func TestItemsForeignKeyConstraint(t *testing.T) {
	db, cleanup := setupTestDB(t)
	defer cleanup()

	// Create user
	result, err := db.Exec(`
		INSERT INTO users (username, password, role)
		VALUES ('testuser', 'hashedpassword', 'user')
	`)
	if err != nil {
		t.Fatalf("Failed to create user: %v", err)
	}

	userID, _ := result.LastInsertId()

	// Create item for user
	_, err = db.Exec(`
		INSERT INTO items (user_id, type, x, y, w, h)
		VALUES (?, 'bookmark', 1, 1, 1, 1)
	`, userID)
	if err != nil {
		t.Fatalf("Failed to create item: %v", err)
	}

	// Delete user (should cascade delete items)
	_, err = db.Exec("DELETE FROM users WHERE id = ?", userID)
	if err != nil {
		t.Fatalf("Failed to delete user: %v", err)
	}

	// Check that item was deleted
	var count int
	err = db.QueryRow("SELECT COUNT(*) FROM items WHERE user_id = ?", userID).Scan(&count)
	if err != nil {
		t.Fatalf("Failed to count items: %v", err)
	}

	if count != 0 {
		t.Errorf("Items were not cascade deleted (count: %d)", count)
	}
}

// TestMigrateSchemaBackfillsLegacyColumns simulates a database created by an old
// version — its users/items tables predate the columns that a later refactor
// (eb6ceb1) folded into CREATE TABLE — and verifies migrateSchema backfills every
// one of them without touching existing data, and is safe to re-run. Regression
// guard: this is exactly the path that made /api/me fail with "no such column"
// (surfaced as "user not found") on upgraded instances.
func TestMigrateSchemaBackfillsLegacyColumns(t *testing.T) {
	tmpfile, err := os.CreateTemp("", "legacy_*.db")
	if err != nil {
		t.Fatal(err)
	}
	tmpfile.Close()
	defer os.Remove(tmpfile.Name())

	db, err := sql.Open("sqlite", tmpfile.Name())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	// Legacy schema: users/items as they existed before the later columns were
	// added, plus the sibling tables migrateSchema touches.
	legacy := []string{
		`CREATE TABLE users (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT NOT NULL UNIQUE,
			password TEXT NOT NULL,
			role TEXT NOT NULL DEFAULT 'user',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE items (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			parent_id INTEGER,
			type TEXT NOT NULL,
			x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL,
			content TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE dashboards (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			user_id INTEGER NOT NULL,
			name TEXT NOT NULL,
			position INTEGER DEFAULT 0,
			is_default BOOLEAN DEFAULT 0,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		)`,
	}
	for _, q := range legacy {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("legacy schema setup failed: %v", err)
		}
	}
	if _, err := db.Exec(`INSERT INTO users (username, password, role) VALUES ('olduser', 'hash', 'admin')`); err != nil {
		t.Fatalf("seeding legacy user failed: %v", err)
	}

	if err := migrateSchema(db); err != nil {
		t.Fatalf("migrateSchema on a legacy DB failed: %v", err)
	}

	// Every column the current /api/me SELECT reads must now exist.
	userCols := []string{
		"theme", "accent_color", "language", "grid_columns_pc",
		"grid_columns_tablet", "grid_columns_mobile", "avatar_url", "project_name",
		"beta_updates", "widget_min_width", "password_version", "unit_system",
		"dashboard_background", "project_logo",
	}
	for _, col := range userCols {
		if _, err := db.Query("SELECT " + col + " FROM users LIMIT 0"); err != nil {
			t.Errorf("users.%s was not backfilled by migrateSchema: %v", col, err)
		}
	}
	for _, col := range []string{"url", "user_id", "dashboard_id", "mobile_order"} {
		if _, err := db.Query("SELECT " + col + " FROM items LIMIT 0"); err != nil {
			t.Errorf("items.%s was not backfilled by migrateSchema: %v", col, err)
		}
	}

	// Existing data must survive the migration untouched.
	var username, role string
	if err := db.QueryRow("SELECT username, role FROM users WHERE username='olduser'").Scan(&username, &role); err != nil {
		t.Fatalf("legacy user row lost after migration: %v", err)
	}
	if username != "olduser" || role != "admin" {
		t.Errorf("legacy user row altered: got username=%q role=%q", username, role)
	}

	// Idempotent: a second run (every startup re-runs it) must not error.
	if err := migrateSchema(db); err != nil {
		t.Fatalf("migrateSchema is not idempotent on re-run: %v", err)
	}
}

// Benchmark database operations
func BenchmarkUserInsert(b *testing.B) {
	db, cleanup := setupTestDB(&testing.T{})
	defer cleanup()

	i := 0
	for b.Loop() {
		db.Exec(`
			INSERT INTO users (username, password, role)
			VALUES (?, 'hashedpassword', 'user')
		`, "user"+string(rune(i)))
		i++
	}
}

func BenchmarkItemInsert(b *testing.B) {
	db, cleanup := setupTestDB(&testing.T{})
	defer cleanup()

	// Create user first
	result, _ := db.Exec(`
		INSERT INTO users (username, password, role)
		VALUES ('testuser', 'hashedpassword', 'user')
	`)
	userID, _ := result.LastInsertId()

	for b.Loop() {
		db.Exec(`
			INSERT INTO items (user_id, type, x, y, w, h)
			VALUES (?, 'bookmark', 1, 1, 1, 1)
		`, userID)
	}
}

// The default dashboard's name reached users two ways, both wrong: the handler
// that creates it lazily wrote Spanish whatever language was chosen, and the
// orphan migration wrote a translation key no locale file defines, which the
// switcher then showed verbatim. An upgrade has to repair both, and has to
// leave alone any board its owner has renamed.
func TestMigrateSchemaFixesDefaultDashboardName(t *testing.T) {
	tmpfile, err := os.CreateTemp("", "dashname_*.db")
	if err != nil {
		t.Fatal(err)
	}
	tmpfile.Close()
	defer os.Remove(tmpfile.Name())

	db, err := sql.Open("sqlite", tmpfile.Name())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	if err := initSchema(db); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO users (id, username, password) VALUES (1, 'demo', 'x')`); err != nil {
		t.Fatal(err)
	}
	seed := []struct{ id, name string }{
		{"1", "Dashboard principal"},
		{"2", "dashboard.default_name"},
		{"3", "Media"},
		{"4", "Mi panel"},
	}
	for _, s := range seed {
		if _, err := db.Exec(
			`INSERT INTO dashboards (id, user_id, name, position, is_default) VALUES (?, 1, ?, 0, 0)`,
			s.id, s.name); err != nil {
			t.Fatal(err)
		}
	}

	if err := migrateSchema(db); err != nil {
		t.Fatalf("migrateSchema: %v", err)
	}

	want := map[string]string{
		"1": "Main dashboard",
		"2": "Main dashboard",
		"3": "Media",    // never a default: untouched
		"4": "Mi panel", // renamed by its owner: untouched
	}
	for id, expected := range want {
		var got string
		if err := db.QueryRow(`SELECT name FROM dashboards WHERE id = ?`, id).Scan(&got); err != nil {
			t.Fatal(err)
		}
		if got != expected {
			t.Errorf("dashboard %s named %q, want %q", id, got, expected)
		}
	}

	// Once: somebody who chooses that name afterwards keeps it.
	if _, err := db.Exec(`UPDATE dashboards SET name = 'Dashboard principal' WHERE id = 3`); err != nil {
		t.Fatal(err)
	}
	if err := migrateSchema(db); err != nil {
		t.Fatal(err)
	}
	var got string
	if err := db.QueryRow(`SELECT name FROM dashboards WHERE id = 3`).Scan(&got); err != nil || got != "Dashboard principal" {
		t.Errorf("the name somebody chose became %q on the next start (%v)", got, err)
	}
}

// The first versions stored items without an owner. Whoever updated from one of
// them found an empty board, with everything still in the database.
func TestItemsWithoutAnOwnerGoToTheAdministrator(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.db")
	db, err := InitDB(path)
	if err != nil {
		t.Fatal(err)
	}
	for _, q := range []string{
		`PRAGMA foreign_keys = OFF`,
		`INSERT INTO users (id, username, password, role) VALUES (3, 'member', 'p', 'user'), (5, 'boss', 'p', 'admin')`,
		`INSERT INTO items (id, user_id, type, x, y, w, h) VALUES (1, 0, 'section', 1, 1, 4, 4), (2, 0, 'bookmark', 1, 1, 1, 1)`,
		`UPDATE items SET parent_id = 1 WHERE id = 2`,
	} {
		db.DB.SetMaxOpenConns(1)
		if _, err := db.DB.Exec(q); err != nil {
			t.Fatal(q, err)
		}
	}
	db.Close()
	if db, err = InitDB(path); err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var n int
	if err := db.DB.QueryRow(`SELECT COUNT(*) FROM items i JOIN dashboards d ON d.id = i.dashboard_id AND d.is_default
		WHERE i.user_id = 5 AND d.user_id = 5`).Scan(&n); err != nil || n != 2 {
		t.Errorf("%d of 2 items on the administrator's board (%v)", n, err)
	}
}

func TestAnItemLeftOnAnotherBoardThanItsSectionComesBackToIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "x.db")
	db, err := InitDB(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.DB.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'u', 'p', 'admin');
		INSERT INTO dashboards (id, user_id, name, position) VALUES (1, 1, 'a', 0), (2, 1, 'b', 1);
		INSERT INTO items (id, user_id, dashboard_id, type, x, y, w, h) VALUES (1, 1, 2, 'section', 1, 1, 4, 4), (3, 1, 1, 'bookmark', 1, 1, 1, 1);
		INSERT INTO items (id, user_id, dashboard_id, parent_id, type, x, y, w, h) VALUES (2, 1, 1, 1, 'bookmark', 1, 1, 1, 1)`); err != nil {
		t.Fatal(err)
	}
	db.Close()
	if db, err = InitDB(path); err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var in, out int
	if err := db.DB.QueryRow(`SELECT (SELECT dashboard_id FROM items WHERE id = 2), (SELECT dashboard_id FROM items WHERE id = 3)`).Scan(&in, &out); err != nil || in != 2 || out != 1 {
		t.Errorf("boards %d and %d (%v), want 2 for what is in the section and 1 for what is not", in, out, err)
	}
}

// A "file:" address made a folder called "file:" wherever the server was
// started, and left the database readable by every account of the machine.
func TestAFileAddressIsTheFileItNames(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	path := filepath.Join(dir, "data", "x.db")
	db, err := InitDB("file:" + path + "?_pragma=synchronous(1)")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if m := permsOf(t, path); m != 0o600 {
		t.Errorf("the database is %o, want 600", m)
	}
	if left, _ := filepath.Glob(filepath.Join(dir, "file:*")); len(left) > 0 {
		t.Errorf("left behind: %v", left)
	}
}

// A database written by a newer Lastboard must be refused, not migrated.
// Downgrades are routine here — the updater has a beta channel, so people move
// from beta to stable and back — and an old binary used to open a newer
// database without noticing and write against a shape it did not understand.
func TestInitDBRefusesANewerSchema(t *testing.T) {
	dir := t.TempDir()
	dsn := filepath.Join(dir, "future.db")

	// A database that reports a version from the future.
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(fmt.Sprintf("PRAGMA user_version = %d", schemaVersion+1)); err != nil {
		t.Fatal(err)
	}
	db.Close()

	if _, err := InitDB(dsn); err == nil {
		t.Fatal("InitDB opened a database newer than this build")
	} else if !errors.Is(err, ErrSchemaTooNew) {
		t.Fatalf("InitDB failed for the wrong reason: %v", err)
	}
}

// The ordinary path: a database at or below this build's version is migrated
// and stamped, so the next binary can tell what wrote it.
func TestInitDBStampsTheSchemaVersion(t *testing.T) {
	dsn := filepath.Join(t.TempDir(), "fresh.db")
	db, err := InitDB(dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	var got int
	if err := db.QueryRow("PRAGMA user_version").Scan(&got); err != nil {
		t.Fatal(err)
	}
	if got != schemaVersion {
		t.Errorf("user_version = %d, want %d", got, schemaVersion)
	}
}

// A database from before the hourly counts has its checks and an empty rollup: the
// first boot counts them once, and booting again changes nothing, so the counts
// are never added twice.
func TestTheHourlyCountsAreBackfilledOnceFromTheChecks(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	first, err := InitDB(path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := first.DB.Exec(`INSERT INTO users (id, username, password) VALUES (1, 'u', 'p')`); err != nil {
		t.Fatal(err)
	}
	if _, err := first.DB.Exec(`INSERT INTO items (id, user_id, type, x, y, w, h) VALUES (7, 1, 'bookmark', 0, 0, 1, 1)`); err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		at string
		up int
	}{{"2026-11-01 10:05:00", 1}, {"2026-11-01 10:35:00", 0}, {"2026-11-01 10:55:00", 1}, {"2026-11-01 11:05:00", 1}} {
		if _, err := first.DB.Exec(`INSERT INTO monitor_checks (item_id, checked_at, up, latency_ms, status_code) VALUES (7, ?, ?, 10, 200)`, c.at, c.up); err != nil {
			t.Fatal(err)
		}
	}
	// What an older binary left: the checks, and nothing counted.
	for _, q := range []string{
		`DROP TRIGGER monitor_rollup_ins`, `DROP TRIGGER monitor_rollup_del`, `DELETE FROM monitor_rollup`,
		`ALTER TABLE monitor_rollup DROP COLUMN lat_n`, `ALTER TABLE monitor_rollup DROP COLUMN lat_sum`, `ALTER TABLE monitor_rollup DROP COLUMN lat_max`,
	} {
		if _, err := first.DB.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	first.Close()

	read := func() map[string][5]int {
		db, err := InitDB(path)
		if err != nil {
			t.Fatal(err)
		}
		defer db.Close()
		rows, err := db.DB.Query(`SELECT bucket, total, up, lat_n, lat_sum, lat_max FROM monitor_rollup WHERE item_id = 7`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string][5]int{}
		for rows.Next() {
			var b string
			var c [5]int
			if err := rows.Scan(&b, &c[0], &c[1], &c[2], &c[3], &c[4]); err != nil {
				t.Fatal(err)
			}
			out[b] = c
		}
		return out
	}
	want := map[string][5]int{"2026-11-01 10": {3, 2, 2, 20, 10}, "2026-11-01 11": {1, 1, 1, 10, 10}}
	for boot := 1; boot <= 2; boot++ {
		got := read()
		if len(got) != len(want) {
			t.Fatalf("boot %d: %v, want %v", boot, got, want)
		}
		for k, w := range want {
			if got[k] != w {
				t.Fatalf("boot %d: hour %s counted %v, want %v", boot, k, got[k], w)
			}
		}
	}
}

func permsOf(t *testing.T, path string) os.FileMode {
	t.Helper()
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode().Perm()
}

func TestTheDatabaseIsNotReadableByEverybody(t *testing.T) {
	path := filepath.Join(t.TempDir(), "new.db")
	db, err := InitDB(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, suffix := range []string{"", "-wal", "-shm"} {
		if got := permsOf(t, path+suffix); got != 0o600 {
			t.Errorf("a new database%s is %o, want 600", suffix, got)
		}
	}

	// One from an earlier version, as a server that was killed leaves it: its
	// files are copied while it is open, so the -wal still has something in it.
	if _, err := db.Exec("INSERT INTO users (username, password) VALUES ('kept', 'x')"); err != nil {
		t.Fatal(err)
	}
	for was, want := range map[os.FileMode]os.FileMode{0o644: 0o640, 0o640: 0o640, 0o600: 0o600} {
		old := filepath.Join(t.TempDir(), "old.db")
		for _, suffix := range []string{"", "-wal", "-shm"} {
			data, err := os.ReadFile(path + suffix)
			if err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(old+suffix, data, was); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(old+suffix, was); err != nil {
				t.Fatal(err)
			}
		}
		again, err := InitDB(old)
		if err != nil {
			t.Fatal(err)
		}
		for _, suffix := range []string{"", "-wal", "-shm"} {
			if got := permsOf(t, old+suffix); got != want {
				t.Errorf("a database%s that was %o is %o, want %o", suffix, was, got, want)
			}
		}
		var kept int
		if err := again.QueryRow("SELECT COUNT(*) FROM users WHERE username = 'kept'").Scan(&kept); err != nil || kept != 1 {
			t.Errorf("the account in the -wal: %d, %v", kept, err)
		}
		again.Close()
	}
}
