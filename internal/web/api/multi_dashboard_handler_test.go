package api_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

/*
Boards, and what deleting one takes with it.

The dangerous half of this handler is not the CRUD: it is that deleting a board
deletes rows, promoting a default rewrites a flag every screen reads, and all
of it is addressed by an id that arrives in the URL. Each test below is one way
those could quietly reach somebody else's account or somebody else's items.
*/

func setupBoardsServer(t *testing.T) (*httptest.Server, *database.DB, func()) {
	t.Helper()

	tmp, err := os.CreateTemp("", "lastboard_boards_test_*.db")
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
	h := api.NewMultiDashboardHandler(db.DB)

	mux.Handle("POST /api/login", http.HandlerFunc(api.NewAuthHandler(db.DB, testSecret).Login))
	mux.Handle("GET /api/dashboards", protect(http.HandlerFunc(h.GetDashboards)))
	mux.Handle("POST /api/dashboards", protect(http.HandlerFunc(h.CreateDashboard)))
	mux.Handle("PUT /api/dashboards/reorder", protect(http.HandlerFunc(h.ReorderDashboards)))
	mux.Handle("POST /api/dashboards/{id}/default", protect(http.HandlerFunc(h.SetDefaultDashboard)))
	mux.Handle("PATCH /api/dashboards/{id}", protect(http.HandlerFunc(h.RenameDashboard)))
	mux.Handle("DELETE /api/dashboards/{id}", protect(http.HandlerFunc(h.DeleteDashboard)))

	server := httptest.NewServer(mux)
	cleanup := func() {
		server.Close()
		db.Close()
		os.Remove(tmp.Name())
	}
	return server, db, cleanup
}

type board struct {
	ID        int       `json:"id"`
	Name      string    `json:"name"`
	Position  int       `json:"position"`
	IsDefault bool      `json:"is_default"`
	CreatedAt time.Time `json:"created_at"`
}

func boardsOf(t *testing.T, serverURL string, s *userSession) []board {
	t.Helper()
	req, _ := http.NewRequest("GET", serverURL+"/api/dashboards", nil)
	s.attach(req)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("list boards: %v", err)
	}
	defer resp.Body.Close()
	var out []board
	json.NewDecoder(resp.Body).Decode(&out)
	return out
}

func boardCall(t *testing.T, method, url string, s *userSession, body string) *http.Response {
	t.Helper()
	var r *http.Request
	if body == "" {
		r, _ = http.NewRequest(method, url, nil)
	} else {
		r, _ = http.NewRequest(method, url, strings.NewReader(body))
		r.Header.Set("Content-Type", "application/json")
	}
	s.attach(r)
	resp, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatalf("%s %s: %v", method, url, err)
	}
	return resp
}

func countItems(t *testing.T, db *sql.DB, boardID int) int {
	t.Helper()
	var n int
	if err := db.QueryRow(`SELECT COUNT(*) FROM items WHERE dashboard_id = ?`, boardID).Scan(&n); err != nil {
		t.Fatalf("count items: %v", err)
	}
	return n
}

// ── The list, and the board a new account gets ────────────────────────────────

func TestAnAccountWithNoBoardsIsGivenOne(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")

	list := boardsOf(t, server.URL, s)
	if len(list) != 1 {
		t.Fatalf("boards = %d, want the one it creates on the spot", len(list))
	}
	if !list[0].IsDefault {
		t.Error("the board it just made is not the default: nothing would open")
	}
	// Written in English on purpose: this used to be Spanish whatever language
	// the install was in.
	if list[0].Name != "Main dashboard" {
		t.Errorf("name = %q", list[0].Name)
	}
}

func TestItemsFromBeforeBoardsExistedAreAdopted(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	alice := userID(t, db.DB, "alice")

	// What an upgrade from a version without boards leaves behind.
	if _, err := db.DB.Exec(
		`INSERT INTO items (user_id, dashboard_id, parent_id, type, x, y, w, h, content) VALUES (?, NULL, NULL, 'bookmark', 1, 1, 1, 1, '{"label":"Plex"}')`,
		alice); err != nil {
		t.Fatalf("insert legacy item: %v", err)
	}

	list := boardsOf(t, server.URL, doLogin(t, server.URL, "alice", "password"))

	if n := countItems(t, db.DB, list[0].ID); n != 1 {
		// An orphan item belongs to no board, so no screen ever draws it: the
		// bookmark is still in the database and gone from the product.
		t.Fatalf("adopted items = %d, want the one that was there before", n)
	}
}

func TestOneAccountNeverSeesAnothersBoards(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	addBoard(t, db.DB, userID(t, db.DB, "bob"), "Bob's", 0)

	for _, b := range boardsOf(t, server.URL, doLogin(t, server.URL, "alice", "password")) {
		if b.Name == "Bob's" {
			t.Fatal("another account's board is in this list")
		}
	}
}

// ── Creating and renaming ─────────────────────────────────────────────────────

func TestANewBoardLandsAtTheEnd(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, s) // the default one

	resp := boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"  Servers  "}`)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("got %d, want 201", resp.StatusCode)
	}
	var created board
	json.NewDecoder(resp.Body).Decode(&created)
	if created.Name != "Servers" {
		t.Errorf("name = %q: the spaces around it were kept", created.Name)
	}
	if created.Position != 1 {
		t.Errorf("position = %d, want it after the board that was there", created.Position)
	}
	if created.CreatedAt.Year() < 2000 {
		t.Errorf("created_at = %v: the answer to creating a board carries its date", created.CreatedAt)
	}
}

func TestABoardNeedsANameAndAReasonableOne(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")

	for _, tc := range []struct{ name, body string }{
		{"empty", `{"name":"   "}`},
		{"too long", `{"name":"` + strings.Repeat("x", 51) + `"}`},
	} {
		resp := boardCall(t, "POST", server.URL+"/api/dashboards", s, tc.body)
		if resp.StatusCode != http.StatusBadRequest {
			t.Errorf("%s: got %d, want 400", tc.name, resp.StatusCode)
		}
		resp.Body.Close()
	}
}

// Two boards with one name look the same in the switcher and in the manager, so
// nobody can tell which one they are about to open or delete. The other account's
// boards do not count, and a board may keep its own name when it is renamed.
func TestTwoBoardsOfOneAccountDoNotShareAName(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	alice := doLogin(t, server.URL, "alice", "password")
	bob := doLogin(t, server.URL, "bob", "password")
	boardsOf(t, server.URL, alice)

	post := func(s *userSession, name string) *http.Response {
		return boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"`+name+`"}`)
	}

	first := post(alice, "Servers")
	var created board
	json.NewDecoder(first.Body).Decode(&created)
	first.Body.Close()
	if first.StatusCode != http.StatusCreated {
		t.Fatalf("first board: got %d, want 201", first.StatusCode)
	}

	for _, name := range []string{"Servers", "  servers ", "SERVERS"} {
		resp := post(alice, name)
		if resp.StatusCode != http.StatusConflict {
			t.Errorf("creating %q again: got %d, want 409", name, resp.StatusCode)
		}
		resp.Body.Close()
	}

	if resp := post(bob, "Servers"); resp.StatusCode != http.StatusCreated {
		t.Errorf("another account's board with the same name: got %d, want 201", resp.StatusCode)
	}

	other := post(alice, "Media")
	var media board
	json.NewDecoder(other.Body).Decode(&media)
	other.Body.Close()

	rename := func(id int, name string) int {
		resp := boardCall(t, "PATCH", fmt.Sprintf("%s/api/dashboards/%d", server.URL, id), alice, `{"name":"`+name+`"}`)
		defer resp.Body.Close()
		return resp.StatusCode
	}
	if got := rename(media.ID, "servers"); got != http.StatusConflict {
		t.Errorf("renaming onto a name in use: got %d, want 409", got)
	}
	if got := rename(created.ID, "SERVERS"); got != http.StatusOK {
		t.Errorf("renaming a board to its own name in another case: got %d, want 200", got)
	}
}

// An account that an older version let have two boards of one name can still save
// one of them under the name it has: that changes nothing, so it is not refused.
// Naming a third board after them still is.
func TestABoardWithASharedNameKeepsItWhenRenamedToItself(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	alice := userID(t, db.DB, "alice")
	first := addBoard(t, db.DB, alice, "Servers", 0)
	addBoard(t, db.DB, alice, "servers", 1) // the older version's duplicate
	other := addBoard(t, db.DB, alice, "Media", 2)
	s := doLogin(t, server.URL, "alice", "password")

	rename := func(id int, name string) int {
		resp := boardCall(t, "PATCH", fmt.Sprintf("%s/api/dashboards/%d", server.URL, id), s, `{"name":"`+name+`"}`)
		defer resp.Body.Close()
		return resp.StatusCode
	}
	if got := rename(first, "Servers"); got != http.StatusOK {
		t.Errorf("saving a board under the name it has: got %d, want 200", got)
	}
	if got := rename(other, "SERVERS"); got != http.StatusConflict {
		t.Errorf("naming another board after them: got %d, want 409", got)
	}
}

func TestNobodyRenamesABoardThatIsNotTheirs(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	bobBoard := addBoard(t, db.DB, userID(t, db.DB, "bob"), "Bob's", 0)

	alice := doLogin(t, server.URL, "alice", "password")
	resp := boardCall(t, "PATCH", fmt.Sprintf("%s/api/dashboards/%d", server.URL, bobBoard), alice, `{"name":"Mine now"}`)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("got %d, want 404", resp.StatusCode)
	}

	var name string
	db.DB.QueryRow(`SELECT name FROM dashboards WHERE id = ?`, bobBoard).Scan(&name)
	if name != "Bob's" {
		t.Errorf("Bob's board is now called %q", name)
	}
}

// ── Deleting, which takes rows with it ────────────────────────────────────────

func TestDeletingABoardTakesItsOwnItemsAndNobodyElses(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	alice, bob := userID(t, db.DB, "alice"), userID(t, db.DB, "bob")

	keep := addBoard(t, db.DB, alice, "Keep", 0)
	drop := addBoard(t, db.DB, alice, "Drop", 1)
	bobBoard := addBoard(t, db.DB, bob, "Bob's", 0)
	addItem(t, db.DB, alice, keep, 0, "bookmark", bookmarkJSON("Kept", "https://a.example"))
	addItem(t, db.DB, alice, drop, 0, "bookmark", bookmarkJSON("Doomed", "https://b.example"))
	addItem(t, db.DB, bob, bobBoard, 0, "bookmark", bookmarkJSON("Bob", "https://c.example"))

	s := doLogin(t, server.URL, "alice", "password")
	resp := boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, drop), s, "")
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("got %d, want 200", resp.StatusCode)
	}

	if n := countItems(t, db.DB, drop); n != 0 {
		t.Errorf("the deleted board left %d items behind, attached to nothing", n)
	}
	if n := countItems(t, db.DB, keep); n != 1 {
		t.Errorf("the other board lost items: %d left", n)
	}
	if n := countItems(t, db.DB, bobBoard); n != 1 {
		t.Errorf("another account lost items: %d left", n)
	}
}

func TestDeletingTheDefaultHandsTheTitleOn(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")

	first := boardsOf(t, server.URL, s)[0] // the default
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Second"}`).Body.Close()

	resp := boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, first.ID), s, "")
	resp.Body.Close()

	list := boardsOf(t, server.URL, s)
	if len(list) != 1 {
		t.Fatalf("boards = %d", len(list))
	}
	if !list[0].IsDefault {
		// With no default, opening the board lands nowhere.
		t.Error("no board is the default any more")
	}
}

func TestTheLastBoardCannotBeDeleted(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	only := boardsOf(t, server.URL, s)[0]

	resp := boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, only.ID), s, "")
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("got %d, want 400: an account with no boards has no interface", resp.StatusCode)
	}
}

func TestNobodyDeletesABoardThatIsNotTheirs(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	bob := userID(t, db.DB, "bob")
	bobBoard := addBoard(t, db.DB, bob, "Bob's", 0)
	addBoard(t, db.DB, bob, "Bob's other", 1) // so the last-board guard is not what refuses
	addItem(t, db.DB, bob, bobBoard, 0, "bookmark", bookmarkJSON("Bob", "https://c.example"))

	alice := doLogin(t, server.URL, "alice", "password")
	resp := boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, bobBoard), alice, "")
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("got %d, want 404", resp.StatusCode)
	}
	if n := countItems(t, db.DB, bobBoard); n != 1 {
		t.Fatal("another account's items were deleted")
	}
}

// ── The default flag, and the order ───────────────────────────────────────────

func TestThereIsExactlyOneDefaultAfterChoosingANewOne(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, s)
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Second"}`).Body.Close()
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Third"}`).Body.Close()

	list := boardsOf(t, server.URL, s)
	resp := boardCall(t, "POST", fmt.Sprintf("%s/api/dashboards/%d/default", server.URL, list[2].ID), s, "")
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("got %d, want 200", resp.StatusCode)
	}

	defaults := []string{}
	for _, b := range boardsOf(t, server.URL, s) {
		if b.IsDefault {
			defaults = append(defaults, b.Name)
		}
	}
	if len(defaults) != 1 || defaults[0] != "Third" {
		t.Errorf("defaults = %v, want only Third", defaults)
	}
}

func TestNobodyMakesSomebodyElsesBoardTheirDefault(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	bobBoard := addBoard(t, db.DB, userID(t, db.DB, "bob"), "Bob's", 0)

	alice := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, alice)
	resp := boardCall(t, "POST", fmt.Sprintf("%s/api/dashboards/%d/default", server.URL, bobBoard), alice, "")
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("got %d, want 404", resp.StatusCode)
	}
	// And Alice's own default must not have been cleared on the way out.
	any := false
	for _, b := range boardsOf(t, server.URL, alice) {
		any = any || b.IsDefault
	}
	if !any {
		t.Error("the refused request still cleared the caller's default")
	}
}

func TestReorderingWritesTheOrderItWasGiven(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, s)
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Second"}`).Body.Close()
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Third"}`).Body.Close()

	list := boardsOf(t, server.URL, s)
	body := fmt.Sprintf(`{"ids":[%d,%d,%d]}`, list[2].ID, list[0].ID, list[1].ID)
	resp := boardCall(t, "PUT", server.URL+"/api/dashboards/reorder", s, body)
	resp.Body.Close()

	var names []string
	for _, b := range boardsOf(t, server.URL, s) {
		names = append(names, b.Name)
	}
	if strings.Join(names, ",") != "Third,Main dashboard,Second" {
		t.Errorf("order = %v", names)
	}
}

func TestARefusedReorderLeavesTheBoardsWhereTheyWere(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	createUser(t, db.DB, "bob", "password", "user")
	bobBoard := addBoard(t, db.DB, userID(t, db.DB, "bob"), "Bob's", 0)

	s := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, s)
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Second"}`).Body.Close()
	before := boardsOf(t, server.URL, s)

	// The caller's own boards first, somebody else's last: the refusal arrives
	// after the writes that came before it, so this is where a half-applied
	// order would show.
	body := fmt.Sprintf(`{"ids":[%d,%d,%d]}`, before[1].ID, before[0].ID, bobBoard)
	resp := boardCall(t, "PUT", server.URL+"/api/dashboards/reorder", s, body)
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("got %d, want 404", resp.StatusCode)
	}

	after := boardsOf(t, server.URL, s)
	for i := range before {
		if before[i].ID != after[i].ID {
			t.Fatalf("the refused reorder moved the boards anyway: %v then %v", before, after)
		}
	}
}

// Deleting a board is several writes — promote another to default, take the
// items, take the board — and they stand or fall together. When the items cannot
// be removed the board must still exist, still be the default, and nothing else
// may have become the default in the meantime.
func TestDeletingABoardIsAllOrNothing(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	first := boardsOf(t, server.URL, s)[0] // the default
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Second"}`).Body.Close()
	alice := userID(t, db.DB, "alice")
	addItem(t, db.DB, alice, first.ID, 0, "bookmark", bookmarkJSON("Plex", "https://plex.example"))

	if _, err := db.DB.Exec(`CREATE TRIGGER nothing_leaves BEFORE DELETE ON items BEGIN SELECT RAISE(ABORT, 'refused'); END`); err != nil {
		t.Fatal(err)
	}

	resp := boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, first.ID), s, "")
	resp.Body.Close()
	if resp.StatusCode != http.StatusInternalServerError {
		t.Errorf("got %d, want 500 when the items cannot be removed", resp.StatusCode)
	}

	var defaults, firstStill int
	db.DB.QueryRow(`SELECT COUNT(*) FROM dashboards WHERE user_id = ? AND is_default = 1`, alice).Scan(&defaults)
	db.DB.QueryRow(`SELECT COUNT(*) FROM dashboards WHERE id = ? AND is_default = 1`, first.ID).Scan(&firstStill)
	if defaults != 1 || firstStill != 1 {
		t.Errorf("after a refused delete there are %d default boards and the original is default=%d, want 1 and 1", defaults, firstStill)
	}
	if n := countItems(t, db.DB, first.ID); n != 1 {
		t.Errorf("the board's items are %d, want the 1 it had", n)
	}
}

// The icons only a deleted board's tiles used are no longer wanted; the ones
// another board still shows stay.
func TestDeletingABoardSweepsItsOwnIconsOnly(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	first := boardsOf(t, server.URL, s)[0]
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"Second"}`).Body.Close()
	var second int
	db.DB.QueryRow(`SELECT id FROM dashboards WHERE name = 'Second'`).Scan(&second)
	alice := userID(t, db.DB, "alice")

	const goneHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	const keptHash = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	for _, h := range []string{goneHash, keptHash} {
		if _, err := db.DB.Exec(`INSERT INTO icons (hash, mime, data, size, created_at) VALUES (?, 'image/webp', x'00', 1, datetime('now', '-2 days'))`, h); err != nil {
			t.Fatal(err)
		}
	}
	addItem(t, db.DB, alice, first.ID, 0, "bookmark", `{"label":"A","icon":"/api/icons/`+goneHash+`"}`)
	addItem(t, db.DB, alice, second, 0, "bookmark", `{"label":"B","icon":"/api/icons/`+keptHash+`"}`)

	boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, first.ID), s, "").Body.Close()

	var gone, kept int
	db.DB.QueryRow(`SELECT COUNT(*) FROM icons WHERE hash = ?`, goneHash).Scan(&gone)
	db.DB.QueryRow(`SELECT COUNT(*) FROM icons WHERE hash = ?`, keptHash).Scan(&kept)
	if gone != 0 {
		t.Error("an icon only the deleted board used was left behind")
	}
	if kept != 1 {
		t.Error("an icon another board still shows was swept away")
	}
}

// A new account's first board is made by the first request that finds none. The
// page asks for the list from several places at once, so those requests arrive
// together and must still leave exactly one board, and exactly one default.
func TestSimultaneousFirstRequestsMakeOneBoard(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")

	var wg sync.WaitGroup
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			boardsOf(t, server.URL, s)
		}()
	}
	wg.Wait()

	var boards, defaults int
	db.DB.QueryRow(`SELECT COUNT(*), COALESCE(SUM(is_default), 0) FROM dashboards`).Scan(&boards, &defaults)
	if boards != 1 || defaults != 1 {
		t.Errorf("12 simultaneous first requests left %d boards and %d defaults, want 1 and 1", boards, defaults)
	}
}

// A new board goes after the last one. Counting the boards put it at a position
// another board already held once an earlier one had been deleted, and boards
// with the same position have no order of their own.
func TestANewBoardNeverSharesAPosition(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, s)
	for _, n := range []string{"B", "C"} {
		boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"`+n+`"}`).Body.Close()
	}
	var b int
	db.DB.QueryRow(`SELECT id FROM dashboards WHERE name = 'B'`).Scan(&b)
	boardCall(t, "DELETE", fmt.Sprintf("%s/api/dashboards/%d", server.URL, b), s, "").Body.Close()
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"D"}`).Body.Close()

	var distinct, total int
	db.DB.QueryRow(`SELECT COUNT(DISTINCT position), COUNT(*) FROM dashboards`).Scan(&distinct, &total)
	if distinct != total {
		t.Errorf("%d boards share only %d positions", total, distinct)
	}
}

// A reorder that names only some of the boards — a tab that has not heard about
// a board made in another one — puts those first and leaves the rest after them,
// in the order they had. It never leaves two boards at the same position.
func TestReorderingSomeBoardsKeepsEveryPositionDistinct(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	boardsOf(t, server.URL, s)
	for _, n := range []string{"B", "C"} {
		boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"`+n+`"}`).Body.Close()
	}
	var c int
	db.DB.QueryRow(`SELECT id FROM dashboards WHERE name = 'C'`).Scan(&c)

	resp := boardCall(t, "PUT", server.URL+"/api/dashboards/reorder", s, fmt.Sprintf(`{"ids":[%d]}`, c))
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("reorder answered %d", resp.StatusCode)
	}

	var names []string
	rows, _ := db.DB.Query(`SELECT name FROM dashboards ORDER BY position, id`)
	for rows.Next() {
		var n string
		rows.Scan(&n)
		names = append(names, n)
	}
	rows.Close()
	if strings.Join(names, ",") != "C,Main dashboard,B" {
		t.Errorf("order is %v, want C first and the others after it as they were", names)
	}
	var distinct, total int
	db.DB.QueryRow(`SELECT COUNT(DISTINCT position), COUNT(*) FROM dashboards`).Scan(&distinct, &total)
	if distinct != total {
		t.Errorf("%d boards share only %d positions", total, distinct)
	}
}

func TestReorderingWithARepeatedBoardIsRefused(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")
	only := boardsOf(t, server.URL, s)[0]
	boardCall(t, "POST", server.URL+"/api/dashboards", s, `{"name":"B"}`).Body.Close()

	resp := boardCall(t, "PUT", server.URL+"/api/dashboards/reorder", s, fmt.Sprintf(`{"ids":[%d,%d]}`, only.ID, only.ID))
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadRequest {
		t.Errorf("a list naming a board twice answered %d, want 400", resp.StatusCode)
	}
}

func TestBoardsCreatedTogetherDoNotShareAName(t *testing.T) {
	server, db, cleanup := setupBoardsServer(t)
	defer cleanup()
	createUser(t, db.DB, "alice", "password", "admin")
	s := doLogin(t, server.URL, "alice", "password")

	for round := range 8 {
		name := fmt.Sprintf("Servers %d", round)
		got := together(t, s, server.URL+"/api/dashboards", 20, `{"name":"`+name+`"}`)
		var n int
		if err := db.QueryRow("SELECT COUNT(*) FROM dashboards WHERE name = ?", name).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 1 || got[http.StatusConflict] != 19 {
			t.Fatalf("%d boards called %q; answers %v", n, name, got)
		}
	}
}
