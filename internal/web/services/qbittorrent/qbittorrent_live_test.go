package qbittorrent

import (
	"context"
	"encoding/json"
	"os"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealServer reads every view of a real qBittorrent kept for tests,
// pauses and resumes everything and one download, and slows it down and back. It
// runs only when told where, with a key or a password:
//
//	LASTBOARD_TEST_QBITTORRENT_URL=http://127.0.0.1:8080 LASTBOARD_TEST_QBITTORRENT_KEY=… \
//	LASTBOARD_TEST_QBITTORRENT_PASSWORD=… go test -v -run Real ./internal/web/services/qbittorrent/
func TestAgainstARealServer(t *testing.T) {
	const env = "LASTBOARD_TEST_QBITTORRENT_"
	url := os.Getenv(env + "URL")
	if url == "" {
		t.Skip(env + "URL is not set")
	}
	for _, secret := range []string{"key", "password"} {
		t.Run(secret, func(t *testing.T) {
			value := os.Getenv(env + map[string]string{"key": "KEY", "password": "PASSWORD"}[secret])
			if value == "" {
				t.Skip("not given")
			}
			a := adapter{}
			c := services.Config{URL: url, Secrets: map[string]string{secret: value}, Show: map[string]bool{}}
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			defer cancel()
			for _, o := range a.Schema().Options {
				c.Show[o.Key] = true
			}
			see := func(view string) services.View {
				t.Helper()
				c.Values = map[string]string{"view": view}
				start := time.Now()
				v, err := a.Read(ctx, c)
				if err != nil || v.Notice != nil || len(v.KPIs) == 0 || v.Note == "" {
					t.Fatalf("%s: %+v %v", view, v, err)
				}
				b, _ := json.Marshal(v)
				t.Logf("%s in %v: %.1500s", view, time.Since(start).Round(time.Millisecond), b)
				return v
			}
			for _, v := range []string{viewSummary, viewDownloads, viewSharing} {
				see(v)
			}
			all, err := a.Choices(ctx, c)
			t.Log(all, err)
			act := func(action, value string, done func(v services.View) bool) {
				t.Helper()
				if err := a.Act(ctx, c, action, value); err != nil {
					t.Fatal(action, err)
				}
				if v := see(viewDownloads); !done(v) {
					t.Errorf("%s %s: %+v", action, value, v)
				}
			}
			act(actPause, "", func(v services.View) bool { return v.Actions[0] == actResume })
			act(actResume, "", func(v services.View) bool { return v.Actions[0] == actPause })
			act(actLimits, "on", func(v services.View) bool { return v.Toggles[actLimits] })
			act(actLimits, "off", func(v services.View) bool { return !v.Toggles[actLimits] })
			for _, r := range see(viewDownloads).Rows {
				if r.Act == nil || r.Act.ID != actStop {
					continue
				}
				for _, action := range []string{actStop, actStart} {
					start := time.Now()
					err := a.ActOn(ctx, c, action, r.Act.On, "")
					t.Logf("%s %s in %v", action, r.Name, time.Since(start).Round(time.Millisecond))
					if err != nil {
						t.Error(action, err)
					}
				}
				return
			}
			t.Log("there was no download to pause")
		})
	}
}
