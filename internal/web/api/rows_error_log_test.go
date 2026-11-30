package api

import (
	"strings"
	"testing"
	"time"
)

// A list that stops half way is not an error anyone sees by itself: the accounts
// after the break would just go unchecked, and the log has to say why.
func TestAListOfAccountsCutShortIsLogged(t *testing.T) {
	r := newAlertRig(t)
	for _, q := range []string{
		`INSERT INTO users (id, username, password, role) VALUES (901, 'a', 'x', 'user'), (902, 'b', 'x', 'user')`,
		`ALTER TABLE users RENAME TO users_real`,
		`CREATE VIEW users AS SELECT CASE WHEN id = 902 THEN abs(-9223372036854775807 - 1) ELSE id END AS id FROM users_real`,
	} {
		if _, err := r.m.store.DB.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	logs := captureLogs(t)

	got := r.m.userIDs()

	if len(got) == 0 {
		t.Error("the accounts read before the break were thrown away")
	}
	if !strings.Contains(logs.String(), "integer overflow") {
		t.Errorf("nothing in the log says the list was cut short:\n%s", logs)
	}
}

func TestAnAccountThatCannotBeReadIsLogged(t *testing.T) {
	r := newAlertRig(t)
	for _, q := range []string{
		`ALTER TABLE users RENAME TO users_real`,
		`CREATE VIEW users AS SELECT 'not a number' AS id`,
	} {
		if _, err := r.m.store.DB.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	logs := captureLogs(t)

	r.m.userIDs()

	if !strings.Contains(logs.String(), "listing accounts failed") {
		t.Errorf("nothing in the log says an account was left out:\n%s", logs)
	}
}

func TestAPruneCutShortIsLogged(t *testing.T) {
	db, _ := setupTestDB(t)
	for _, q := range []string{
		`INSERT INTO login_attempts (ip, count, first_seen) VALUES ('a', 1, '2000-01-01 00:00:00+00:00'), ('b', 1, '2000-01-01 00:00:00+00:00')`,
		`ALTER TABLE login_attempts RENAME TO login_attempts_real`,
		`CREATE VIEW login_attempts AS SELECT CASE WHEN ip = 'b' THEN abs(-9223372036854775807 - 1) ELSE ip END AS ip, first_seen, locked_until FROM login_attempts_real`,
	} {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	logs := captureLogs(t)

	pruneAttempts(db, time.Now())

	if !strings.Contains(logs.String(), "integer overflow") {
		t.Errorf("nothing in the log says the pruning was cut short:\n%s", logs)
	}
}
