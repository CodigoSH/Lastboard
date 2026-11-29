package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/totp"
)

// burst sends the same request many times at the same instant and counts the
// answers by their text.
func burst(tries int, request func() (*http.Request, error)) map[string]int {
	var wg sync.WaitGroup
	answers := make(chan string, tries)
	start := make(chan struct{})
	for range tries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			req, err := request()
			<-start
			if err != nil {
				answers <- err.Error()
				return
			}
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				answers <- err.Error()
				return
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			answers <- strings.TrimSpace(string(body))
		}()
	}
	close(start)
	wg.Wait()
	close(answers)
	seen := map[string]int{}
	for a := range answers {
		seen[a]++
	}
	return seen
}

// The sign-in page looks at five passwords from an address, also when they
// arrive together.
func TestTheSignInLooksAtFivePasswordsEvenAtOnce(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	seen := burst(30, func() (*http.Request, error) {
		return http.NewRequest("POST", server.URL+"/api/login",
			strings.NewReader(`{"username":"ana","password":"not-the-password"}`))
	})
	if looked := seen["auth.invalid_credentials"]; looked > 5 {
		t.Errorf("%d passwords were looked at, want 5 at the most: %v", looked, seen)
	} else if looked == 0 {
		t.Errorf("no password was looked at, so this proves nothing: %v", seen)
	}
}

// Asking again for the password of the signed-in account has the same limit, so
// a stolen session cannot guess it in bursts.
func TestAConfirmationLooksAtFivePasswordsEvenAtOnce(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	session := doLogin(t, server.URL, "ana", "anapass123")
	seen := burst(30, func() (*http.Request, error) {
		req, err := http.NewRequest("POST", server.URL+"/api/2fa/disable",
			strings.NewReader(`{"current_password":"not-the-password"}`))
		if err == nil {
			session.attach(req)
		}
		return req, err
	})
	if looked := seen["error.current_password_incorrect"]; looked > 5 {
		t.Errorf("%d passwords were looked at, want 5 at the most: %v", looked, seen)
	} else if looked == 0 {
		t.Errorf("no password was looked at, so this proves nothing: %v", seen)
	}
}

// The try is reserved before the password is looked at, and a right password
// gives it back: after four mistakes the fifth still signs in.
func TestTheRightPasswordAfterFourMistakesSignsIn(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	for range 4 {
		send(t, nil, "POST", server.URL+"/api/login", `{"username":"ana","password":"not-the-password"}`)
	}
	if code, body := send(t, nil, "POST", server.URL+"/api/login", `{"username":"ana","password":"anapass123"}`); code != http.StatusOK {
		t.Fatalf("the right password after four mistakes = %d %s", code, body)
	}
}

// With a second step the right password clears nothing yet, so it has to give
// its own try back or the code step finds the address locked.
func TestTheRightPasswordAfterFourMistakesStillAsksForTheCode(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	secret, _ := turnOn(t, doLogin(t, server.URL, "ana", "anapass123"), server.URL)
	for range 4 {
		send(t, nil, "POST", server.URL+"/api/login", `{"username":"ana","password":"not-the-password"}`)
	}
	challenge := passwordStep(t, server.URL, "ana", "anapass123")
	// Only its own try came back: the four mistakes still stand until the code.
	var count int
	if err := db.QueryRow(`SELECT count FROM login_attempts`).Scan(&count); err != nil || count != 4 {
		t.Errorf("after the password step the address counts %d (%v), want 4", count, err)
	}
	// The code one period ahead: the one used to turn it on is spent.
	if code, s := codeStep(t, server.URL, challenge, totp.Code(secret, time.Now().Add(totp.Period))); code != http.StatusOK || s == nil {
		t.Fatalf("the code after four wrong passwords = %d, want a session", code)
	}
}

// A sign-in waiting for its code belongs to the password it was given for.
// Changing the password, or closing the account's other sessions, ends it: a
// right code no longer completes it.
func TestAChangeOfPasswordEndsASignInWaitingForItsCode(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	secret, _ := turnOn(t, doLogin(t, server.URL, "ana", "anapass123"), server.URL)
	challenge := passwordStep(t, server.URL, "ana", "anapass123")
	if _, err := db.Exec(`UPDATE users SET password_version = password_version + 1 WHERE username = 'ana'`); err != nil {
		t.Fatal(err)
	}
	if code, s := codeStep(t, server.URL, challenge, totp.Code(secret, time.Now().Add(totp.Period))); code != http.StatusUnauthorized || s != nil {
		t.Errorf("a code for a sign-in begun before the change = %d (session %v), want 401 and none", code, s != nil)
	}
	// And a sign-in begun after it still works, with the same code: the refused
	// one was turned away before the code was looked at.
	again := passwordStep(t, server.URL, "ana", "anapass123")
	if code, s := codeStep(t, server.URL, again, totp.Code(secret, time.Now().Add(totp.Period))); code != http.StatusOK || s == nil {
		t.Errorf("a sign-in begun after the change = %d, want a session", code)
	}
}

// Signing into one's own account does not wipe the address's count: whoever has
// an account could otherwise guess somebody else's password four at a time,
// for ever, with a sign-in of their own in between.
func TestOwnSignInDoesNotResetTheAddressCount(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "boss", "bosspass123", "admin")
	createUser(t, db.DB, "ana", "anapass123", "user")
	seen := map[int]int{}
	for range 4 {
		for range 4 {
			code, _ := send(t, nil, "POST", server.URL+"/api/login", `{"username":"boss","password":"a-guess"}`)
			seen[code]++
		}
		send(t, nil, "POST", server.URL+"/api/login", `{"username":"ana","password":"anapass123"}`)
	}
	if seen[http.StatusTooManyRequests] == 0 {
		t.Errorf("sixteen guesses with own sign-ins between them answered %v, want the address locked", seen)
	}
}

// Turning the second step on takes a code from the secret just drawn. Guessed
// with only a session, it would put a secret the owner never saved in force:
// wrong codes there count and lock like any other, and a secret left half set
// up runs out.
func TestTurningItOnCannotBeGuessed(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	s := doLogin(t, server.URL, "ana", "anapass123")
	if code, body := send(t, s, "POST", server.URL+"/api/2fa/setup", withPassword(s.password)); code != http.StatusOK {
		t.Fatalf("setup = %d %s", code, body)
	}
	seen := map[int]int{}
	for range 8 {
		code, _ := send(t, s, "POST", server.URL+"/api/2fa/enable", `{"code":"000000"}`)
		seen[code]++
	}
	if seen[http.StatusBadRequest] > 5 || seen[http.StatusTooManyRequests] == 0 {
		t.Errorf("eight wrong codes answered %v, want five looked at and the rest refused", seen)
	}

	// A secret drawn long ago is no longer the one being scanned.
	server2, db2 := setupTwoFactorServer(t)
	createUser(t, db2.DB, "luis", "luispass123", "user")
	s2 := doLogin(t, server2.URL, "luis", "luispass123")
	_, body := send(t, s2, "POST", server2.URL+"/api/2fa/setup", withPassword(s2.password))
	var setup struct{ Secret string }
	json.Unmarshal([]byte(body), &setup)
	secret, _ := totp.DecodeSecret(setup.Secret)
	db2.Exec(`UPDATE user_totp SET created_at = ?`, time.Now().Add(-time.Hour).Unix())
	if code, body := send(t, s2, "POST", server2.URL+"/api/2fa/enable", fmt.Sprintf(`{"code":%q}`, totp.Code(secret, time.Now()))); code != http.StatusConflict {
		t.Errorf("the right code for a secret drawn an hour ago = %d %s, want 409", code, body)
	}
}

// A right password is no failure also when the server then fails: trying again
// must not lock the address.
func TestAServerErrorAfterTheRightPasswordCountsNoFailure(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	turnOn(t, doLogin(t, server.URL, "ana", "anapass123"), server.URL)
	if _, err := db.Exec(`DROP TABLE login_challenges`); err != nil {
		t.Fatal(err)
	}
	for try := range 7 {
		code, body := send(t, nil, "POST", server.URL+"/api/login", `{"username":"ana","password":"anapass123"}`)
		if code != http.StatusInternalServerError {
			t.Fatalf("try %d = %d %s, want the server's own error every time", try+1, code, body)
		}
	}
}

// Five wrong codes end a challenge, also when they arrive together. The count
// used to be raised after the code had been looked at, so every request that got
// in before the fifth failure was written had its guess checked.
func TestAChallengeLooksAtFiveCodesEvenAtOnce(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	secret, _ := turnOn(t, doLogin(t, server.URL, "ana", "anapass123"), server.URL)
	challenge := passwordStep(t, server.URL, "ana", "anapass123")
	wrong := "999999"
	if wrong == totp.Code(secret, time.Now()) {
		wrong = "888888"
	}

	const tries = 30
	var wg sync.WaitGroup
	answers := make(chan string, tries)
	start := make(chan struct{})
	for range tries {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			resp, err := http.Post(server.URL+"/api/login/2fa", "application/json",
				strings.NewReader(fmt.Sprintf(`{"challenge":%q,"code":%q}`, challenge, wrong)))
			if err != nil {
				answers <- err.Error()
				return
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			answers <- strings.TrimSpace(string(body))
		}()
	}
	close(start)
	wg.Wait()
	close(answers)

	seen := map[string]int{}
	for a := range answers {
		seen[a]++
	}
	// "invalid_code" is the answer to a code that was looked at.
	if looked := seen["auth.invalid_code"]; looked > 5 {
		t.Errorf("%d codes were looked at for one challenge, want 5 at the most: %v", looked, seen)
	} else if looked == 0 {
		t.Errorf("no code was looked at, so this proves nothing: %v", seen)
	}
}

// The account's own limit holds as well when the codes arrive together on
// several challenges, which whoever has the password can open.
func TestAnAccountHasFiveCodesLookedAtAcrossChallengesAtOnce(t *testing.T) {
	server, db := setupTwoFactorServer(t)
	createUser(t, db.DB, "ana", "anapass123", "user")
	secret, _ := turnOn(t, doLogin(t, server.URL, "ana", "anapass123"), server.URL)
	var challenges []string
	for range 8 {
		challenges = append(challenges, passwordStep(t, server.URL, "ana", "anapass123"))
	}
	wrong := "999999"
	if wrong == totp.Code(secret, time.Now()) {
		wrong = "888888"
	}
	var wg sync.WaitGroup
	answers := make(chan string, 40)
	start := make(chan struct{})
	for i := range 40 {
		wg.Add(1)
		go func(challenge string) {
			defer wg.Done()
			<-start
			resp, err := http.Post(server.URL+"/api/login/2fa", "application/json",
				strings.NewReader(fmt.Sprintf(`{"challenge":%q,"code":%q}`, challenge, wrong)))
			if err != nil {
				answers <- err.Error()
				return
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			answers <- strings.TrimSpace(string(body))
		}(challenges[i%len(challenges)])
	}
	close(start)
	wg.Wait()
	close(answers)
	seen := map[string]int{}
	for a := range answers {
		seen[a]++
	}
	if looked := seen["auth.invalid_code"]; looked > 5 {
		t.Errorf("%d codes were looked at for one account, want 5 at the most: %v", looked, seen)
	} else if looked == 0 {
		t.Errorf("no code was looked at, so this proves nothing: %v", seen)
	}
}
