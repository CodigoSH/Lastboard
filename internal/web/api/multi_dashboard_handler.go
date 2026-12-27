package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/dashboard"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// maxBoardNameChars is how long a board name may be, in characters: what fits on
// screen is the same in every language, and a byte count made a Japanese name
// three times shorter.
const maxBoardNameChars = 50

// MultiDashboardHandler handles CRUD operations for dashboards.
type MultiDashboardHandler struct {
	DB *sql.DB
	// Texts words what the server writes for an account; nil writes English.
	Texts *alerttext.Catalog
}

func NewMultiDashboardHandler(db *sql.DB) *MultiDashboardHandler {
	return &MultiDashboardHandler{DB: db}
}

// GetDashboards handles GET /api/dashboards
// Returns the list of dashboards for the authenticated user.
// If the user has no dashboards yet, it auto-creates a default one and migrates
// any existing items (dashboard_id IS NULL) into it.
func (h *MultiDashboardHandler) GetDashboards(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)

	// An account with no board is given one. The check and the insert are one
	// statement, so requests that arrive together — the page asks for this list
	// from several places — leave one board, not one each; whichever inserts is
	// the one that adopts the items from before boards existed.
	// Named once, in the language the account reads at that moment; it is its owner's to rename.
	res, err := h.DB.ExecContext(r.Context(),
		`INSERT INTO dashboards (user_id, name, position, is_default)
		 SELECT ?, ?, 0, 1
		 WHERE NOT EXISTS (SELECT 1 FROM dashboards WHERE user_id = ?)`,
		userID, h.Texts.Text(userLanguage(h.DB, userID), alerttext.KeySeedBoard), userID,
	)
	if err != nil {
		slog.Error("Failed to auto-create default dashboard", "error", err, "user_id", userID)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if created, _ := res.RowsAffected(); created > 0 {
		newID, err := res.LastInsertId()
		if err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		// Migrate orphaned items that were created before multi-dashboard existed.
		if _, err := h.DB.ExecContext(r.Context(),
			"UPDATE items SET dashboard_id = ? WHERE user_id = ? AND dashboard_id IS NULL",
			newID, userID,
		); err != nil {
			slog.Warn("Failed to migrate orphaned items to default dashboard", "error", err, "user_id", userID)
		}
	}

	boards, err := h.boardsOf(r.Context(), userID)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	writeJSON(w, boards)
}

// boardsOf is the boards an account opens: its own and the ones shared with it,
// in the order it put them in. A shared one it opens on is its first, whatever
// its own default is, which is there for when the other is taken back.
func (h *MultiDashboardHandler) boardsOf(ctx context.Context, userID int) ([]dashboard.Dashboard, error) {
	boards, err := queryAll(ctx, h.DB, `
		SELECT id, name, position, is_default = 1 AS main, created_at, '' AS shared_by, 0 AS columns, 0 AS shared,
			COALESCE((SELECT json_group_array(u.username) FROM board_shares s JOIN users u ON u.id = s.user_id
				WHERE s.dashboard_id = dashboards.id AND s.active = 1), '[]')
		FROM dashboards WHERE user_id = ?
		UNION ALL
		SELECT d.id, d.name, s.position, s.start = 1, d.created_at, o.username, COALESCE(o.grid_columns_pc, 12), 1, '[]'
		FROM board_shares s JOIN dashboards d ON d.id = s.dashboard_id JOIN users o ON o.id = d.user_id
		WHERE s.user_id = ? AND s.active = 1 AND o.id <> s.user_id
		  AND o.id = (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1)
		ORDER BY position, shared, id`,
		func(rows *sql.Rows) (d dashboard.Dashboard, err error) {
			var shared bool
			var with string
			if err = rows.Scan(&d.ID, &d.Name, &d.Position, &d.IsDefault, &d.CreatedAt, &d.SharedBy, &d.Columns, &shared, &with); err == nil {
				err = json.Unmarshal([]byte(with), &d.SharedWith)
			}
			return d, err
		}, userID, userID)
	if err != nil {
		return nil, err
	}
	if slices.ContainsFunc(boards, func(d dashboard.Dashboard) bool { return d.IsDefault && d.SharedBy != "" }) {
		for i := range boards {
			boards[i].IsDefault = boards[i].IsDefault && boards[i].SharedBy != ""
		}
	}
	return boards, nil
}

// nameTaken says whether another board of the account already has this name,
// whatever its case. Two boards with one name look the same in the switcher and
// in the manager, so a person cannot tell which one they are about to open or
// delete. `except` is the board being renamed, which may keep its own name — and
// so may a board whose name an older version let be shared: renaming it to what
// it already is changes nothing, so it is not refused.
//
// It is asked in the transaction that then writes the name: asked before, two
// requests that arrive together are both told it is free.
func nameTaken(ctx context.Context, tx *sql.Tx, userID int, name string, except int) (bool, error) {
	if except > 0 {
		var own string
		err := tx.QueryRowContext(ctx,
			`SELECT name FROM dashboards WHERE id = ? AND user_id = ?`, except, userID).Scan(&own)
		if err == nil && strings.EqualFold(own, name) {
			return false, nil
		}
	}
	var n int
	if err := tx.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM dashboards WHERE user_id = ? AND name = ? COLLATE NOCASE AND id <> ?`,
		userID, name, except).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

// CreateDashboard handles POST /api/dashboards
func (h *MultiDashboardHandler) CreateDashboard(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	userID := middleware.GetUserIDFromContext(r)

	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	name := strings.TrimSpace(body.Name)
	if name == "" {
		http.Error(w, "error.name_required", http.StatusBadRequest)
		return
	}
	if utf8.RuneCountInString(name) > maxBoardNameChars {
		http.Error(w, "error.name_too_long", http.StatusBadRequest)
		return
	}

	tx, err := h.DB.BeginTx(r.Context(), nil)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	taken, err := nameTaken(r.Context(), tx, userID, name, 0)
	if err != nil {
		slog.Error("Failed to check a board name", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if taken {
		http.Error(w, "error.dashboard_name_taken", http.StatusConflict)
		return
	}

	// The position comes from the same statement as the insert: after the last
	// board, whatever deleted boards have left behind. Counting the boards put a
	// new one on top of an existing position once an earlier one was gone.
	res, err := tx.ExecContext(r.Context(),
		`INSERT INTO dashboards (user_id, name, position, is_default)
		 VALUES (?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM dashboards WHERE user_id = ?), 0)`,
		userID, name, userID,
	)
	if err != nil {
		slog.Error("Failed to create dashboard", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	id, err := res.LastInsertId()
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	// The row as it was stored, so the answer carries the date the list will show
	// (it used to say year 1).
	created := dashboard.Dashboard{ID: int(id), Name: name}
	if err := tx.QueryRowContext(r.Context(), "SELECT position, created_at FROM dashboards WHERE id = ?", id).Scan(&created.Position, &created.CreatedAt); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if err := tx.Commit(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(created)
}

// DeleteDashboard handles DELETE /api/dashboards/{id}
func (h *MultiDashboardHandler) DeleteDashboard(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)

	idStr := lastPathSegment(r.URL.Path)
	dashID, err := strconv.Atoi(idStr)
	if err != nil {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}

	// Promoting another board, taking the items and taking the board are one
	// change: when any step fails, none of them happened.
	tx, err := h.DB.BeginTx(r.Context(), nil)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	// Verify ownership.
	var isDefault int
	err = tx.QueryRowContext(r.Context(),
		"SELECT is_default FROM dashboards WHERE id = ? AND user_id = ?",
		dashID, userID,
	).Scan(&isDefault)
	if err == sql.ErrNoRows {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	// Guard: cannot delete the last dashboard.
	var total int
	if err := tx.QueryRowContext(r.Context(), "SELECT COUNT(*) FROM dashboards WHERE user_id = ?", userID).Scan(&total); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if total <= 1 {
		http.Error(w, "error.cannot_delete_last_dashboard", http.StatusBadRequest)
		return
	}

	// Find the dashboard that will become the new default (lowest position that remains).
	var newDefaultID int
	err = tx.QueryRowContext(r.Context(),
		"SELECT id FROM dashboards WHERE user_id = ? AND id != ? ORDER BY position ASC LIMIT 1",
		userID, dashID,
	).Scan(&newDefaultID)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	// If the deleted dashboard was the default, promote the new one.
	if isDefault == 1 {
		if _, err := tx.ExecContext(r.Context(), "UPDATE dashboards SET is_default = 1 WHERE id = ?", newDefaultID); err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
	}

	// Delete items belonging to this dashboard instead of reassigning them.
	if _, err := tx.ExecContext(r.Context(), "DELETE FROM items WHERE dashboard_id = ? AND user_id = ?", dashID, userID); err != nil {
		slog.Error("Failed to delete dashboard items", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	// Delete the dashboard row.
	if _, err := tx.ExecContext(r.Context(), "DELETE FROM dashboards WHERE id = ? AND user_id = ?", dashID, userID); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	if err := tx.Commit(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	// The icons only that board's items used are no longer wanted.
	if _, err := PruneOrphanIcons(h.DB); err != nil {
		slog.Warn("Pruning icons after deleting a board failed", "error", err)
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"status": "deleted"})
}

// RenameDashboard handles PATCH /api/dashboards/{id}
func (h *MultiDashboardHandler) RenameDashboard(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	userID := middleware.GetUserIDFromContext(r)

	idStr := lastPathSegment(r.URL.Path)
	dashID, err := strconv.Atoi(idStr)
	if err != nil {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}

	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	name := strings.TrimSpace(body.Name)
	if name == "" {
		http.Error(w, "error.name_required", http.StatusBadRequest)
		return
	}
	if utf8.RuneCountInString(name) > maxBoardNameChars {
		http.Error(w, "error.name_too_long", http.StatusBadRequest)
		return
	}

	tx, err := h.DB.BeginTx(r.Context(), nil)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	taken, err := nameTaken(r.Context(), tx, userID, name, dashID)
	if err != nil {
		slog.Error("Failed to check a board name", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if taken {
		http.Error(w, "error.dashboard_name_taken", http.StatusConflict)
		return
	}

	res, err := tx.ExecContext(r.Context(),
		"UPDATE dashboards SET name = ? WHERE id = ? AND user_id = ?",
		name, dashID, userID,
	)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}

	if err := tx.Commit(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"status": "updated"})
}

// SetDefaultDashboard handles POST /api/dashboards/{id}/default
func (h *MultiDashboardHandler) SetDefaultDashboard(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)

	path := strings.TrimRight(r.URL.Path, "/")
	parts := strings.Split(path, "/")
	if len(parts) < 4 {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}
	idStr := parts[3] // /api/dashboards/{id}/default

	dashID, err := strconv.Atoi(idStr)
	if err != nil {
		http.Error(w, "error.invalid_id", http.StatusBadRequest)
		return
	}

	// Clearing the old default and setting the new one is one change, and the
	// board is checked inside it: were it deleted in between, the account would
	// be left with no default at all.
	tx, err := h.DB.BeginTx(r.Context(), nil)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	// A board shared with the account is opened on without touching which of its
	// own is the default: it can be taken back at any moment.
	if _, err := tx.ExecContext(r.Context(), "UPDATE board_shares SET start = 0 WHERE user_id = ?", userID); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	shared, err := tx.ExecContext(r.Context(),
		"UPDATE board_shares SET start = 1 WHERE dashboard_id = ? AND user_id = ? AND active = 1", dashID, userID)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if n, _ := shared.RowsAffected(); n > 0 {
		if err := tx.Commit(); err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		writeJSON(w, map[string]string{"status": "updated"})
		return
	}

	if _, err := tx.ExecContext(r.Context(), "UPDATE dashboards SET is_default = 0 WHERE user_id = ?", userID); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	res, err := tx.ExecContext(r.Context(), "UPDATE dashboards SET is_default = 1 WHERE id = ? AND user_id = ?", dashID, userID)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		http.Error(w, "error.not_found", http.StatusNotFound)
		return
	}

	if err := tx.Commit(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"status": "updated"})
}

// ReorderDashboards handles PUT /api/dashboards/reorder
// Accepts {"ids": [3,1,2]} and updates position for each dashboard.
func (h *MultiDashboardHandler) ReorderDashboards(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	userID := middleware.GetUserIDFromContext(r)

	var body struct {
		IDs []int `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.IDs) == 0 {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	// All or nothing. Checking and writing one board at a time left the row
	// order half-applied when a later id turned out not to be the caller's:
	// the request was refused and the boards had moved anyway.
	tx, err := h.DB.Begin()
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	named := make(map[int]bool, len(body.IDs))
	for i, id := range body.IDs {
		if named[id] {
			http.Error(w, "general.invalid_input", http.StatusBadRequest)
			return
		}
		named[id] = true
		res, err := tx.ExecContext(r.Context(), "UPDATE dashboards SET position = ? WHERE id = ? AND user_id = ?", i, id, userID)
		if err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		if n, _ := res.RowsAffected(); n > 0 {
			continue
		}
		// One shared with the account goes where the account puts it, for the account alone.
		res, err = tx.ExecContext(r.Context(),
			"UPDATE board_shares SET position = ? WHERE dashboard_id = ? AND user_id = ? AND active = 1", i, id, userID)
		if err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, "error.not_found", http.StatusNotFound)
			return
		}
	}

	// Boards the list did not name follow the ones it did, in the order they
	// already had, so every board ends at a position of its own.
	rest, err := tx.QueryContext(r.Context(), "SELECT id FROM dashboards WHERE user_id = ? ORDER BY position, id", userID)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	var unnamed []int
	for rest.Next() {
		var id int
		if err := rest.Scan(&id); err != nil {
			rest.Close()
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
		if !named[id] {
			unnamed = append(unnamed, id)
		}
	}
	rest.Close()
	if err := rest.Err(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	for i, id := range unnamed {
		if _, err := tx.ExecContext(r.Context(), "UPDATE dashboards SET position = ? WHERE id = ?", len(body.IDs)+i, id); err != nil {
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
	}

	if err := tx.Commit(); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"status": "updated"})
}

// lastPathSegment returns the last non-empty segment of a URL path.
// e.g. "/api/dashboards/42" → "42"
func lastPathSegment(path string) string {
	parts := strings.Split(strings.TrimRight(path, "/"), "/")
	return parts[len(parts)-1]
}
