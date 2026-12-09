package api_test

import (
	"bytes"
	"io"
	"mime/multipart"
	"net/http"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
)

// A backup taken before service_control existed stores Homelab accounts
// without it. Restored here, they must come back as Homelab with the buttons,
// as an upgrade in place leaves them, and not as Custom without them.
func TestRestoringABackupFromBeforeServiceControlKeepsHomelabAccountsHomelab(t *testing.T) {
	server, db, cleanup := setupTestServer(t)
	defer cleanup()

	createUser(t, db, "owner", "password", "admin")
	createUser(t, db, "ana", "password", "user")
	createUser(t, db, "luis", "password", "user")
	homelab112 := `{"board_edit":true,"board_multiple":true,"board_transfer":true,"icons_internet":true,` +
		`"widget_api":true,"widget_remote_stats":true,"network_local":true,"docker":2,"proxmox":2,` +
		`"watch_status":true,"watch_monitor":true,"watch_alerts":true,"server_telemetry":true}`
	standard112 := `{"board_edit":true,"board_multiple":true,"board_transfer":true,"icons_internet":true,` +
		`"widget_api":true,"widget_remote_stats":false,"network_local":false,"docker":0,"proxmox":0,` +
		`"watch_status":true,"watch_monitor":false,"watch_alerts":false,"server_telemetry":true}`
	for name, grants := range map[string]string{"ana": homelab112, "luis": standard112} {
		if _, err := db.Exec(`INSERT INTO user_access (user_id, grants) SELECT id, ? FROM users WHERE username = ?
			ON CONFLICT (user_id) DO UPDATE SET grants = excluded.grants`, grants, name); err != nil {
			t.Fatal(err)
		}
	}
	cookie := loginAndGetCookie(t, server, "owner", "password")

	req := backupRequest(server.URL, "password", "")
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	blob, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if !bytes.Contains(blob, []byte(`widget_remote_stats\":true`)) || bytes.Contains(blob, []byte("service_control")) {
		t.Fatal("the backup does not carry the old text this test is about")
	}

	var b bytes.Buffer
	writer := multipart.NewWriter(&b)
	writer.WriteField("current_password", "password")
	part, _ := writer.CreateFormFile("backup_file", "backup.json")
	part.Write(blob)
	writer.Close()
	r, _ := http.NewRequest("POST", server.URL+"/api/system/restore", &b)
	r.AddCookie(cookie)
	r.AddCookie(&http.Cookie{Name: "csrf_token", Value: "test-csrf-token"})
	r.Header.Set("X-CSRF-Token", "test-csrf-token")
	r.Header.Set("Content-Type", writer.FormDataContentType())
	rr, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer rr.Body.Close()
	if rr.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(rr.Body)
		t.Fatalf("restore: %d %s", rr.StatusCode, body)
	}

	for name, want := range map[string]string{"ana": access.ProfileHomelab, "luis": access.ProfileStandard} {
		var raw string
		if err := db.QueryRow(`SELECT a.grants FROM user_access a JOIN users u ON u.id = a.user_id
			WHERE u.username = ?`, name).Scan(&raw); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		g := access.Decode(raw)
		if got := access.ProfileOf(g); got != want {
			t.Errorf("%s came back as %s, want %s (%s)", name, got, want, raw)
		}
		if g.Allows(access.ServiceControl) != (want == access.ProfileHomelab) {
			t.Errorf("%s: service_control = %v", name, g.Allows(access.ServiceControl))
		}
	}
}
