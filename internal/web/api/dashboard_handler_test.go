package api_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

func setupDashServer(t *testing.T) (*httptest.Server, *database.DB, func()) {
	t.Helper()

	tmp, err := os.CreateTemp("", "lastboard_dash_test_*.db")
	if err != nil {
		t.Fatalf("temp file: %v", err)
	}
	tmp.Close()

	db, err := database.InitDB(tmp.Name())
	if err != nil {
		t.Fatalf("InitDB: %v", err)
	}

	mux := http.NewServeMux()
	protect := middleware.AuthRequired(db.DB, testSecret)

	authHandler := api.NewAuthHandler(db.DB, testSecret)
	dashHandler := api.NewDashboardHandler(db.DB)

	mux.Handle("POST /api/login", http.HandlerFunc(authHandler.Login))
	mux.Handle("GET /api/dashboard", protect(http.HandlerFunc(dashHandler.GetDashboard)))
	mux.Handle("POST /api/dashboard/item", protect(http.HandlerFunc(dashHandler.CreateItem)))
	mux.Handle("PATCH /api/dashboard/item/{id}/move", protect(http.HandlerFunc(dashHandler.MoveItem)))
	mux.Handle("PATCH /api/dashboard/item/", protect(http.HandlerFunc(dashHandler.UpdateItem)))
	mux.Handle("DELETE /api/dashboard/item/", protect(http.HandlerFunc(dashHandler.DeleteItem)))

	server := httptest.NewServer(mux)
	cleanup := func() {
		server.Close()
		db.Close()
		os.Remove(tmp.Name())
	}
	return server, db, cleanup
}

// ── GetDashboard ──────────────────────────────────────────────────────────────

func TestGetDashboard_EmptyForNewUser(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")

	req, _ := http.NewRequest("GET", server.URL+"/api/dashboard", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}
	var items []interface{}
	json.NewDecoder(resp.Body).Decode(&items)
	if len(items) != 0 {
		t.Errorf("expected empty dashboard, got %d items", len(items))
	}
}

func TestGetDashboard_UserIsolation(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	createUser(t, db.DB, "bob", "password", "user")

	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, '{}')`, aliceID)

	// Bob should see empty dashboard
	s := doLogin(t, server.URL, "bob", "password")
	req, _ := http.NewRequest("GET", server.URL+"/api/dashboard", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	var items []interface{}
	json.NewDecoder(resp.Body).Decode(&items)
	if len(items) != 0 {
		t.Errorf("bob sees alice's items: got %d items", len(items))
	}
}

// ── CreateItem ────────────────────────────────────────────────────────────────

func TestCreateItem_Bookmark(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")

	body := `{"type":"bookmark","x":1,"y":1,"w":1,"h":1,"content":"{\"label\":\"Test\"}","url":"https://example.com"}`
	req, _ := http.NewRequest("POST", server.URL+"/api/dashboard/item", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	var count int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE user_id=? AND type='bookmark'", aliceID).Scan(&count)
	if count != 1 {
		t.Errorf("expected 1 bookmark in DB, got %d", count)
	}
}

func TestCreateItem_Widget(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")

	body := `{"type":"widget","x":1,"y":1,"w":2,"h":2,"content":"{\"widgetId\":\"clock\"}"}`
	req, _ := http.NewRequest("POST", server.URL+"/api/dashboard/item", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}
}

func TestCreateItem_ReturnsNewID(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")

	body := `{"type":"bookmark","x":1,"y":1,"w":1,"h":1,"content":"{\"label\":\"X\"}","url":"https://x.com"}`
	req, _ := http.NewRequest("POST", server.URL+"/api/dashboard/item", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	var result map[string]interface{}
	json.NewDecoder(resp.Body).Decode(&result)
	if result["id"] == nil {
		t.Error("response should contain the new item ID")
	}
}

// ── UpdateItem ────────────────────────────────────────────────────────────────

func TestUpdateItem_Position(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)

	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")

	body := `{"x":5,"y":5,"w":2,"h":2}`
	req, _ := http.NewRequest("PATCH", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var x, y int
	db.DB.QueryRow("SELECT x, y FROM items WHERE id=?", itemID).Scan(&x, &y)
	if x != 5 || y != 5 {
		t.Errorf("position not updated: x=%d y=%d, want 5 5", x, y)
	}
}

func TestUpdateItem_OtherUserCannotUpdate(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	createUser(t, db.DB, "bob", "password", "user")

	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()

	s := doLogin(t, server.URL, "bob", "password")

	body := `{"x":9,"y":9,"w":1,"h":1}`
	req, _ := http.NewRequest("PATCH", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	// Should not find the item (it belongs to alice)
	if resp.StatusCode == http.StatusOK {
		t.Error("bob should not be able to update alice's item")
	}
}

func TestUpdateItem_MoveToOwnDashboard(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)

	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 1, 1, 1, 1, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()

	dres, _ := db.DB.Exec(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, 'Media', 1, 0)`, aliceID)
	dashID, _ := dres.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")

	body := fmt.Sprintf(`{"dashboard_id":%d,"x":1,"y":1}`, dashID)
	req, _ := http.NewRequest("PATCH", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var got int64
	db.DB.QueryRow("SELECT dashboard_id FROM items WHERE id=?", itemID).Scan(&got)
	if got != dashID {
		t.Errorf("dashboard_id not updated: got %d, want %d", got, dashID)
	}
}

func TestUpdateItem_CannotMoveToOthersDashboard(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	createUser(t, db.DB, "bob", "password", "user")

	var aliceID, bobID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	db.DB.QueryRow("SELECT id FROM users WHERE username='bob'").Scan(&bobID)

	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 1, 1, 1, 1, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()

	// A dashboard that belongs to bob, not alice.
	dres, _ := db.DB.Exec(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, 'Bob', 1, 0)`, bobID)
	bobDashID, _ := dres.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")

	body := fmt.Sprintf(`{"dashboard_id":%d}`, bobDashID)
	req, _ := http.NewRequest("PATCH", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusOK {
		t.Error("alice should not be able to move her item to bob's dashboard")
	}

	// The item must stay on its original board (dashboard_id unchanged / NULL).
	var stillNull int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id=? AND dashboard_id IS NULL", itemID).Scan(&stillNull)
	if stillNull != 1 {
		t.Errorf("dashboard_id should be unchanged (NULL), COUNT=%d", stillNull)
	}
}

func TestMoveItem_SectionCarriesChildren(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)

	sres, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'section', 1, 1, 4, 4, '{}')`, aliceID)
	sectionID, _ := sres.LastInsertId()
	cres, _ := db.DB.Exec(`INSERT INTO items (user_id, type, parent_id, x, y, w, h, content) VALUES (?, 'bookmark', ?, 1, 1, 1, 1, '{}')`, aliceID, sectionID)
	childID, _ := cres.LastInsertId()

	dres, _ := db.DB.Exec(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, 'Media', 1, 0)`, aliceID)
	dashID, _ := dres.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")

	body := fmt.Sprintf(`{"dashboard_id":%d,"x":1,"y":1}`, dashID)
	req, _ := http.NewRequest("PATCH", fmt.Sprintf("%s/api/dashboard/item/%d/move", server.URL, sectionID), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var sectionDash, childDash int64
	db.DB.QueryRow("SELECT dashboard_id FROM items WHERE id=?", sectionID).Scan(&sectionDash)
	db.DB.QueryRow("SELECT dashboard_id FROM items WHERE id=?", childID).Scan(&childDash)
	if sectionDash != dashID || childDash != dashID {
		t.Errorf("subtree not fully moved: section=%d child=%d, want %d", sectionDash, childDash, dashID)
	}

	// The child must still belong to its section after the move.
	var childParent int64
	db.DB.QueryRow("SELECT parent_id FROM items WHERE id=?", childID).Scan(&childParent)
	if childParent != sectionID {
		t.Errorf("child detached from section: parent_id=%d, want %d", childParent, sectionID)
	}
}

func TestMoveItem_RejectsForeignDashboard(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	createUser(t, db.DB, "bob", "password", "user")

	var aliceID, bobID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	db.DB.QueryRow("SELECT id FROM users WHERE username='bob'").Scan(&bobID)

	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'section', 1, 1, 2, 2, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()
	dres, _ := db.DB.Exec(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, 'Bob', 1, 0)`, bobID)
	bobDashID, _ := dres.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")

	body := fmt.Sprintf(`{"dashboard_id":%d,"x":1,"y":1}`, bobDashID)
	req, _ := http.NewRequest("PATCH", fmt.Sprintf("%s/api/dashboard/item/%d/move", server.URL, itemID), strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusOK {
		t.Error("alice should not move an item to bob's dashboard")
	}
}

// An item is never placed off the board, nor made to hang from itself or from
// something inside it.
func TestAnItemStaysOnTheBoard(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "user")
	var alice int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&alice)
	add := func(kind string, parent any) int64 {
		res, err := db.DB.Exec(`INSERT INTO items (user_id, type, parent_id, x, y, w, h, content) VALUES (?, ?, ?, 1, 1, 2, 2, '{}')`, alice, kind, parent)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	outer := add("section", nil)
	inner := add("section", outer)
	other := add("section", nil)
	res, _ := db.DB.Exec(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, 'Media', 1, 0)`, alice)
	board, _ := res.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")
	for _, c := range []struct {
		name, path, body string
		want             int
	}{
		{"moved past the last row", fmt.Sprintf("%d/move", outer), fmt.Sprintf(`{"dashboard_id":%d,"x":1,"y":101}`, board), 400},
		{"moved past the last column", fmt.Sprintf("%d/move", outer), fmt.Sprintf(`{"dashboard_id":%d,"x":101,"y":1}`, board), 400},
		{"moved to the last row", fmt.Sprintf("%d/move", other), fmt.Sprintf(`{"dashboard_id":%d,"x":1,"y":100}`, board), 200},
		{"inside itself", fmt.Sprint(outer), fmt.Sprintf(`{"parent_id":%d}`, outer), 400},
		{"inside its own child", fmt.Sprint(outer), fmt.Sprintf(`{"parent_id":%d}`, inner), 400},
		{"inside another section", fmt.Sprint(inner), fmt.Sprintf(`{"parent_id":%d}`, other), 200},
	} {
		req, _ := http.NewRequest("PATCH", server.URL+"/api/dashboard/item/"+c.path, strings.NewReader(c.body))
		req.Header.Set("Content-Type", "application/json")
		s.attach(req)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != c.want {
			t.Errorf("%s = %d, want %d", c.name, resp.StatusCode, c.want)
		}
	}
}

// ── DeleteItem ────────────────────────────────────────────────────────────────

func TestDeleteItem_Success(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()

	s := doLogin(t, server.URL, "alice", "password")

	req, _ := http.NewRequest("DELETE", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var count int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id=?", itemID).Scan(&count)
	if count != 0 {
		t.Error("item was not deleted")
	}
}

// A section owns what is inside it: deleting the section takes its bookmarks with
// it, and nothing else on the board, so no bookmark is left behind pointing at a
// parent that no longer exists.
func TestDeleteItem_SectionTakesItsChildren(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	insert := func(typ string, parent any, x int) int64 {
		res, err := db.DB.Exec(`INSERT INTO items (user_id, parent_id, type, x, y, w, h, content) VALUES (?, ?, ?, ?, 1, 1, 1, '{}')`, aliceID, parent, typ, x)
		if err != nil {
			t.Fatalf("insert: %v", err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	doomed := insert("section", nil, 1)
	insert("bookmark", doomed, 1)
	insert("bookmark", doomed, 2)
	other := insert("section", nil, 5)
	kept := insert("bookmark", other, 1)
	loose := insert("bookmark", nil, 9)

	s := doLogin(t, server.URL, "alice", "password")
	req, _ := http.NewRequest("DELETE", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, doomed), nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", resp.StatusCode)
	}

	var inside, orphans, left int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE parent_id=?", doomed).Scan(&inside)
	db.DB.QueryRow("SELECT COUNT(*) FROM items c WHERE c.parent_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM items p WHERE p.id=c.parent_id)").Scan(&orphans)
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id IN (?, ?, ?)", other, kept, loose).Scan(&left)
	if inside != 0 || orphans != 0 {
		t.Errorf("the section's bookmarks were left behind: %d inside, %d orphans", inside, orphans)
	}
	if left != 3 {
		t.Errorf("something outside the section was deleted too: %d of 3 survive", left)
	}
}

// "Only the section": the section goes, and what was inside stays on the board in the
// cells it was drawn on. A child's place is relative to its section (1,1 is the
// section's top-left cell), so it takes the section's own place plus that offset.
func TestDeleteItem_OnlyTheSectionKeepsItsChildrenWhereTheyAre(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	createUser(t, db.DB, "bob", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	insert := func(typ string, parent any, x, y, w, h int) int64 {
		res, err := db.DB.Exec(`INSERT INTO items (user_id, parent_id, type, x, y, w, h, content) VALUES (?, ?, ?, ?, ?, ?, ?, '{}')`, aliceID, parent, typ, x, y, w, h)
		if err != nil {
			t.Fatalf("insert: %v", err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	section := insert("section", nil, 3, 4, 4, 2)
	a := insert("bookmark", section, 1, 1, 1, 1)
	b := insert("bookmark", section, 2, 1, 1, 1)
	c := insert("bookmark", section, 1, 2, 1, 1)
	// A widget can sit in a section too, and keeps its own size.
	wdg := insert("widget", section, 3, 1, 2, 2)
	other := insert("section", nil, 9, 4, 4, 2)
	kept := insert("bookmark", other, 1, 1, 1, 1)

	del := func(user string, id int64) int {
		s := doLogin(t, server.URL, user, "password")
		req, _ := http.NewRequest("DELETE", fmt.Sprintf("%s/api/dashboard/item/%d?keep_children=1", server.URL, id), nil)
		s.attach(req)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("request failed: %v", err)
		}
		defer resp.Body.Close()
		return resp.StatusCode
	}

	// Another account cannot reach it, and nothing moves.
	del("bob", section)
	var still int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id=? OR parent_id=?", section, section).Scan(&still)
	if still != 5 {
		t.Fatalf("another account changed the section: %d of 5 remain", still)
	}

	if code := del("alice", section); code != http.StatusOK {
		t.Fatalf("expected 200, got %d", code)
	}
	var gone int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id=?", section).Scan(&gone)
	if gone != 0 {
		t.Error("the section is still there")
	}
	want := map[int64][2]int{a: {3, 4}, b: {4, 4}, c: {3, 5}, wdg: {5, 4}}
	for id, xy := range want {
		var parent sql.NullInt64
		var x, y int
		if err := db.DB.QueryRow("SELECT parent_id, x, y FROM items WHERE id=?", id).Scan(&parent, &x, &y); err != nil {
			t.Fatalf("a bookmark of the section is gone: %v", err)
		}
		if parent.Valid || x != xy[0] || y != xy[1] {
			t.Errorf("bookmark %d: parent=%v at (%d,%d), want no parent at (%d,%d)", id, parent, x, y, xy[0], xy[1])
		}
	}
	var ww, wh int
	db.DB.QueryRow("SELECT w, h FROM items WHERE id=?", wdg).Scan(&ww, &wh)
	if ww != 2 || wh != 2 {
		t.Errorf("the widget lost its size: %dx%d, want 2x2", ww, wh)
	}
	// What was in another section is not touched.
	var parent sql.NullInt64
	var kx, ky int
	db.DB.QueryRow("SELECT parent_id, x, y FROM items WHERE id=?", kept).Scan(&parent, &kx, &ky)
	if !parent.Valid || parent.Int64 != other || kx != 1 || ky != 1 {
		t.Errorf("a bookmark of another section was changed: parent=%v at (%d,%d)", parent, kx, ky)
	}

	// A bookmark has no children: the flag just removes it.
	if code := del("alice", kept); code != http.StatusOK {
		t.Fatalf("expected 200, got %d", code)
	}
	var left int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id=?", kept).Scan(&left)
	if left != 0 {
		t.Error("a bookmark deleted with the flag is still there")
	}
}

func TestDeleteItem_OtherUserCannotDelete(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	createUser(t, db.DB, "bob", "password", "user")

	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 1, 1, 1, 1, '{}')`, aliceID)
	itemID, _ := res.LastInsertId()

	s := doLogin(t, server.URL, "bob", "password")

	req, _ := http.NewRequest("DELETE", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer resp.Body.Close()

	// The handler returns 200 even when no row was deleted (user_id mismatch acts as filter).
	// The important invariant is that alice's item survives.
	var count int
	db.DB.QueryRow("SELECT COUNT(*) FROM items WHERE id=?", itemID).Scan(&count)
	if count != 1 {
		t.Error("alice's item was wrongly deleted by bob")
	}
}

// The browser translates what the server answers, so a refused item has to come
// back as a key it can translate. Content that is not valid JSON used to come
// back as the Go parser's own sentence ("invalid character 'o' in literal…").
func TestAnItemRefusedForItsContentAnswersWithATranslationKey(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "user")
	var aliceID int
	db.DB.QueryRow("SELECT id FROM users WHERE username='alice'").Scan(&aliceID)
	res, _ := db.DB.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 1, 1, 1, 1, '{"label":"A"}')`, aliceID)
	itemID, _ := res.LastInsertId()
	s := doLogin(t, server.URL, "alice", "password")

	keyShape := regexp.MustCompile(`^[a-z0-9_]+(\.[a-z0-9_]+)+$`)
	send := func(method, url, body string) (int, string) {
		req, _ := http.NewRequest(method, url, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		s.attach(req)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, strings.TrimSpace(string(raw))
	}

	cases := map[string]struct{ method, url, body string }{
		"a new bookmark whose content is not JSON":     {"POST", server.URL + "/api/dashboard/item", `{"type":"bookmark","x":1,"y":1,"w":1,"h":1,"content":"not json"}`},
		"a new section whose content is not JSON":      {"POST", server.URL + "/api/dashboard/item", `{"type":"section","x":1,"y":1,"w":1,"h":1,"content":"{oops"}`},
		"an edited bookmark whose content is not JSON": {"PATCH", fmt.Sprintf("%s/api/dashboard/item/%d", server.URL, itemID), `{"content":"not json"}`},
	}
	for name, c := range cases {
		code, body := send(c.method, c.url, c.body)
		if code != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400", name, code)
		}
		if !keyShape.MatchString(body) {
			t.Errorf("%s: answered %q, which the interface cannot translate", name, body)
		}
	}
}

// together sends n requests at the same moment and counts the answers.
func together(t *testing.T, s *userSession, url string, n int, body string) map[int]int {
	t.Helper()
	start, codes := make(chan struct{}), make(chan int, n)
	for range n {
		go func() {
			req, _ := http.NewRequest("POST", url, strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			s.attach(req)
			<-start
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				codes <- 0
				return
			}
			resp.Body.Close()
			codes <- resp.StatusCode
		}()
	}
	close(start)
	got := map[int]int{}
	for range n {
		got[<-codes]++
	}
	return got
}

func TestItemsCreatedTogetherDoNotPassTheLimit(t *testing.T) {
	t.Setenv("MAX_ITEMS_PER_USER", "3")
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")

	for round := range 6 {
		if _, err := db.Exec("DELETE FROM items"); err != nil {
			t.Fatal(err)
		}
		got := together(t, s, server.URL+"/api/dashboard/item", 30, `{"type":"bookmark","x":1,"y":1,"w":1,"h":1,"content":"{\"label\":\"a\"}"}`)
		var items int
		if err := db.QueryRow("SELECT COUNT(*) FROM items").Scan(&items); err != nil {
			t.Fatal(err)
		}
		if items != 3 {
			t.Fatalf("round %d: %d items with a limit of 3; answers %v", round, items, got)
		}
	}
}

// An item stored on no board counts towards the limit and is drawn by no page.
func TestAnItemThatNamesNoBoardGoesOnOne(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")
	owner := userID(t, db.DB, "alice")
	addBoard(t, db.DB, owner, "Second", 1)
	var second, main int
	if err := db.QueryRow("SELECT id FROM dashboards WHERE user_id = ? AND name = 'Second'", owner).Scan(&second); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("UPDATE dashboards SET is_default = 0 WHERE user_id = ?", owner); err != nil {
		t.Fatal(err)
	}
	res, err := db.Exec("INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, 'Main', 0, 1)", owner)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	main = int(id)
	res, err = db.Exec(`INSERT INTO items (user_id, dashboard_id, type, x, y, w, h, content) VALUES (?, ?, 'section', 1, 1, 6, 4, '{}')`, owner, second)
	if err != nil {
		t.Fatal(err)
	}
	section, _ := res.LastInsertId()

	for name, tc := range map[string]struct {
		extra string
		want  int
	}{
		"on its own":   {``, main},
		"in a section": {fmt.Sprintf(`,"parent_id":%d`, section), second},
	} {
		if got := together(t, s, server.URL+"/api/dashboard/item", 1,
			`{"type":"bookmark","x":1,"y":1,"w":1,"h":1,"content":"{\"label\":\"a\"}"`+tc.extra+`}`); got[200]+got[201] != 1 {
			t.Fatalf("%s: answered %v", name, got)
		}
		var on sql.NullInt64
		if err := db.QueryRow("SELECT dashboard_id FROM items ORDER BY id DESC LIMIT 1").Scan(&on); err != nil || int(on.Int64) != tc.want {
			t.Errorf("%s: on board %v (%v), want %d", name, on, err, tc.want)
		}
	}
}

// Another tab may have moved a section to another board. What is put in it goes
// where the section is, and a section takes what is in it wherever it is sent:
// left on the other board nothing drew it, and deleting that board deleted it.
func TestWhatIsInASectionIsOnTheSectionsBoard(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "ana", "correcthorse", "admin")
	cookie := loginAndGetCookie(t, server, "ana", "correcthorse")
	if _, err := db.Exec(`INSERT INTO dashboards (id, user_id, name, position) VALUES (11, 1, 'a', 0), (12, 1, 'b', 1);
		INSERT INTO items (id, user_id, dashboard_id, type, x, y, w, h, content) VALUES
			(1, 1, 12, 'section', 1, 1, 4, 4, '{}'), (2, 1, 11, 'bookmark', 1, 1, 1, 1, '{}')`); err != nil {
		t.Fatal(err)
	}
	send := func(method, path, body string) {
		t.Helper()
		req, _ := http.NewRequest(method, server.URL+path, strings.NewReader(body))
		req.AddCookie(cookie)
		req.AddCookie(&http.Cookie{Name: "csrf_token", Value: "test-csrf-token"})
		req.Header.Set("X-CSRF-Token", "test-csrf-token")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("%s %s: %d", method, path, resp.StatusCode)
		}
	}
	same := func(when string, board int) {
		t.Helper()
		var in, there int
		if err := db.QueryRow(`SELECT COUNT(*), COALESCE(SUM(dashboard_id = ?), 0) FROM items WHERE id = 1 OR parent_id = 1`, board).Scan(&in, &there); err != nil {
			t.Fatal(err)
		}
		if in < 2 || in != there {
			t.Errorf("%s: %d of %d on board %d", when, there, in, board)
		}
	}
	send("PATCH", "/api/dashboard/item/2", `{"parent_id":1,"x":1,"y":1}`)
	same("put in the section", 12)
	send("POST", "/api/dashboard/item", `{"type":"bookmark","x":2,"y":1,"w":1,"h":1,"parent_id":1,"dashboard_id":11,"url":"https://example.com","content":"{\"label\":\"T\"}"}`)
	same("made in the section", 12)
	send("PATCH", "/api/dashboard/item/1", `{"dashboard_id":11}`)
	same("the section sent to another board", 11)
	send("PATCH", "/api/dashboard/item/2", `{"dashboard_id":12,"clear_parent":true}`)
	var board int
	var parent sql.NullInt64
	if err := db.QueryRow(`SELECT dashboard_id, parent_id FROM items WHERE id = 2`).Scan(&board, &parent); err != nil || board != 12 || parent.Valid {
		t.Errorf("taken out of the section it is on board %d inside %v (%v), want 12 and inside nothing", board, parent, err)
	}
}

func TestANewItemAnswersWithTheDateItWasMade(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "ana", "correcthorse", "admin")
	req, _ := http.NewRequest("POST", server.URL+"/api/dashboard/item", strings.NewReader(`{"type":"bookmark","x":2,"y":1,"w":1,"h":1,"url":"https://example.com","content":"{\"label\":\"T\"}"}`))
	req.AddCookie(loginAndGetCookie(t, server, "ana", "correcthorse"))
	req.AddCookie(&http.Cookie{Name: "csrf_token", Value: "test-csrf-token"})
	req.Header.Set("X-CSRF-Token", "test-csrf-token")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var got struct {
		CreatedAt time.Time `json:"created_at"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&got); err != nil || time.Since(got.CreatedAt).Abs() > time.Minute {
		t.Errorf("made at %v (%v), want now", got.CreatedAt, err)
	}
}

// What kind of thing an item is comes back in every page that draws it.
func TestAnItemIsOneOfTheKindsThereAre(t *testing.T) {
	server, db, cleanup := setupDashServer(t)
	defer cleanup()
	createUser(t, db.DB, "ana", "correcthorse", "admin")
	session := loginAndGetCookie(t, server, "ana", "correcthorse")
	create := func(kind string) int {
		body, _ := json.Marshal(map[string]any{"type": kind, "x": 1, "y": 1, "w": 1, "h": 1, "content": `{"label":"T"}`})
		req, _ := http.NewRequest("POST", server.URL+"/api/dashboard/item", strings.NewReader(string(body)))
		req.AddCookie(session)
		req.AddCookie(&http.Cookie{Name: "csrf_token", Value: "test-csrf-token"})
		req.Header.Set("X-CSRF-Token", "test-csrf-token")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		return resp.StatusCode
	}
	for _, kind := range []string{"", "container", `x" onclick="`} {
		if code := create(kind); code != http.StatusBadRequest {
			t.Errorf("%q answered %d, want 400", kind, code)
		}
	}
	for _, kind := range []string{"bookmark", "section", "widget"} {
		if code := create(kind); code >= 300 {
			t.Errorf("%q answered %d", kind, code)
		}
	}
}
