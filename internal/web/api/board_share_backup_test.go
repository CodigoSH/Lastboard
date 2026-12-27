package api_test

import (
	"io"
	"net/http"
	"testing"
)

// A restore gives every board, item and account another id: what was hidden from
// somebody has to come back hidden from them, on the item it was.
func TestASharedBoardComesBackFromABackupAsItWas(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()
	createUser(t, db, "boss", "correcthorse", "admin")
	createUser(t, db, "ana", "correcthorse", "user")
	for _, q := range []string{
		`INSERT INTO dashboards (id, user_id, name, position) SELECT 70, id, 'Family', 3 FROM users WHERE username = 'boss'`,
		`INSERT INTO items (id, user_id, dashboard_id, type, x, y, w, h, content) SELECT 81, id, 70, 'bookmark', 1, 1, 1, 1, '{"label":"hidden"}' FROM users WHERE username = 'boss'`,
		`INSERT INTO items (id, user_id, dashboard_id, type, x, y, w, h, content) SELECT 82, id, 70, 'widget', 1, 2, 1, 1, '{"widgetId":"docker","label":"shown"}' FROM users WHERE username = 'boss'`,
		`INSERT INTO board_shares SELECT 70, id, 1, 4, 1 FROM users WHERE username = 'ana'`,
		`INSERT INTO board_share_items SELECT id, 81, 0 FROM users WHERE username = 'ana'`,
		`INSERT INTO board_share_items SELECT id, 82, 1 FROM users WHERE username = 'ana'`,
		`INSERT INTO board_share_known VALUES (82, '{"h1":["web"]}')`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	state := func() (s string) {
		t.Helper()
		if err := db.QueryRow(`SELECT
			(SELECT d.name || '|' || u.username || s.active || s.position || s.start FROM board_shares s
				JOIN dashboards d ON d.id = s.dashboard_id JOIN users u ON u.id = s.user_id) || ' ' ||
			(SELECT group_concat(json_extract(i.content, '$.label') || c.visible || u.username) FROM board_share_items c
				JOIN items i ON i.id = c.item_id JOIN users u ON u.id = c.user_id) || ' ' ||
			(SELECT json_extract(i.content, '$.label') || k.known FROM board_share_known k JOIN items i ON i.id = k.item_id)`).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	before := state()

	cookie := loginAndGetCookie(t, server, "boss", "correcthorse")
	req := backupRequest(server.URL, "correcthorse", "")
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	restoreBytes(t, server.URL, cookie, "correcthorse", raw)

	if after := state(); after != before {
		t.Errorf("before %s\nafter  %s", before, after)
	}
	var id int
	if db.QueryRow(`SELECT dashboard_id FROM board_shares`).Scan(&id); id == 70 {
		t.Error("the board kept its id: this test proves nothing")
	}
}
