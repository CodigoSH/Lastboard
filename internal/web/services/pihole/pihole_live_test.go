package pihole

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealServer reads both views of a real Pi-hole, one kept for tests,
// pauses its blocking, goes on with it and updates its lists. It runs only when
// told where:
//
//	LASTBOARD_TEST_PIHOLE_URL=http://127.0.0.1:8080 \
//	LASTBOARD_TEST_PIHOLE_PASSWORD=… [LASTBOARD_TEST_PIHOLE_APP=an app password] \
//	go test -v -run Real ./internal/web/services/pihole/
func TestAgainstARealServer(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_PIHOLE_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_PIHOLE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	all := map[string]bool{}
	for _, o := range (adapter{}).Schema().Options {
		all[o.Key] = true
	}
	for name, password := range map[string]string{"password": os.Getenv("LASTBOARD_TEST_PIHOLE_PASSWORD"), "app password": os.Getenv("LASTBOARD_TEST_PIHOLE_APP")} {
		if password == "" && name == "app password" {
			continue
		}
		c := services.Config{URL: url, Secrets: map[string]string{"password": password}, Show: all}
		see := func(view string) services.View {
			t.Helper()
			c.Values = map[string]string{"view": view, "rows": "10"}
			start := time.Now()
			v, err := adapter{}.Read(ctx, c)
			if err != nil {
				t.Fatalf("%s, %s: %v", name, view, err)
			}
			b, _ := json.Marshal(v)
			t.Logf("%s, %s in %v: %s", name, view, time.Since(start).Round(time.Millisecond), b)
			return v
		}
		if v := see(viewSummary); v.Notice != nil || len(v.KPIs) != 6 || len(v.Lists) != 5 || len(v.Charts) != 1 {
			t.Errorf("%s: something is missing", name)
		}
		if v := see(viewServer); v.Notice != nil || len(v.KPIs) != 5 || len(v.Rows) == 0 {
			t.Errorf("%s: something of the server is missing", name)
		}
		for _, step := range []struct{ do, value, next string }{{"pause", "60000", "resume"}, {"resume", "", "pause"}, {"pause", "0", "resume"}, {"resume", "", "pause"}} {
			if err := (adapter{}).Act(ctx, c, step.do, step.value); err != nil {
				t.Fatalf("%s, %s: %v", name, step.do, err)
			}
			v := see(viewServer)
			if !slices.Contains(v.Actions, step.next) || (v.Status.Until > 0) != (step.value == "60000") {
				t.Errorf("%s, after %s %s: %v %+v", name, step.do, step.value, v.Actions, v.Status)
			}
		}
		start := time.Now()
		if err := (adapter{}).Act(ctx, c, "update", ""); err != nil {
			t.Errorf("%s, update: %v", name, err)
		}
		t.Logf("%s, the lists took %v", name, time.Since(start).Round(time.Millisecond))
	}
	c := services.Config{URL: url, Secrets: map[string]string{"password": "wrong"}}
	if _, err := (adapter{}).Read(ctx, c); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong password: %v", err)
	}
	if _, err := (adapter{}).Read(ctx, services.Config{URL: url}); !errors.Is(err, services.ErrAuthRequired) {
		t.Errorf("no password: %v", err)
	}
}
