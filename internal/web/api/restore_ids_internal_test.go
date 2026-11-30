package api

// A restore gives every item a new id, so everything that names an item by id
// has to follow, or the restore must fail whole.

import (
	"encoding/json"
	"slices"
	"testing"
)

func restoreInto(t *testing.T, backup BackupData, setup string) (map[string]int, func(name string) string, error) {
	t.Helper()
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`INSERT INTO users (id, username, password, role) VALUES (1, 'a', 'p', 'admin')`); err != nil {
		t.Fatal(err)
	}
	// An id already far along, so the restored ones differ from those in the file.
	if _, err := db.Exec(`INSERT INTO items (id, user_id, type, x, y, w, h) VALUES (500, 1, 'bookmark', 0, 0, 1, 1);` + setup); err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err := restoreItems(tx, backup, map[string]int{"a": 1}, 1, nil); err != nil {
		return nil, nil, err
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	ids := map[string]int{}
	rows, err := db.Query(`SELECT id, json_extract(content, '$.label') FROM items`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id int
		var label *string
		if err := rows.Scan(&id, &label); err != nil {
			t.Fatal(err)
		}
		if label != nil {
			ids[*label] = id
		}
	}
	rows.Close()
	content := func(label string) string {
		var c string
		if err := db.QueryRow(`SELECT content FROM items WHERE id = ?`, ids[label]).Scan(&c); err != nil {
			t.Fatal(err)
		}
		return c
	}
	return ids, content, nil
}

func TestARestoreKeepsTheServicesAMonitoringWidgetShows(t *testing.T) {
	backup := BackupData{Items: []BackupItem{
		{ID: 10, Owner: "a", Type: "bookmark", W: 1, H: 1, Content: new(`{"label":"one"}`)},
		{ID: 11, Owner: "a", Type: "bookmark", W: 1, H: 1, Content: new(`{"label":"two"}`)},
		{ID: 12, Owner: "a", Type: "widget", W: 2, H: 2, Content: new(`{"label":"mon","widgetId":"monitor","items":[11,10],"itemOrder":[11,10],"refreshSec":30}`)},
		// A selection naming only a bookmark that is no longer there stays a
		// selection: empty would mean "every service".
		{ID: 13, Owner: "a", Type: "widget", W: 2, H: 2, Content: new(`{"label":"gone","widgetId":"monitor","items":[999]}`)},
		{ID: 14, Owner: "a", Type: "widget", W: 2, H: 2, Content: new(`{"label":"other","widgetId":"clock","items":[10]}`)},
	}}
	ids, content, err := restoreInto(t, backup, "")
	if err != nil {
		t.Fatal(err)
	}
	type monitor struct {
		Items      []int `json:"items"`
		ItemOrder  []int `json:"itemOrder"`
		RefreshSec int   `json:"refreshSec"`
	}
	read := func(label string) (m monitor) {
		if err := json.Unmarshal([]byte(content(label)), &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	m, gone, other := read("mon"), read("gone"), read("other")
	want := []int{ids["two"], ids["one"]}
	if !slices.Equal(m.Items, want) || !slices.Equal(m.ItemOrder, want) || m.RefreshSec != 30 {
		t.Errorf("the widget shows %v in order %v (refresh %d), want %v", m.Items, m.ItemOrder, m.RefreshSec, want)
	}
	if len(gone.Items) != 1 || gone.Items[0] >= 0 {
		t.Errorf("a selection of a missing service became %v: it must name no item, and not be empty", gone.Items)
	}
	if !slices.Equal(other.Items, []int{10}) {
		t.Errorf("another widget's content was rewritten: %v", other.Items)
	}
}

func TestARestoreThatCannotPutAnItemInItsSectionFails(t *testing.T) {
	parent := 10
	backup := BackupData{Items: []BackupItem{
		{ID: 10, Owner: "a", Type: "section", W: 4, H: 4, Content: new(`{"title":"s"}`)},
		{ID: 11, Owner: "a", Type: "bookmark", ParentID: &parent, W: 1, H: 1, Content: new(`{"label":"in"}`)},
	}}
	if _, _, err := restoreInto(t, backup, `CREATE TRIGGER no_parent BEFORE UPDATE OF parent_id ON items BEGIN SELECT RAISE(ABORT, 'no'); END;`); err == nil {
		t.Error("the restore went through with an item left out of its section")
	}
}
