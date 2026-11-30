package api

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/totp"
)

// A challenge and the code typed for it are spent together or not at all. A
// challenge whose password has changed leaves the code unspent; a wrong code
// leaves the challenge for its next try; a right one spends both.
func TestACodeIsSpentOnlyWithItsChallenge(t *testing.T) {
	db, _ := setupTestDB(t)
	db.SetMaxOpenConns(1)
	ctx := context.Background()

	res, err := db.Exec(`INSERT INTO users (username, password, role) VALUES ('ana', 'x', 'user')`)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	userID := int(id)
	var version int
	if err := db.QueryRow(`SELECT password_version FROM users WHERE id = ?`, userID).Scan(&version); err != nil {
		t.Fatal(err)
	}
	const code = "ABCD-EFGH-JKLM-NPQR"
	if _, err := db.Exec(`INSERT INTO user_recovery_codes (user_id, code_hash) VALUES (?, ?)`, userID, totp.HashRecoveryCode(code)); err != nil {
		t.Fatal(err)
	}
	challenge := func(hash string, generation int) {
		t.Helper()
		if _, err := db.Exec(`INSERT INTO login_challenges (token_hash, user_id, expires_at, generation) VALUES (?, ?, ?, ?)`,
			hash, userID, time.Now().Add(5*time.Minute).Unix(), generation); err != nil {
			t.Fatal(err)
		}
	}
	unused := func() bool {
		t.Helper()
		var n int
		db.QueryRow(`SELECT COUNT(*) FROM user_recovery_codes WHERE user_id = ? AND used_at IS NULL`, userID).Scan(&n)
		return n == 1
	}
	exists := func(hash string) bool {
		t.Helper()
		var n int
		db.QueryRow(`SELECT COUNT(*) FROM login_challenges WHERE token_hash = ?`, hash).Scan(&n)
		return n == 1
	}

	// Given under a password that has changed since: the right code stays unspent.
	challenge("old", version-1)
	if err := spendSecondStep(ctx, db, "old", userID, code); !errors.Is(err, errChallengeGone) {
		t.Fatalf("a challenge from an older password = %v, want it gone", err)
	}
	if !unused() {
		t.Fatal("a refused challenge spent the code")
	}

	// A wrong code keeps the challenge.
	challenge("now", version)
	if err := spendSecondStep(ctx, db, "now", userID, "ZZZZ-ZZZZ-ZZZZ-ZZZZ"); !errors.Is(err, errCodeRejected) {
		t.Fatalf("a wrong code = %v, want it rejected", err)
	}
	if !exists("now") {
		t.Fatal("a wrong code took the challenge away")
	}

	// The right one spends both.
	if err := spendSecondStep(ctx, db, "now", userID, code); err != nil {
		t.Fatalf("the right code = %v", err)
	}
	if unused() || exists("now") {
		t.Errorf("after a sign-in the code is unused=%v and the challenge is there=%v, want both spent", unused(), exists("now"))
	}
}

// A challenge whose tries have run out is gone before the account's own count is
// touched: whoever sends it again spends nothing of the account's five.
func TestAChallengeWithNoTriesLeftCostsTheAccountNothing(t *testing.T) {
	db, secret := setupTestDB(t)
	db.SetMaxOpenConns(1)
	res, err := db.Exec(`INSERT INTO users (username, password, role) VALUES ('ana', 'x', 'user')`)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	if _, err := db.Exec(`INSERT INTO login_challenges (token_hash, user_id, expires_at, attempts) VALUES (?, ?, ?, ?)`,
		challengeHash("spent"), id, time.Now().Add(5*time.Minute).Unix(), challengeAttempts); err != nil {
		t.Fatal(err)
	}
	h := NewAuthHandler(db, secret)
	w := httptest.NewRecorder()
	h.LoginSecondStep(w, httptest.NewRequest(http.MethodPost, "/api/login/2fa", strings.NewReader(`{"challenge":"spent","code":"123456"}`)))
	if w.Code != http.StatusUnauthorized || !strings.Contains(w.Body.String(), "auth.challenge_expired") {
		t.Fatalf("a challenge with no tries left = %d %q, want 401 auth.challenge_expired", w.Code, w.Body.String())
	}
	var counted int
	db.QueryRow(`SELECT COUNT(*) FROM login_attempts WHERE ip = ?`, secondStepAttemptKey(int(id))).Scan(&counted)
	if counted != 0 {
		t.Error("the account's count was spent on a challenge that had no tries left")
	}
}
