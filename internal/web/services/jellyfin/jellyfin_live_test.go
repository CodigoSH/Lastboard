package jellyfin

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

// TestAgainstARealServer reads every view of a real Jellyfin, one kept for
// tests, and has it look for new content. It runs only when told where:
//
//	LASTBOARD_TEST_JELLYFIN_URL=http://127.0.0.1:8096 \
//	LASTBOARD_TEST_JELLYFIN_KEY=… [LASTBOARD_TEST_JELLYFIN_PERSON=an ordinary person's token] go test -v -run Real ./internal/web/services/jellyfin/
func TestAgainstARealServer(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_JELLYFIN_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_JELLYFIN_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	c := services.Config{URL: url, Secrets: map[string]string{"key": os.Getenv("LASTBOARD_TEST_JELLYFIN_KEY")}}
	see := func(view string) services.View {
		c.Values = map[string]string{"view": view}
		start := time.Now()
		v, err := adapter{}.Read(ctx, c)
		if err != nil {
			t.Fatalf("%s: %v", view, err)
		}
		b, _ := json.Marshal(v)
		t.Logf("%s in %v: %s", view, time.Since(start), b)
		return v
	}
	for _, view := range []string{viewSummary, viewPlaying, viewLibrary, viewServer} {
		see(view)
	}
	for _, p := range see(viewRecent).Posters {
		if p.Image == "" {
			continue
		}
		if data, mime, ok := services.FetchPicture(ctx, strings.TrimPrefix(p.Image, services.PicturePath)); !ok {
			t.Errorf("no cover for %s", p.Title)
		} else {
			t.Logf("%s: %s, %d bytes", p.Title, mime, len(data))
		}
	}
	choices, err := adapter{}.Choices(ctx, c)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("choices: %+v", choices)
	// Without the first library, nothing of it is left in any view.
	hidden, _ := json.Marshal(services.Picked{Hidden: []string{choices["libraries"][0].Value}})
	for _, view := range []string{viewSummary, viewPlaying, viewRecent} {
		c.Values = map[string]string{"view": view, "libraries": string(hidden)}
		v, err := adapter{}.Read(ctx, c)
		if err != nil {
			t.Fatal(err)
		}
		v.Charts = nil
		b, _ := json.Marshal(v)
		t.Logf("%s without %s: %s", view, choices["libraries"][0].Label, b)
	}
	if person := os.Getenv("LASTBOARD_TEST_JELLYFIN_PERSON"); person != "" {
		key := c.Secrets["key"]
		c.Secrets["key"] = person
		if v, err := (adapter{}).Read(ctx, c); err != nil || v.Status.Text != k("not_admin") {
			t.Errorf("an ordinary person's token: %+v %v", v, err)
		}
		c.Secrets["key"] = key
	}
	if err := (adapter{}).Act(ctx, c, "scan", ""); err != nil {
		t.Errorf("scan: %v", err)
	}
	c.Secrets["key"] = "wrong"
	if _, err := (adapter{}).Read(ctx, c); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong key: %v", err)
	}
}
