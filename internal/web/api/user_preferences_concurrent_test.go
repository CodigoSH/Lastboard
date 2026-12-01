package api_test

import (
	"net/http"
	"strings"
	"sync"
	"testing"
)

// A request names only what changes, and what it does not name is kept. Keeping it must not mean writing back the
// value read a moment before, over another request saved in between.
func TestUpdatePreferences_ChangesSentAtOnceAreAllKept(t *testing.T) {
	server, db, cleanup := setupFullServer(t)
	defer cleanup()

	createUser(t, db.DB, "alice", "password", "user")
	s := doLogin(t, server.URL, "alice", "password")

	rounds := []struct{ language, theme, unit, name string }{
		{"es", "light", "imperial", "Round A"},
		{"fr", "dark", "metric", "Round B"},
	}
	for i := 0; i < 40; i++ {
		want := rounds[i%2]
		bodies := []string{
			`{"language":"` + want.language + `"}`,
			`{"theme":"` + want.theme + `"}`,
			`{"unit_system":"` + want.unit + `"}`,
			`{"project_name":"` + want.name + `"}`,
		}
		codes := make([]int, len(bodies))
		start := make(chan struct{})
		var wg sync.WaitGroup
		for n, body := range bodies {
			req, err := http.NewRequest("POST", server.URL+"/api/user/preferences", strings.NewReader(body))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Content-Type", "application/json")
			s.attach(req)
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				resp, err := http.DefaultClient.Do(req)
				if err != nil {
					return
				}
				resp.Body.Close()
				codes[n] = resp.StatusCode
			}()
		}
		close(start)
		wg.Wait()

		for n, code := range codes {
			if code != http.StatusOK {
				t.Fatalf("round %d, request %s: status %d", i, bodies[n], code)
			}
		}
		for column, value := range map[string]string{
			"language": want.language, "theme": want.theme, "unit_system": want.unit, "project_name": want.name,
		} {
			if got := prefString(t, db.DB, "alice", column); got != value {
				t.Fatalf("round %d: %s = %q after saving %q: another request wrote the old value back", i, column, got, value)
			}
		}
	}
}
