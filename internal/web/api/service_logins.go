package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// The AdGuard Home widget first kept its sign-in as one secret, "user:password".
// It has a username, which the form shows again, and a password, which stays a
// secret. These move what was saved the old way, at start and after a restore.

func splitServiceLogins(db *sql.DB) error {
	rows, err := db.Query(`SELECT i.id, i.content FROM widget_secrets s
		JOIN items i ON i.id = s.item_id WHERE s.name = 'credentials' AND i.type = 'widget'`)
	if err != nil {
		return err
	}
	defer rows.Close()
	found := map[int]string{}
	for rows.Next() {
		var id int
		var content sql.NullString
		if err := rows.Scan(&id, &content); err != nil {
			return err
		}
		found[id] = content.String
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()

	for id, content := range found {
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		if _, err := splitServiceLogin(tx, id, content); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return nil
}

// splitServiceLogin takes apart one widget's saved sign-in and answers with its
// content as it is now. Any other widget is left as it was.
func splitServiceLogin(tx *sql.Tx, id int, content string) (string, error) {
	var c map[string]any
	if json.Unmarshal([]byte(content), &c) != nil || c["widgetId"] != "service" || c["service"] != "adguard" {
		return content, nil
	}
	var login string
	var origin sql.NullString
	err := tx.QueryRow(`SELECT value, origin FROM widget_secrets WHERE item_id = ? AND name = 'credentials'`, id).Scan(&login, &origin)
	if errors.Is(err, sql.ErrNoRows) {
		return content, nil
	}
	if err != nil {
		return content, err
	}
	// A password may itself hold a colon; a username may not. With no colon there
	// is no telling which it is, so it is kept as the secret one.
	username, password, found := strings.Cut(login, ":")
	if !found {
		username, password = "", login
	}
	values, _ := c["values"].(map[string]any)
	if values == nil {
		values = map[string]any{}
	}
	if username != "" {
		values["username"] = username
	}
	c["values"] = values
	blob, err := json.Marshal(c)
	if err != nil {
		return content, err
	}
	if _, err := tx.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(blob), id); err != nil {
		return content, err
	}
	if password != "" {
		if _, err := tx.Exec(`INSERT OR REPLACE INTO widget_secrets (item_id, name, value, origin) VALUES (?, 'password', ?, ?)`,
			id, password, origin); err != nil {
			return content, err
		}
	}
	if _, err := tx.Exec(`DELETE FROM widget_secrets WHERE item_id = ? AND name = 'credentials'`, id); err != nil {
		return content, err
	}
	return string(blob), nil
}
