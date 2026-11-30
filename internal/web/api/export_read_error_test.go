package api_test

import (
	"database/sql"
	"io"
	"net/http"
	"strconv"
	"testing"
)

// breakRow replaces a table with a view that fails with a real SQLite error
// ("integer overflow") when it computes column of the row whose key is value, so
// a read breaks after the rows before it have already come out.
func breakRow(t *testing.T, db *sql.DB, table, columns, column, key, value string) {
	t.Helper()
	for _, q := range []string{
		`ALTER TABLE ` + table + ` RENAME TO ` + table + `_real`,
		`CREATE VIEW ` + table + ` AS SELECT ` + columns + `, CASE WHEN ` + key + ` = ` + value +
			` THEN abs(-9223372036854775807 - 1) ELSE ` + column + ` END AS ` + column + ` FROM ` + table + `_real`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
}

// sortedByIndex lets an ordered read hand out rows as it goes: without an index
// SQLite sorts them all first, and the query fails before the first one.
func sortedByIndex(t *testing.T, db *sql.DB, table, columns string) {
	t.Helper()
	if _, err := db.Exec(`CREATE INDEX test_order_` + table + ` ON ` + table + ` (` + columns + `)`); err != nil {
		t.Fatal(err)
	}
}

// A file that is missing what could not be read looks like a whole one to
// whoever keeps it, so the export fails instead.
func TestAnExportThatCannotReadEverythingFails(t *testing.T) {
	const icon = "/api/icons/abc"
	cases := map[string]func(t *testing.T, db *sql.DB, board2, item2 int){
		"a board": func(t *testing.T, db *sql.DB, board2, _ int) {
			sortedByIndex(t, db, "dashboards", "user_id, position, id")
			breakRow(t, db, "dashboards", "id, user_id, position", "name", "id", strconv.Itoa(board2))
		},
		"a bookmark": func(t *testing.T, db *sql.DB, _, item2 int) {
			breakRow(t, db, "items", "id, user_id, dashboard_id, parent_id, type", "content", "id", strconv.Itoa(item2))
		},
		"an icon": func(t *testing.T, db *sql.DB, _, _ int) {
			breakRow(t, db, "icons", "hash, mime", "data", "hash", "'abc'")
		},
	}
	for name, spoil := range cases {
		t.Run(name, func(t *testing.T) {
			server, db, cleanup := setupExportServer(t)
			defer cleanup()
			createUser(t, db.DB, "alice", "password", "admin")
			alice := userID(t, db.DB, "alice")
			session := doLogin(t, server.URL, "alice", "password")

			first := addBoard(t, db.DB, alice, "Home", 0)
			second := addBoard(t, db.DB, alice, "Work", 1)
			addItem(t, db.DB, alice, first, 0, "bookmark", `{"label":"One","url":"https://one.test","icon":"`+icon+`"}`)
			item := addItem(t, db.DB, alice, second, 0, "bookmark", bookmarkJSON("Two", "https://two.test"))
			if _, err := db.DB.Exec(`INSERT INTO icons (hash, mime, data, size) VALUES ('abc', 'image/png', x'00', 1)`); err != nil {
				t.Fatal(err)
			}
			spoil(t, db.DB, second, item)

			req, _ := http.NewRequest("GET", server.URL+"/api/export/native", nil)
			session.attach(req)
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusInternalServerError {
				body, _ := io.ReadAll(resp.Body)
				t.Fatalf("export = %d, want 500:\n%s", resp.StatusCode, body)
			}
		})
	}
}

// A list cut short would hide a passkey that still signs in, and the options for
// a new one would let the same device make a second.
func TestPasskeysThatCannotAllBeReadAreNotAnsweredInPart(t *testing.T) {
	cases := []struct {
		name, columns, broken, method, path string
	}{
		{"the list", "id, user_id, credential_id, created_at, last_used_at", "name", "GET", "/api/passkeys"},
		{"the options for a new one", "id, user_id, name, created_at, last_used_at", "credential_id", "POST", "/api/passkeys/register/begin"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			server, db := setupPasskeyServer(t)
			createUser(t, db.DB, "alice", "password", "admin")
			alice := userID(t, db.DB, "alice")
			session := doLogin(t, server.URL, "alice", "password")
			var second int64
			for i, id := range []string{"first", "second"} {
				res, err := db.DB.Exec(`INSERT INTO user_passkeys (user_id, credential_id, public_key, alg, name, created_at)
					VALUES (?, ?, x'00', -7, ?, ?)`, alice, id, id, i+1)
				if err != nil {
					t.Fatal(err)
				}
				second, _ = res.LastInsertId()
			}
			sortedByIndex(t, db.DB, "user_passkeys", "user_id, created_at, id")
			breakRow(t, db.DB, "user_passkeys", c.columns, c.broken, "id", strconv.FormatInt(second, 10))

			var body any
			if c.method == "POST" {
				body = map[string]string{"current_password": session.password}
			}
			code, answer, _ := at(t, pkHost, session, c.method, server.URL+c.path, body)
			if code != http.StatusInternalServerError {
				t.Fatalf("%s %s = %d %s, want 500", c.method, c.path, code, answer)
			}
		})
	}
}

// An icon that is simply gone is not a read that failed: the bookmark keeps the
// address it had and everything else is exported.
func TestAnExportWithAnIconThatIsGoneStillExports(t *testing.T) {
	server, db, cleanup := setupExportServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	alice := userID(t, db.DB, "alice")
	session := doLogin(t, server.URL, "alice", "password")
	board := addBoard(t, db.DB, alice, "Home", 0)
	addItem(t, db.DB, alice, board, 0, "bookmark", `{"label":"One","url":"https://one.test","icon":"/api/icons/gone"}`)

	cfg, resp, blob := exportAs(t, server.URL, session)

	if resp.StatusCode != http.StatusOK || len(cfg.Dashboards) != 1 || len(cfg.Dashboards[0].Items) != 1 {
		t.Fatalf("export = %d:\n%s", resp.StatusCode, blob)
	}
}
