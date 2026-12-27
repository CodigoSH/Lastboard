package api

import (
	"cmp"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"
	"strconv"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/dashboard"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

/* ---------------------------------------------------------------------------
 * A board shared with other accounts, to look at and nothing else
 *
 * The administrator chooses, for each person, what is seen of a board. What is
 * not seen never leaves the server: the board that person asks for comes
 * without it, and a widget is read for them only when it is one they see (see
 * board_share_widget.go). Nothing here writes for them either: the routes that
 * change a board only ever look among the boards of who is asking.
 * ------------------------------------------------------------------------ */

// seenUnlessHidden is the widgets that carry nothing of the owner's services: they
// are seen until somebody hides them. Any other, and any that is added one day, is
// hidden until somebody chooses to show it.
var seenUnlessHidden = map[string]bool{
	"clock": true, "weather": true, "notepad": true, "markdown": true,
}

// widgetKind is which widget an item is; "" for one that is not a widget.
func widgetKind(i dashboard.Item) string {
	if i.Type != "widget" {
		return ""
	}
	var c struct {
		WidgetID string `json:"widgetId"`
	}
	_ = json.Unmarshal([]byte(i.Content), &c)
	return c.WidgetID
}

func seenByDefault(i dashboard.Item) bool {
	switch i.Type {
	case "bookmark", "section":
		return true
	case "widget":
		return seenUnlessHidden[widgetKind(i)]
	}
	return false
}

// visibleItems is which items of a board somebody sees, from what was decided
// about each. What is in a hidden section is hidden with it, and a section with
// nothing left to see in it is hidden too.
func visibleItems(items []dashboard.Item, chosen map[int]bool) map[int]bool {
	seen := make(map[int]bool, len(items))
	for _, i := range items {
		v, decided := chosen[i.ID]
		if !decided {
			v = seenByDefault(i)
		}
		seen[i.ID] = v
	}
	holds, shows := map[int]bool{}, map[int]bool{}
	for _, i := range items {
		if i.ParentID == nil {
			continue
		}
		seen[i.ID] = seen[i.ID] && seen[*i.ParentID]
		holds[*i.ParentID] = true
		shows[*i.ParentID] = shows[*i.ParentID] || seen[i.ID]
	}
	for id := range holds {
		seen[id] = seen[id] && shows[id]
	}
	return seen
}

// share is a board as one person has it.
type share struct {
	Owner   int
	Items   []dashboard.Item
	Visible map[int]bool
}

func boardItems(ctx context.Context, db *sql.DB, board int) ([]dashboard.Item, error) {
	return readItems(ctx, db, "SELECT "+itemColumns+" FROM items WHERE dashboard_id = ? AND user_id = (SELECT user_id FROM dashboards WHERE id = dashboard_id)", board)
}

// choicesOf is what was decided for a person about the items of a board.
func choicesOf(ctx context.Context, db *sql.DB, viewer, board int) (map[int]bool, error) {
	rows, err := db.QueryContext(ctx, `SELECT c.item_id, c.visible FROM board_share_items c
		JOIN items i ON i.id = c.item_id WHERE c.user_id = ? AND i.dashboard_id = ?`, viewer, board)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]bool{}
	for rows.Next() {
		var id int
		var visible bool
		if err := rows.Scan(&id, &visible); err != nil {
			return nil, err
		}
		out[id] = visible
	}
	return out, rows.Err()
}

// boardFor is the board as a person would have it were it shared with them.
// draft is decided over what is stored, and not stored.
func boardFor(ctx context.Context, db *sql.DB, owner, viewer, board int, draft map[int]bool) (share, error) {
	items, err := boardItems(ctx, db, board)
	if err != nil {
		return share{}, err
	}
	chosen, err := choicesOf(ctx, db, viewer, board)
	if err != nil {
		return share{}, err
	}
	maps.Copy(chosen, draft)
	return share{Owner: owner, Items: items, Visible: visibleItems(items, chosen)}, nil
}

// sharedWith is the board as a person has it; found is false when it is not
// shared with them.
func sharedWith(ctx context.Context, db *sql.DB, viewer, board int) (s share, found bool, err error) {
	var owner int
	err = db.QueryRowContext(ctx, `SELECT d.user_id FROM board_shares s JOIN dashboards d ON d.id = s.dashboard_id
		WHERE s.dashboard_id = ? AND s.user_id = ? AND s.active = 1 AND d.user_id <> s.user_id`, board, viewer).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		return share{}, false, nil
	}
	if err != nil {
		return share{}, false, err
	}
	// Shared by the administrator and by nobody else: were its owner no longer the
	// one, what it shared would be read with permissions that are gone.
	if !isFirstAdmin(db, owner) {
		return share{}, false, nil
	}
	s, err = boardFor(ctx, db, owner, viewer, board, nil)
	return s, err == nil, err
}

// sharedFor is sharedWith for a handler: it answers, and is false, when there is nothing to go on with.
func sharedFor(w http.ResponseWriter, r *http.Request, db *sql.DB, board int) (share, bool) {
	s, found, err := sharedWith(r.Context(), db, middleware.GetUserIDFromContext(r), board)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return share{}, false
	}
	if !found {
		http.Error(w, "error.not_found", http.StatusNotFound)
	}
	return s, found
}

// writeSharedBoard answers with what the caller sees of somebody else's board.
func (h *DashboardHandler) writeSharedBoard(w http.ResponseWriter, r *http.Request, board int) {
	if s, ok := sharedFor(w, r, h.DB, board); ok {
		writeJSON(w, forGuest(s))
	}
}

// SharedStatuses answers with whether each bookmark seen on a shared board
// responds, by item. The addresses are the board's own, not the caller's to say,
// and are asked as its owner asks for them.
//
// GET /api/dashboards/{id}/statuses
func (h *DashboardHandler) SharedStatuses(w http.ResponseWriter, r *http.Request) {
	board, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	s, ok := sharedFor(w, r, h.DB, board)
	if !ok {
		return
	}
	watched, err := (&MonitorStore{DB: h.DB}).MonitoredItemsForUser(s.Owner)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	watched = slices.DeleteFunc(watched, func(m MonitoredItem) bool { return !s.Visible[m.ID] })
	// An address several bookmarks share, asked the same way, is asked once.
	place, asks := map[string]int{}, []MonitoredItem{}
	at := make([]int, len(watched))
	for i, m := range watched {
		key := fmt.Sprintf("%s\n%v", m.URL, m.Check)
		if _, asked := place[key]; !asked {
			place[key] = len(asks)
			asks = append(asks, m)
		}
		at[i] = place[key]
	}
	urls := make([]string, len(asks))
	for i, m := range asks {
		urls[i] = m.URL
	}
	answers := probeEach(ownerContext(r), urls, func(i int) checkOptions { return asks[i].Check })
	out := make(map[int]string, len(watched))
	for i, m := range watched {
		out[m.ID] = answers[at[i]]
	}
	writeJSON(w, out)
}

// ownerContext is the request's context as the administrator's, whose board it
// is that is being read: middleware marked it with what the caller may reach.
func ownerContext(r *http.Request) context.Context {
	return util.AnyNetwork(r.Context())
}

/* ---------------------------------------------------------------------------
 * Choosing who sees a board, and what of it
 * ------------------------------------------------------------------------ */

// BoardShareHandler is the administrator's side of it.
type BoardShareHandler struct {
	DB    *sql.DB
	known *knownParts
}

func NewBoardShareHandler(db *sql.DB) *BoardShareHandler {
	return &BoardShareHandler{DB: db, known: newKnownParts(db)}
}

// sharePerson is an account a board can be shared with, and what was decided for
// it. Shared says it was at some time: what is on the board since then is new to it.
type sharePerson struct {
	ID     int          `json:"id"`
	Name   string       `json:"name"`
	Avatar string       `json:"avatar"`
	Active bool         `json:"active"`
	Shared bool         `json:"shared"`
	Items  map[int]bool `json:"items"`
}

// ownBoard reads which board a request is about; it answers and is false when it is not the caller's.
func (h *BoardShareHandler) ownBoard(w http.ResponseWriter, r *http.Request) (int, bool) {
	board, err := strconv.Atoi(r.PathValue("id"))
	if err != nil {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return 0, false
	}
	var one int
	err = h.DB.QueryRowContext(r.Context(), "SELECT 1 FROM dashboards WHERE id = ? AND user_id = ?",
		board, middleware.GetUserIDFromContext(r)).Scan(&one)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		http.Error(w, "error.not_found", http.StatusNotFound)
		return 0, false
	case err != nil:
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return 0, false
	}
	return board, true
}

// Get answers with every account the board could be shared with.
//
// GET /api/dashboards/{id}/shares
func (h *BoardShareHandler) Get(w http.ResponseWriter, r *http.Request) {
	if board, ok := h.ownBoard(w, r); ok {
		h.writePeople(w, r, board)
	}
}

func (h *BoardShareHandler) writePeople(w http.ResponseWriter, r *http.Request, board int) {
	people, err := queryAll(r.Context(), h.DB, `SELECT u.id, u.username, COALESCE(u.avatar_url, ''),
			COALESCE(s.active, 0), s.user_id IS NOT NULL
		FROM users u LEFT JOIN board_shares s ON s.user_id = u.id AND s.dashboard_id = ?
		WHERE u.id <> ? ORDER BY u.username COLLATE NOCASE`,
		func(rows *sql.Rows) (p sharePerson, err error) {
			err = rows.Scan(&p.ID, &p.Name, &p.Avatar, &p.Active, &p.Shared)
			return
		}, board, middleware.GetUserIDFromContext(r))
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	for i := range people {
		if people[i].Items, err = choicesOf(r.Context(), h.DB, people[i].ID, board); err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
	}
	if people == nil {
		people = []sharePerson{}
	}
	writeJSON(w, people)
}

// maxShareBody bounds a save: a decision takes some fifteen bytes, for each item and person.
const maxShareBody = 2 << 20

// shareInput is what is decided for one person.
type shareInput struct {
	ID     int          `json:"id"`
	Active bool         `json:"active"`
	Items  map[int]bool `json:"items"`
}

// Put saves who sees the board and what. Each person named is left with the
// decisions that came for them and no other; one not named is left as they
// were. All of it is saved, or none is.
//
// PUT /api/dashboards/{id}/shares — {"people": [{"id", "active", "items": {"12": true}}]}
func (h *BoardShareHandler) Put(w http.ResponseWriter, r *http.Request) {
	board, ok := h.ownBoard(w, r)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxShareBody)
	var in struct {
		People []shareInput `json:"people"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	shown := map[int]bool{}
	for _, p := range in.People {
		for id, visible := range p.Items {
			if p.Active && visible {
				shown[id] = true
			}
		}
	}
	owner := middleware.GetUserIDFromContext(r)
	err := h.save(r.Context(), owner, board, in.People)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		http.Error(w, "error.not_found", http.StatusNotFound)
	case err != nil:
		slog.Error("Saving who sees a board failed", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
	default:
		h.known.firstLook(r.Context(), owner, board, shown)
		h.writePeople(w, r, board)
	}
}

// save writes the decisions; sql.ErrNoRows is an account that is not there to share with.
func (h *BoardShareHandler) save(ctx context.Context, owner, board int, people []shareInput) error {
	tx, err := h.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, p := range people {
		// A board that arrives goes after the ones that person has.
		res, err := tx.ExecContext(ctx, `INSERT INTO board_shares (dashboard_id, user_id, active, position)
			SELECT ?, u.id, ?, 1 + MAX(
				COALESCE((SELECT MAX(position) FROM dashboards   WHERE user_id = u.id), -1),
				COALESCE((SELECT MAX(position) FROM board_shares WHERE user_id = u.id), -1))
			FROM users u WHERE u.id = ? AND u.id <> ?
			ON CONFLICT (dashboard_id, user_id) DO UPDATE SET active = excluded.active, start = start AND excluded.active`,
			board, p.Active, p.ID, owner)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return cmp.Or(err, sql.ErrNoRows)
		}
		choices, err := json.Marshal(p.Items)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM board_share_items WHERE user_id = ?
			AND item_id IN (SELECT id FROM items WHERE dashboard_id = ?)`, p.ID, board); err != nil {
			return err
		}
		// Only items of this board: one that went elsewhere meanwhile keeps what it has there.
		if _, err := tx.ExecContext(ctx, `INSERT INTO board_share_items (user_id, item_id, visible)
			SELECT ?, i.id, j.value FROM json_each(?) j JOIN items i ON i.id = CAST(j.key AS INTEGER)
			WHERE i.dashboard_id = ?`, p.ID, string(choices), board); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// Preview answers with the board exactly as a person would be given it, with
// decisions that may not be saved yet.
//
// POST /api/dashboards/{id}/shares/preview — {"user_id": 3, "items": {"12": true}}
func (h *BoardShareHandler) Preview(w http.ResponseWriter, r *http.Request) {
	board, ok := h.ownBoard(w, r)
	if !ok {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxShareBody)
	var in struct {
		UserID int          `json:"user_id"`
		Items  map[int]bool `json:"items"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	s, err := boardFor(r.Context(), h.DB, middleware.GetUserIDFromContext(r), in.UserID, board, in.Items)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	writeJSON(w, forGuest(s))
}
