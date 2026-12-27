package database

import (
	"database/sql"
	"fmt"
)

// Boards shared with other accounts, to look at and nothing else.
//
// board_shares is a board and somebody it was shared with. A row with active = 0
// is one it was taken back from: it is kept so that sharing again finds what
// had been chosen. position and start are that person's: where the board goes in
// their list, and whether it is the one they open on.
//
// board_share_items is what was decided for one person about one item. An item
// nobody decided about has no row, and what kind of item it is says whether it
// is seen (see visibleItems, above this layer).
//
// board_share_known is the containers or machines a shared widget had when it was
// shared or last saved: one created later is not shown until somebody looks.
//
// An item that goes to another board takes along only what it was hidden from:
// having been shown on one board does not show it on the next.
const boardShareTables = `
CREATE TABLE IF NOT EXISTS board_shares (
	dashboard_id INTEGER NOT NULL,
	user_id      INTEGER NOT NULL,
	active       INTEGER NOT NULL DEFAULT 1,
	position     INTEGER NOT NULL DEFAULT 0,
	start        INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (dashboard_id, user_id),
	FOREIGN KEY(dashboard_id) REFERENCES dashboards(id) ON DELETE CASCADE,
	FOREIGN KEY(user_id)      REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_board_shares_user ON board_shares(user_id);
CREATE TABLE IF NOT EXISTS board_share_items (
	user_id INTEGER NOT NULL,
	item_id INTEGER NOT NULL,
	visible INTEGER NOT NULL,
	PRIMARY KEY (user_id, item_id),
	FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
	FOREIGN KEY(item_id) REFERENCES items(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_board_share_items_item ON board_share_items(item_id);
CREATE TABLE IF NOT EXISTS board_share_known (
	item_id INTEGER PRIMARY KEY,
	known   TEXT NOT NULL,
	FOREIGN KEY(item_id) REFERENCES items(id) ON DELETE CASCADE
);
CREATE TRIGGER IF NOT EXISTS board_share_item_moved AFTER UPDATE OF dashboard_id ON items
WHEN OLD.dashboard_id IS NOT NEW.dashboard_id
BEGIN
	DELETE FROM board_share_items WHERE item_id = NEW.id AND visible = 1;
END;`

// migrateBoardShares creates the tables. No board is shared until somebody shares it.
func migrateBoardShares(db *sql.DB) error {
	if _, err := db.Exec(boardShareTables); err != nil {
		return fmt.Errorf("board shares (tables): %w", err)
	}
	return nil
}
