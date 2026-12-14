package adguard

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealAdGuardHome reads and drives a real AdGuard Home, one kept
// for tests, never anybody's own: it pauses protection and switches each
// filter, and leaves each as it found it. It runs only when told where:
//
//	LASTBOARD_TEST_ADGUARD_URL=http://127.0.0.1:18831 \
//	LASTBOARD_TEST_ADGUARD_CREDENTIALS=user:password go test -run Real ./internal/web/services/adguard/
func TestAgainstARealAdGuardHome(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_ADGUARD_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_ADGUARD_URL is not set")
	}
	user, password, _ := strings.Cut(os.Getenv("LASTBOARD_TEST_ADGUARD_CREDENTIALS"), ":")
	c := services.Config{URL: url, Values: map[string]string{"username": user}, Secrets: map[string]string{"password": password}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	a := adapter{}
	readNow := func() services.View {
		t.Helper()
		v, err := a.Read(ctx, c)
		if err != nil {
			t.Fatalf("read: %v", err)
		}
		return v
	}
	do := func(action, value string) {
		t.Helper()
		if err := a.Act(ctx, c, action, value); err != nil {
			t.Fatalf("%s %s: %v", action, value, err)
		}
	}

	v := readNow()
	if v.Status.Tone != "ok" || v.Note == "" || len(v.KPIs) == 0 || len(v.Status.Facts) != 2 {
		t.Fatalf("a running AdGuard Home with protection on: %+v", v)
	}
	t.Logf("version %s, %d figures, facts %+v", v.Note, len(v.KPIs), v.Status.Facts)

	do("pause", "30000")
	p := readNow()
	left := p.Status.Until - time.Now().UnixMilli()
	if p.Status.Tone != "warn" || left <= 0 || left > 30000 || p.Actions[0] != "resume" {
		t.Errorf("paused for 30 s: %+v (%d ms left)", p.Status, left)
	}
	do("resume", "")
	if r := readNow(); r.Status.Tone != "ok" {
		t.Errorf("turned back on: %+v", r.Status)
	}

	for _, id := range filters {
		was := v.Toggles[id]
		flip, back := "on", "off"
		if was {
			flip, back = "off", "on"
		}
		do(id, flip)
		if got := readNow().Toggles[id]; got == was {
			t.Errorf("%s did not change from %v", id, was)
		}
		do(id, back)
		if got := readNow().Toggles[id]; got != was {
			t.Errorf("%s was not put back to %v", id, was)
		}
	}

	wrong := services.Config{URL: url, Values: map[string]string{"username": "nobody"}, Secrets: map[string]string{"password": "wrong"}}
	if _, err := a.Read(ctx, wrong); err != services.ErrAuthRejected {
		t.Errorf("a wrong password: %v", err)
	}
}
