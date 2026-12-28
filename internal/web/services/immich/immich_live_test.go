package immich

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealServer reads every view of a real Immich, one kept for tests,
// pauses its work, goes on with it and has it look for new photos. It runs only
// when told where, with an administrator's key that may do everything:
//
//	LASTBOARD_TEST_IMMICH_URL=http://127.0.0.1:2283 \
//	LASTBOARD_TEST_IMMICH_KEY=… [LASTBOARD_TEST_IMMICH_READ=a key that only reads] \
//	[LASTBOARD_TEST_IMMICH_LITTLE=one with asset.statistics alone] [LASTBOARD_TEST_IMMICH_PERSON=an ordinary person's] \
//	go test -v -run Real ./internal/web/services/immich/
func TestAgainstARealServer(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_IMMICH_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_IMMICH_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	c := services.Config{URL: url, Secrets: map[string]string{"key": os.Getenv("LASTBOARD_TEST_IMMICH_KEY")}}
	see := func(values ...string) services.View {
		t.Helper()
		c.Values = map[string]string{}
		for i := 0; i < len(values); i += 2 {
			c.Values[values[i]] = values[i+1]
		}
		start := time.Now()
		v, err := adapter{}.Read(ctx, c)
		if err != nil {
			t.Fatalf("%v: %v", values, err)
		}
		b, _ := json.Marshal(v)
		t.Logf("%v in %v: %s", values, time.Since(start).Round(time.Millisecond), b)
		return v
	}
	shown := func(v services.View) (n int) {
		for _, p := range v.Posters {
			if p.Image == "" {
				continue
			}
			if _, _, ok := services.FetchPicture(ctx, strings.TrimPrefix(p.Image, services.PicturePath)); ok {
				n++
			}
		}
		return n
	}
	see()
	see("whose", "all")
	see("view", viewServer)
	for _, which := range []string{recent, today, random, favorite} {
		v := see("view", viewPhotos, "which", which)
		if n := shown(v); n == 0 {
			t.Errorf("%s: none of %d pictures came", which, len(v.Posters))
		} else {
			t.Logf("%s: %d pictures of %d", which, n, len(v.Posters))
		}
	}
	if v := see("view", viewAlbums); shown(v) == 0 {
		t.Error("no album has a cover")
	}
	choices, err := adapter{}.Choices(ctx, c)
	if err != nil || len(choices["albums"]) == 0 {
		t.Fatalf("choices: %+v %v", choices, err)
	}
	t.Logf("choices: %+v", choices)
	all := len(see("view", viewPhotos).Posters)
	picked, _ := json.Marshal(services.Picked{Order: []string{choices["albums"][0].Value, "11111111-1111-4111-8111-111111111111"}})
	if some := len(see("view", viewPhotos, "albums", string(picked)).Posters); some == 0 || some >= all {
		t.Errorf("of one album there are %d photos, and %d of all", some, all)
	}

	for _, step := range []struct{ do, next string }{{"pause", "resume"}, {"resume", "pause"}} {
		if err := (adapter{}).Act(ctx, c, step.do, ""); err != nil {
			t.Fatalf("%s: %v", step.do, err)
		}
		if v := see("view", viewServer); !slices.Contains(v.Actions, step.next) {
			t.Errorf("after %s: %v", step.do, v.Actions)
		}
	}
	if err := (adapter{}).Act(ctx, c, "scan", ""); err != nil {
		t.Errorf("scan: %v", err)
	}

	if key := os.Getenv("LASTBOARD_TEST_IMMICH_READ"); key != "" {
		c.Secrets["key"] = key
		if v := see("view", viewServer); len(v.Actions) > 0 {
			t.Errorf("a key that only reads has buttons: %v", v.Actions)
		}
		if err := (adapter{}).Act(ctx, c, "pause", ""); !errors.Is(err, services.ErrReadOnly) {
			t.Errorf("a key that only reads paused it: %v", err)
		}
	}
	if key := os.Getenv("LASTBOARD_TEST_IMMICH_LITTLE"); key != "" {
		c.Secrets["key"] = key
		for _, view := range []string{viewSummary, viewPhotos, viewAlbums, viewServer} {
			see("view", view)
		}
	}
	if key := os.Getenv("LASTBOARD_TEST_IMMICH_PERSON"); key != "" {
		c.Secrets["key"] = key
		for _, view := range []string{viewSummary, viewPhotos, viewServer} {
			see("view", view)
		}
	}
	c.Secrets["key"] = "wrong"
	if _, err := (adapter{}).Read(ctx, c); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong key: %v", err)
	}
}
