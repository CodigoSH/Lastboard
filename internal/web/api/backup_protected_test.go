package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"
)

// backupRequest is how the page asks for a backup: a POST carrying the
// administrator's own password, and the one that closes the file (empty for
// the plain file). The caller adds the session cookie.
func backupRequest(serverURL, account, filePassword string) *http.Request {
	body, _ := json.Marshal(map[string]string{"current_password": account, "password": filePassword})
	req, _ := http.NewRequest(http.MethodPost, serverURL+"/api/system/backup", bytes.NewReader(body))
	req.AddCookie(&http.Cookie{Name: "csrf_token", Value: "test-csrf-token"})
	req.Header.Set("X-CSRF-Token", "test-csrf-token")
	return req
}

func downloadBackup(t *testing.T, serverURL string, cookie *http.Cookie, account, filePassword string) []byte {
	t.Helper()
	req := backupRequest(serverURL, account, filePassword)
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("backup: %d %s", resp.StatusCode, out)
	}
	return out
}

func restoreBackup(t *testing.T, serverURL string, cookie *http.Cookie, account string, file []byte, password string) (int, string) {
	t.Helper()
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	w.WriteField("current_password", account)
	part, _ := w.CreateFormFile("backup_file", "backup.json")
	part.Write(file)
	if password != "" {
		w.WriteField("password", password)
	}
	w.Close()

	req, _ := http.NewRequest("POST", serverURL+"/api/system/restore", &b)
	req.AddCookie(cookie)
	req.AddCookie(&http.Cookie{Name: "csrf_token", Value: "test-csrf-token"})
	req.Header.Set("X-CSRF-Token", "test-csrf-token")
	req.Header.Set("Content-Type", w.FormDataContentType())
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	out, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, strings.TrimSpace(string(out))
}

const testProxmoxHosts = `[{"id":"h1","name":"lab","url":"https://pve:8006","token_id":"root@pam!lb","secret":"tok-123"}]`

// A protected backup is unreadable without the password, refuses a wrong one
// with a message that says so, and brings back everything — including the
// Proxmox token the plain backup never used to carry.
func TestProtectedBackupRoundTrip(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()

	createUser(t, db, "adminProtected", "password", "admin")
	if _, err := db.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (1, 'widget', 1, 1, 2, 2, '{"headers":{"X-Api-Key":"sonarr-key-777"}}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (1, 'proxmox_hosts', ?)`, testProxmoxHosts); err != nil {
		t.Fatal(err)
	}
	db.Exec(`INSERT OR REPLACE INTO user_settings (user_id, key, value) VALUES (1, 'monitoring_notify_token', 'ntfy-secret-555'), (1, 'monitoring_interval_sec', '45')`)
	cookie := loginAndGetCookie(t, server, "adminProtected", "password")

	sealed := downloadBackup(t, server.URL, cookie, "password", "hunter2 hunter2")
	for _, leak := range []string{"adminProtected", "sonarr-key-777", "tok-123", "ntfy-secret-555"} {
		if bytes.Contains(sealed, []byte(leak)) {
			t.Fatalf("the protected file contains %q in the clear", leak)
		}
	}

	// Lose everything the backup holds.
	db.Exec("DELETE FROM items")
	db.Exec("DELETE FROM user_settings")

	if code, msg := restoreBackup(t, server.URL, cookie, "password", sealed, ""); code != http.StatusBadRequest || msg != "backup.password_required" {
		t.Errorf("no password: got %d %q", code, msg)
	}
	if code, msg := restoreBackup(t, server.URL, cookie, "password", sealed, "not it"); code != http.StatusUnauthorized || msg != "backup.wrong_password" {
		t.Errorf("wrong password: got %d %q", code, msg)
	}
	var n int
	db.QueryRow("SELECT COUNT(*) FROM items").Scan(&n)
	if n != 0 {
		t.Fatalf("a refused restore still wrote %d items", n)
	}

	if code, msg := restoreBackup(t, server.URL, cookie, "password", sealed, "hunter2 hunter2"); code != http.StatusOK {
		t.Fatalf("right password: got %d %q", code, msg)
	}
	db.QueryRow("SELECT COUNT(*) FROM items").Scan(&n)
	if n != 1 {
		t.Errorf("items after restore: %d, want 1", n)
	}
	var hosts string
	db.QueryRow(`SELECT s.value FROM user_settings s JOIN users u ON u.id = s.user_id
		WHERE u.username = 'adminProtected' AND s.key = 'proxmox_hosts'`).Scan(&hosts)
	if hosts != testProxmoxHosts {
		t.Errorf("Proxmox hosts after restore = %q, want the token back", hosts)
	}
	for key, want := range map[string]string{"monitoring_notify_token": "ntfy-secret-555", "monitoring_interval_sec": "45"} {
		var got string
		db.QueryRow(`SELECT s.value FROM user_settings s JOIN users u ON u.id = s.user_id
			WHERE u.username = 'adminProtected' AND s.key = ?`, key).Scan(&got)
		if got != want {
			t.Errorf("%s after restore = %q, want %q", key, got, want)
		}
	}
}

// Without a password to close it the file is the plain backup, with the
// Proxmox hosts in it.
func TestPlainBackupStillWorksAndCarriesProxmox(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()

	createUser(t, db, "adminPlain", "password", "admin")
	db.Exec(`INSERT OR REPLACE INTO system_settings (key, value) VALUES ('proxmox_hosts', ?)`, testProxmoxHosts)
	cookie := loginAndGetCookie(t, server, "adminPlain", "password")

	file := downloadBackup(t, server.URL, cookie, "password", "")
	var parsed struct {
		Encrypted bool              `json:"encrypted"`
		Users     []any             `json:"users"`
		Settings  map[string]string `json:"settings"`
	}
	if err := json.Unmarshal(file, &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed.Encrypted || len(parsed.Users) != 1 {
		t.Errorf("not a plain backup (encrypted=%v users=%d)", parsed.Encrypted, len(parsed.Users))
	}
	if parsed.Settings["proxmox_hosts"] != testProxmoxHosts {
		t.Error("Proxmox hosts missing from the backup")
	}
}

// A backup carries every account's password hash and every service's key, so an
// open session is not enough to take one away: it asks for the administrator's
// password, a wrong one counts toward the lockout, and the old way of asking —
// a GET, which carries no password — gets no file at all.
func TestADownloadAsksForTheAdministratorsPassword(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()
	createUser(t, db, "adminTake", "password", "admin")
	cookie := loginAndGetCookie(t, server, "adminTake", "password")

	send := func(req *http.Request) (int, string) {
		t.Helper()
		req.AddCookie(cookie)
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		out, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(out)
	}
	get, _ := http.NewRequest(http.MethodGet, server.URL+"/api/system/backup", nil)
	if code, body := send(get); code != http.StatusBadRequest || strings.Contains(body, "users") {
		t.Errorf("GET = %d %q, want 400 and no file", code, body)
	}
	if code, body := send(backupRequest(server.URL, "", "")); code != http.StatusBadRequest || strings.Contains(body, "users") {
		t.Errorf("no account password = %d %q, want 400 and no file", code, body)
	}
	for i := 0; i < 5; i++ {
		if code, body := send(backupRequest(server.URL, "not it", "")); code != http.StatusUnauthorized || strings.Contains(body, "users") {
			t.Fatalf("a wrong account password = %d %q, want 401 and no file", code, body)
		}
	}
	// Five wrong ones lock the account: the right one waits too.
	if code, _ := send(backupRequest(server.URL, "password", "")); code != http.StatusTooManyRequests {
		t.Errorf("the right password after five wrong ones = %d, want 429", code)
	}
}

// A restore replaces every account, password, second step and passkey with what
// the file says, so an open session is not enough for it: a stolen one could
// write its own way in. It asks for the administrator's password, and a wrong
// one counts toward the lockout like anywhere else.
func TestARestoreAsksForTheAdministratorsPassword(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()
	createUser(t, db, "adminAsk", "password", "admin")
	cookie := loginAndGetCookie(t, server, "adminAsk", "password")
	file := downloadBackup(t, server.URL, cookie, "password", "")
	db.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (1, 'bookmark', 0, 0, 1, 1, '{"label":"after the backup"}')`)

	for account, want := range map[string]int{"": http.StatusBadRequest, "not it": http.StatusUnauthorized} {
		if code, msg := restoreBackup(t, server.URL, cookie, account, file, ""); code != want {
			t.Errorf("restore with account password %q = %d %q, want %d", account, code, msg, want)
		}
	}
	var kept int
	db.QueryRow(`SELECT COUNT(*) FROM items`).Scan(&kept)
	if kept != 1 {
		t.Fatalf("a refused restore changed the data: %d items, want 1", kept)
	}
	// Failures counted against accounts go with the accounts; those against an
	// address stay.
	for _, key := range []string{"account:99", "second-step:99", "second-step:setup:99", "203.0.113.5"} {
		if _, err := db.Exec(`INSERT INTO login_attempts (ip, count, first_seen) VALUES (?, 3, CURRENT_TIMESTAMP)`, key); err != nil {
			t.Fatal(err)
		}
	}
	if code, msg := restoreBackup(t, server.URL, cookie, "password", file, ""); code != http.StatusOK {
		t.Fatalf("restore with the password = %d %q", code, msg)
	}
	db.QueryRow(`SELECT COUNT(*) FROM items`).Scan(&kept)
	if kept != 0 {
		t.Errorf("the restore did not replace the data: %d items, want 0", kept)
	}
	var left []string
	rows, _ := db.Query(`SELECT ip FROM login_attempts WHERE ip NOT LIKE '127.%' ORDER BY ip`)
	for rows.Next() {
		var k string
		rows.Scan(&k)
		left = append(left, k)
	}
	rows.Close()
	if strings.Join(left, ",") != "203.0.113.5" {
		t.Errorf("after a restore the counts are %v, want only the address's (this test's own sign-in address left aside)", left)
	}
}

// A restore writes the settings the backup format names and nothing else, so a
// crafted file cannot set the session secret.
func TestRestoreIgnoresSettingsItDoesNotCarry(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()

	createUser(t, db, "adminScope", "password", "admin")
	cookie := loginAndGetCookie(t, server, "adminScope", "password")

	file := downloadBackup(t, server.URL, cookie, "password", "")
	var doc map[string]any
	json.Unmarshal(file, &doc)
	doc["settings"] = map[string]string{"proxmox_icons": `{}`, "session_secret": "attacker-chosen"}
	crafted, _ := json.Marshal(doc)

	if code, msg := restoreBackup(t, server.URL, cookie, "password", crafted, ""); code != http.StatusOK {
		t.Fatalf("restore: %d %q", code, msg)
	}
	var secret string
	db.QueryRow(`SELECT value FROM system_settings WHERE key = 'session_secret'`).Scan(&secret)
	if secret == "attacker-chosen" {
		t.Error("a restore wrote a setting the backup format does not carry")
	}
}

// The password that closes a backup is not shorter than an account's own: a file
// with every secret on the server is only as safe as its password. An empty one
// still means "no password", and a longer one is taken.
func TestABackupPasswordHasAMinimumLength(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()
	createUser(t, db, "boss", "correcthorse", "admin")
	cookie := loginAndGetCookie(t, server, "boss", "correcthorse")

	for pw, want := range map[string]int{"123": 400, "1234567": 400, "12345678": 200, "ñandú ñandú": 200, "": 200} {
		code, _ := secretReq(t, "POST", server.URL+"/api/system/backup", cookie, `{"current_password":"correcthorse","password":"`+pw+`"}`)
		if code != want {
			t.Errorf("password %q: got %d, want %d", pw, code, want)
		}
	}
}
