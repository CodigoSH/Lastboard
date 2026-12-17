package api

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestARedirectIsJudgedByItsOwnCodeWhenAsked(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" {
			http.Redirect(w, r, "/login", http.StatusFound)
		}
	}))
	defer srv.Close()
	only200, ok := checkOptionsOf(checkHTTP, "200")
	if !ok {
		t.Fatal("options")
	}
	if up, _, code, _ := probeCheck(context.Background(), srv.URL, only200, nil); !up {
		t.Errorf("following the redirect: down with %v", code)
	}
	up, _, _, _ := probeCheck(context.Background(), srv.URL, only200.keepRedirect(true), nil)
	if up {
		t.Error("the redirect itself is not a 200, and was taken for up")
	}
}

func TestATestWebhookSaysItIsATest(t *testing.T) {
	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
	}))
	defer srv.Close()
	cfg := channels(1, &alertHook{srv: srv})
	n := Notice{Service: "Lastboard", Up: true, Status: "test"}
	if err := sendWebhook(context.Background(), cfg, n); err != nil {
		t.Fatal(err)
	}
	if got["status"] != "test" || got["event"] != "alert" {
		t.Errorf("got %v", got)
	}
	if s := cfg.testNotice().Status; s != "test" {
		t.Errorf("the test button's notice has status %q", s)
	}
}

func TestAnOutageIsKeptForADayWhileNotWatched(t *testing.T) {
	r := newAlertRig(t)
	id, user := r.item.ID, r.item.UserID
	if err := r.store.MarkTold(id, "cha", toldDown, time.Now().Add(-time.Hour), r.item.URL, "webhook|x"); err != nil {
		t.Fatal(err)
	}
	mustForget := func(watched []int) {
		t.Helper()
		if err := r.store.ForgetUnwatched(user, watched); err != nil {
			t.Fatal(err)
		}
	}
	mustForget(nil)
	mustForget([]int{id})
	told, err := r.store.Told(id, toldDown)
	if err != nil || len(told) != 1 {
		t.Fatalf("turned off and on again, the outage is gone: %v %v", told, err)
	}
	if told["cha"].since.Unix() > 0 {
		t.Error("the length of an outage nobody watched is not known, and was kept")
	}
	mustForget(nil)
	if _, err := r.store.DB.Exec(`UPDATE monitor_told SET unwatched = ?`, time.Now().Add(-25*time.Hour).Unix()); err != nil {
		t.Fatal(err)
	}
	mustForget([]int{id})
	if told, _ := r.store.Told(id, toldDown); len(told) != 0 {
		t.Errorf("an outage of more than a day ago was kept: %v", told)
	}
}

func TestTwoSectionsOfOneNameAreToldApartInTheFile(t *testing.T) {
	taken := map[string]bool{}
	for i, want := range []string{"Services", "Services (2)", "Services (3)"} {
		if got := untaken(taken, 1, "Services"); got != want {
			t.Errorf("section %d: %q, want %q", i+1, got, want)
		}
	}
	if got := untaken(taken, 2, "Services"); got != "Services" {
		t.Errorf("another board's: %q", got)
	}
}
