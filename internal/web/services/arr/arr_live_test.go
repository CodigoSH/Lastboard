package arr

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealServer reads every view of a real Sonarr and a real Radarr, kept
// for tests, checks their feeds and searches for the first thing that is missing.
// It runs only when told where:
//
//	LASTBOARD_TEST_SONARR_URL=http://127.0.0.1:8989 LASTBOARD_TEST_SONARR_KEY=… \
//	LASTBOARD_TEST_RADARR_URL=http://127.0.0.1:7878 LASTBOARD_TEST_RADARR_KEY=… \
//	go test -v -run Real ./internal/web/services/arr/
func TestAgainstARealServer(t *testing.T) {
	for _, a := range []adapter{sonarr, radarr} {
		t.Run(a.id, func(t *testing.T) {
			env := "LASTBOARD_TEST_" + strings.ToUpper(a.id)
			c := services.Config{URL: os.Getenv(env + "_URL"), Secrets: map[string]string{"key": os.Getenv(env + "_KEY")}, Show: map[string]bool{}}
			if c.URL == "" {
				t.Skip(env + "_URL is not set")
			}
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
			defer cancel()
			for _, o := range a.Schema().Options {
				c.Show[o.Key] = true
			}
			see := func(values map[string]string) services.View {
				t.Helper()
				c.Values = values
				start := time.Now()
				v, err := a.Read(ctx, c)
				if err != nil {
					t.Fatalf("%v: %v", values, err)
				}
				b, _ := json.Marshal(v)
				t.Logf("%v in %v: %s", values, time.Since(start).Round(time.Millisecond), b)
				if v.Notice != nil || len(v.KPIs) == 0 || v.Note == "" || v.Status.Tone == "" {
					t.Errorf("%v: something is missing", values)
				}
				return v
			}
			see(map[string]string{"view": viewSummary})
			see(map[string]string{"view": viewNext, "days": "30"})
			see(map[string]string{"view": viewCovers})
			see(map[string]string{"view": viewCovers, "covers": coversRecent})
			see(map[string]string{"view": viewQueue})
			lost := see(map[string]string{"view": viewMissing})
			act := func(name string, do func() error) {
				t.Helper()
				start := time.Now()
				if err := do(); err != nil && !errors.Is(err, services.ErrNothing) {
					t.Errorf("%s: %v", name, err)
				} else {
					t.Logf("%s in %v: %v", name, time.Since(start).Round(time.Millisecond), err)
				}
			}
			act(actFeeds, func() error { return a.Act(ctx, c, actFeeds, "") })
			if len(lost.Rows) > 0 {
				act(actSearch, func() error { return a.ActOn(ctx, c, actSearch, lost.Rows[0].Act.On, "") })
			}
			c.Secrets = map[string]string{"key": "not the key"}
			if _, err := a.Read(ctx, c); !errors.Is(err, services.ErrAuthRejected) {
				t.Errorf("a wrong key: %v", err)
			}
		})
	}
}
