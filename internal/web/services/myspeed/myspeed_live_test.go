package myspeed

import (
	"context"
	"errors"
	"os"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealMySpeed reads and drives a real MySpeed, one kept for tests,
// never anybody's own: it pauses the automatic tests and resumes them. It does
// not run a test: a real one downloads and uploads for half a minute. It runs
// only when told where:
//
//	LASTBOARD_TEST_MYSPEED_URL=http://127.0.0.1:18832 \
//	LASTBOARD_TEST_MYSPEED_PASSWORD=… go test -run Real ./internal/web/services/myspeed/
func TestAgainstARealMySpeed(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_MYSPEED_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_MYSPEED_URL is not set")
	}
	c := services.Config{URL: url, Secrets: map[string]string{"password": os.Getenv("LASTBOARD_TEST_MYSPEED_PASSWORD")}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	a := adapter{}
	readNow := func(c services.Config) services.View {
		t.Helper()
		v, err := a.Read(ctx, c)
		if err != nil {
			t.Fatalf("read: %v", err)
		}
		return v
	}

	v := readNow(c)
	if v.Status.Tone != "ok" || v.Note == "" || len(v.Actions) != 2 || v.Runs == nil {
		t.Fatalf("a MySpeed running its tests, with the whole password: %+v", v)
	}
	t.Logf("version %s, %d tests, %d failed, %d figures", v.Note, v.Runs.Total, v.Runs.Failed, len(v.KPIs))

	if err := a.Act(ctx, c, "pause", ""); err != nil {
		t.Fatalf("pause: %v", err)
	}
	if p := readNow(c); p.Status.Tone != "warn" || len(p.Actions) != 1 || p.Actions[0] != "resume" {
		t.Errorf("paused: %+v %v", p.Status, p.Actions)
	}
	if err := a.Act(ctx, c, "resume", ""); err != nil {
		t.Fatalf("resume: %v", err)
	}
	if r := readNow(c); r.Status.Tone != "ok" {
		t.Errorf("resumed: %+v", r.Status)
	}

	// Paused, a test is refused, and nothing runs.
	if err := a.Act(ctx, c, "pause", ""); err != nil {
		t.Fatalf("pause: %v", err)
	}
	if err := a.Act(ctx, c, "run", ""); !errors.Is(err, services.ErrRefused) {
		t.Errorf("a test while paused: %v", err)
	}
	if err := a.Act(ctx, c, "resume", ""); err != nil {
		t.Fatalf("resume: %v", err)
	}

	wrong := services.Config{URL: url, Secrets: map[string]string{"password": "wrong"}}
	if _, err := a.Read(ctx, wrong); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong password: %v", err)
	}
	look := readNow(services.Config{URL: url})
	if len(look.Actions) != 0 || len(look.KPIs) == 0 {
		t.Errorf("no password where anybody may look: %d figures, actions %v", len(look.KPIs), look.Actions)
	}
	if err := a.Act(ctx, services.Config{URL: url}, "pause", ""); !errors.Is(err, services.ErrAuthRequired) {
		t.Errorf("a pause with no password: %v", err)
	}
}
