package api_test

// What can be downloaded can be restored: the two share one ceiling, above the
// general one for request bodies, and past it each says so.

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// bigBackup is a server whose backup is about 20 MiB, as a few accounts with
// large backgrounds and logos make it, behind the same body limit as in
// production.
func bigBackup(t *testing.T) (url string, signIn func() *http.Cookie, done func()) {
	server, db, cleanup := setupTestServer(t)
	createUser(t, db, "adminBig", "password", "admin")
	if _, err := db.Exec(`UPDATE users SET dashboard_background = ? WHERE username = 'adminBig'`,
		"data:image/png;base64,"+strings.Repeat("A", 20<<20)); err != nil {
		t.Fatal(err)
	}
	limited := httptest.NewServer(middleware.LimitBody(server.Config.Handler))
	signIn = func() *http.Cookie { return loginAndGetCookie(t, server, "adminBig", "password") }
	return limited.URL, signIn, func() { limited.Close(); cleanup() }
}

func TestABackupLargerThanTheGeneralBodyLimitRestores(t *testing.T) {
	url, signIn, done := bigBackup(t)
	defer done()
	cookie := signIn()
	for _, filePassword := range []string{"", "file-password"} {
		file := downloadBackup(t, url, cookie, "password", filePassword)
		if len(file) < 20<<20 {
			t.Fatalf("the test's backup is only %d bytes", len(file))
		}
		status, body := restoreBackup(t, url, cookie, "password", file, filePassword)
		if status != http.StatusOK {
			t.Fatalf("restoring a %d MB backup (password %q): %d %s", len(file)>>20, filePassword, status, body)
		}
		cookie = signIn() // a restore signs everyone out
	}
}

func TestABackupTooLargeToRestoreIsRefusedBothWays(t *testing.T) {
	url, signIn, done := bigBackup(t)
	defer done()
	cookie := signIn()
	defer api.SetMaxBackupBytes(10 << 20)()

	req := backupRequest(url, "password", "")
	req.AddCookie(cookie)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	out, _ := io.ReadAll(io.LimitReader(resp.Body, 200))
	resp.Body.Close()
	if resp.StatusCode != http.StatusRequestEntityTooLarge || strings.TrimSpace(string(out)) != "backup.too_large" {
		t.Errorf("downloading a backup that could not be restored: %d %.80s", resp.StatusCode, out)
	}

	status, body := restoreBackup(t, url, cookie, "password", make([]byte, 12<<20), "")
	if status != http.StatusRequestEntityTooLarge || body != "backup.too_large" {
		t.Errorf("restoring a file past the limit: %d %.80s", status, body)
	}
}
