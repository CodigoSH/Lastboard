package api

import (
	"context"
	"database/sql"
	"encoding/json"
)

// addShares puts in a backup who each board is shared with and what they see.
func addShares(ctx context.Context, db *sql.DB, backup *BackupData) (err error) {
	if backup.Shares, err = queryAll(ctx, db, `SELECT s.dashboard_id, u.username, s.active, s.position, s.start
		FROM board_shares s JOIN users u ON u.id = s.user_id ORDER BY s.dashboard_id, u.id`,
		func(rows *sql.Rows) (s BackupShare, err error) {
			err = rows.Scan(&s.DashboardID, &s.User, &s.Active, &s.Position, &s.Start)
			return
		}); err != nil {
		return err
	}
	if backup.ShareChoices, err = queryAll(ctx, db, `SELECT c.item_id, u.username, c.visible
		FROM board_share_items c JOIN users u ON u.id = c.user_id ORDER BY c.item_id, u.id`,
		func(rows *sql.Rows) (c BackupShareChoice, err error) {
			err = rows.Scan(&c.ItemID, &c.User, &c.Visible)
			return
		}); err != nil {
		return err
	}
	backup.ShareKnown, err = queryAll(ctx, db, `SELECT item_id, known FROM board_share_known ORDER BY item_id`,
		func(rows *sql.Rows) (k BackupShareKnown, err error) {
			var known string
			if err = rows.Scan(&k.ItemID, &known); err == nil {
				err = json.Unmarshal([]byte(known), &k.Known)
			}
			return
		})
	return err
}

// restoreShares shares the boards again with the accounts that came back. One
// whose board or account is not in the file has nobody to be shared with.
func restoreShares(tx *sql.Tx, backup BackupData, accounts map[string]int, boards map[int]int64) error {
	for _, s := range backup.Shares {
		board, user := boards[s.DashboardID], accounts[s.User]
		if board == 0 || user == 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO board_shares (dashboard_id, user_id, active, position, start)
			VALUES (?, ?, ?, ?, ?)`, board, user, s.Active, s.Position, s.Start && s.Active); err != nil {
			return err
		}
	}
	return nil
}

// restoreShareItems puts back what was decided about each item, and what the
// shared widgets had, onto the ids the items have now.
func restoreShareItems(tx *sql.Tx, backup BackupData, accounts map[string]int, items map[int]int64) error {
	for _, c := range backup.ShareChoices {
		item, user := items[c.ItemID], accounts[c.User]
		if item == 0 || user == 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO board_share_items (user_id, item_id, visible) VALUES (?, ?, ?)`,
			user, item, c.Visible); err != nil {
			return err
		}
	}
	for _, k := range backup.ShareKnown {
		item := items[k.ItemID]
		if item == 0 || k.Known == nil {
			continue
		}
		known, err := json.Marshal(k.Known)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO board_share_known (item_id, known) VALUES (?, ?)`, item, string(known)); err != nil {
			return err
		}
	}
	return nil
}
