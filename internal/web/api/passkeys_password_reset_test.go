package api_test

import (
	"database/sql"
	"net/http"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/webauthn"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/webauthn/softkey"
)

func userIDOf(t *testing.T, db *sql.DB, name string) int {
	t.Helper()
	var id int
	if err := db.QueryRow(`SELECT id FROM users WHERE username = ?`, name).Scan(&id); err != nil {
		t.Fatal(err)
	}
	return id
}

func countRows(t *testing.T, db *sql.DB, query string, args ...any) int {
	t.Helper()
	var n int
	if err := db.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// resetBy is the administrator saving a member's account from the users panel.
func resetBy(t *testing.T, base string, admin *userSession, id int, name, newPassword, adminPassword string) (int, string) {
	t.Helper()
	code, body, _ := at(t, pkHost, admin, "PUT", base+"/api/users", map[string]any{
		"id": id, "username": name, "password": newPassword, "admin_password": adminPassword,
	})
	return code, string(body)
}

// A passkey signs in with no password, so a new password given by the
// administrator takes the account's passkeys with it: otherwise whoever had got
// in and added one went on getting in.
func TestANewPasswordFromTheAdministratorRemovesTheAccountsPasskeys(t *testing.T) {
	server, db := setupPasskeyServer(t)
	createUser(t, db.DB, "boss", "bosspass123", "admin")
	createUser(t, db.DB, "ana", "anapass123", "user")
	createUser(t, db.DB, "bob", "bobpass1234", "user")
	keys := map[string]*softkey.Key{}
	sessions := map[string]*userSession{}
	for name, pass := range map[string]string{"boss": "bosspass123", "ana": "anapass123", "bob": "bobpass1234"} {
		keys[name], sessions[name] = softkey.New(webauthn.AlgES256), doLogin(t, server.URL, name, pass)
		if code, body := addPasskey(t, server.URL, sessions[name], keys[name], pkBoth, pkOrigin, pkHost); code != http.StatusCreated {
			t.Fatalf("%s adding a passkey = %d %s", name, code, body)
		}
	}
	// One more being added at that moment.
	if code, body, _ := at(t, pkHost, sessions["ana"], "POST", server.URL+"/api/passkeys/register/begin",
		map[string]string{"current_password": "anapass123"}); code != http.StatusOK {
		t.Fatalf("register/begin = %d %s", code, body)
	}
	admin, ana := sessions["boss"], userIDOf(t, db.DB, "ana")
	signsIn := func(name string) bool {
		code, _, s := finish(t, server.URL, signIn(t, server.URL, keys[name], pkBoth, pkOrigin, pkHost))
		if _, err := db.DB.Exec(`DELETE FROM login_attempts`); err != nil {
			t.Fatal(err)
		}
		return code == http.StatusOK && s != nil
	}

	// Saving the account without a password leaves them, and so does a reset
	// that is refused.
	if code, body := resetBy(t, server.URL, admin, ana, "ana", "", ""); code != http.StatusOK {
		t.Fatalf("saving without a password = %d %s", code, body)
	}
	if code, _ := resetBy(t, server.URL, admin, ana, "ana", "anapass456", "not the admin's"); code == http.StatusOK {
		t.Fatal("a reset with a wrong administrator password was accepted")
	}
	if !signsIn("ana") {
		t.Fatal("ana's passkey stopped working with her password unchanged")
	}

	if code, body := resetBy(t, server.URL, admin, ana, "ana", "anapass456", "bosspass123"); code != http.StatusOK {
		t.Fatalf("the reset = %d %s", code, body)
	}
	if signsIn("ana") {
		t.Error("ana's old passkey still signs in after her password was reset")
	}
	if n := countRows(t, db.DB, `SELECT COUNT(*) FROM passkey_challenges WHERE user_id = ?`, ana); n != 0 {
		t.Errorf("%d passkeys of ana's were left half added", n)
	}
	for _, other := range []string{"bob", "boss"} {
		if !signsIn(other) {
			t.Errorf("%s lost a passkey to somebody else's reset", other)
		}
	}
}

// The password and the passkeys change together or not at all.
func TestAResetThatCannotRemoveThePasskeysChangesNothing(t *testing.T) {
	server, db := setupPasskeyServer(t)
	createUser(t, db.DB, "boss", "bosspass123", "admin")
	createUser(t, db.DB, "ana", "anapass123", "user")
	k := softkey.New(webauthn.AlgES256)
	addPasskey(t, server.URL, doLogin(t, server.URL, "ana", "anapass123"), k, pkBoth, pkOrigin, pkHost)
	if _, err := db.DB.Exec(`CREATE TRIGGER keep_passkeys BEFORE DELETE ON user_passkeys
		BEGIN SELECT RAISE(ABORT, 'no'); END`); err != nil {
		t.Fatal(err)
	}
	code, _ := resetBy(t, server.URL, doLogin(t, server.URL, "boss", "bosspass123"), userIDOf(t, db.DB, "ana"), "ana", "anapass456", "bosspass123")
	if code == http.StatusOK {
		t.Error("the reset was reported as done")
	}
	doLogin(t, server.URL, "ana", "anapass123") // fails the test if the password changed
}

// resetDuring has the password change at the exact moment a statement runs, as
// if the administrator's reset had landed in the middle of that request.
func resetDuring(t *testing.T, db *sql.DB, event string) {
	t.Helper()
	if _, err := db.Exec(`CREATE TRIGGER reset_meanwhile ` + event + `
		BEGIN UPDATE users SET password_version = password_version + 1 WHERE username = 'ana'; END`); err != nil {
		t.Fatal(err)
	}
}

// A passkey sign-in that was being checked when the password was reset opens
// nothing that outlives the reset.
func TestAPasskeySignInOvertakenByAResetDoesNotLast(t *testing.T) {
	server, db := setupPasskeyServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	k := softkey.New(webauthn.AlgES256)
	addPasskey(t, server.URL, doLogin(t, server.URL, "ana", "anapass123"), k, pkBoth, pkOrigin, pkHost)
	answer := signIn(t, server.URL, k, pkBoth, pkOrigin, pkHost)
	resetDuring(t, db.DB, `AFTER UPDATE OF sign_count ON user_passkeys`)
	_, _, session := finish(t, server.URL, answer)
	if session != nil {
		if code, _, _ := at(t, pkHost, session, "GET", server.URL+"/api/me", nil); code == http.StatusOK {
			t.Error("the session opened with the passkey survived the reset")
		}
	}
}

// The same for the second step of signing in with the password.
func TestASecondStepOvertakenByAResetDoesNotLast(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	_, recovery := turnOn(t, doLogin(t, server.URL, "ana", "anapass123"), server.URL)
	challenge := passwordStep(t, server.URL, "ana", "anapass123")
	resetDuring(t, db.DB, `AFTER DELETE ON login_challenges`)
	_, session := codeStep(t, server.URL, challenge, recovery[0])
	if session != nil {
		if code, _ := send(t, session, "GET", server.URL+"/api/2fa", ""); code == http.StatusOK {
			t.Error("the session the second step opened survived the reset")
		}
	}
}

// A passkey whose registration was being checked when the password was reset is
// not kept: it would have been written after the reset removed the others.
func TestAPasskeyAddedWhileTheResetLandsIsNotKept(t *testing.T) {
	server, db := setupPasskeyServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	s := doLogin(t, server.URL, "ana", "anapass123")
	resetDuring(t, db.DB, `AFTER DELETE ON passkey_challenges`)
	code, body := addPasskey(t, server.URL, s, softkey.New(webauthn.AlgES256), pkBoth, pkOrigin, pkHost)
	if code == http.StatusCreated {
		t.Errorf("the passkey was added: %d %s", code, body)
	}
	if n := countRows(t, db.DB, `SELECT COUNT(*) FROM user_passkeys`); n != 0 {
		t.Errorf("%d passkeys kept", n)
	}
}
