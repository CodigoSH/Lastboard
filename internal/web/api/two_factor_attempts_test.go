package api_test

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/totp"
)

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
