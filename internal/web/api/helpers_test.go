package api

import (
	"database/sql"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"golang.org/x/crypto/bcrypt"
)

func setupHelpersDB(t *testing.T) (*sql.DB, func()) {
	t.Helper()
	db, err := database.InitDB(":memory:")
	if err != nil {
		t.Fatalf("InitDB: %v", err)
	}
	return db.DB, func() { db.Close() }
}

func insertUser(t *testing.T, db *sql.DB, username, role string) int {
	t.Helper()
	hash, _ := bcrypt.GenerateFromPassword([]byte("password"), bcrypt.MinCost)
	res, err := db.Exec("INSERT INTO users (username, password, role) VALUES (?, ?, ?)", username, string(hash), role)
	if err != nil {
		t.Fatalf("insert user %s: %v", username, err)
	}
	id, _ := res.LastInsertId()
	return int(id)
}

// TestIsFirstAdmin verifies that only the admin with the lowest ID returns true.
func TestIsFirstAdmin(t *testing.T) {
	db, cleanup := setupHelpersDB(t)
	defer cleanup()

	adminID := insertUser(t, db, "admin", "admin")
	userID := insertUser(t, db, "regular", "user")
	secondAdminID := insertUser(t, db, "admin2", "admin")

	tests := []struct {
		name   string
		userID int
		want   bool
	}{
		{"first admin is true", adminID, true},
		{"regular user is false", userID, false},
		{"second admin is false", secondAdminID, false},
		{"non-existent id is false", 9999, false},
		{"zero id is false", 0, false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := isFirstAdmin(db, tt.userID); got != tt.want {
				t.Errorf("isFirstAdmin(%d) = %v, want %v", tt.userID, got, tt.want)
			}
		})
	}
}

// TestIsFirstAdmin_EmptyDB verifies behaviour when no admin exists.
func TestIsFirstAdmin_EmptyDB(t *testing.T) {
	db, cleanup := setupHelpersDB(t)
	defer cleanup()

	insertUser(t, db, "onlyuser", "user")

	if isFirstAdmin(db, 1) {
		t.Error("isFirstAdmin should be false when no admin role exists")
	}
}

// TestSeedDefaultItems verifies that seeding creates items without error
// and that parent-child relationships are valid (no orphan bookmarks).
func TestSeedDefaultItems(t *testing.T) {
	db, cleanup := setupHelpersDB(t)
	defer cleanup()

	userID := insertUser(t, db, "seeduser", "user")

	tx, err := db.Begin()
	if err != nil {
		t.Fatalf("begin tx: %v", err)
	}
	if err := SeedDefaultItems(tx, userID, true, nil, "en"); err != nil {
		tx.Rollback()
		t.Fatalf("SeedDefaultItems: %v", err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatalf("commit: %v", err)
	}

	// At least some items must exist
	var total int
	db.QueryRow("SELECT COUNT(*) FROM items WHERE user_id = ?", userID).Scan(&total)
	if total == 0 {
		t.Error("SeedDefaultItems created no items")
	}

	// All child bookmarks must reference a valid parent
	var orphans int
	db.QueryRow(`
		SELECT COUNT(*) FROM items
		WHERE user_id = ? AND parent_id IS NOT NULL
		  AND parent_id NOT IN (SELECT id FROM items WHERE user_id = ?)
	`, userID, userID).Scan(&orphans)
	if orphans > 0 {
		t.Errorf("SeedDefaultItems created %d orphan bookmarks (invalid parent_id)", orphans)
	}

	// Every bookmark must carry its URL inside the content JSON — the frontend
	// reads it from there, so a bookmark without it renders as a dead link.
	var linkless int
	db.QueryRow(`
		SELECT COUNT(*) FROM items
		WHERE user_id = ? AND type = 'bookmark'
		  AND json_extract(content, '$.url') IS NULL
	`, userID).Scan(&linkless)
	if linkless > 0 {
		t.Errorf("%d seeded bookmarks have no url in their content", linkless)
	}

	// Widget sizes must match the registry defaults (web/src/widgets/registry.ts).
	for _, tc := range []struct {
		widgetID string
		w, h     int
	}{
		{"telemetry", 3, 1},
		{"clock", 2, 1},
		{"weather", 3, 2},
	} {
		var count int
		db.QueryRow(`
			SELECT COUNT(*) FROM items
			WHERE user_id = ? AND type = 'widget'
			  AND json_extract(content, '$.widgetId') = ?
			  AND w = ? AND h = ?
		`, userID, tc.widgetID, tc.w, tc.h).Scan(&count)
		if count != 1 {
			t.Errorf("expected one %s widget sized %dx%d, found %d", tc.widgetID, tc.w, tc.h, count)
		}
	}
}

// TestSeedDefaultItems_Idempotent verifies seeding can be called twice
// (e.g. in separate transactions) without DB errors.
func TestSeedDefaultItems_Idempotent(t *testing.T) {
	db, cleanup := setupHelpersDB(t)
	defer cleanup()

	userID := insertUser(t, db, "seeduser2", "user")

	for i := 0; i < 2; i++ {
		tx, _ := db.Begin()
		if err := SeedDefaultItems(tx, userID, true, nil, "en"); err != nil {
			tx.Rollback()
			t.Fatalf("SeedDefaultItems call %d: %v", i+1, err)
		}
		tx.Commit()
	}
}
