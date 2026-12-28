package homeassistant

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// TestAgainstARealServer reads every view of a real Home Assistant, one kept for
// tests. It changes nothing there. It runs only when told where:
//
//	LASTBOARD_TEST_HOMEASSISTANT_URL=http://127.0.0.1:8123 \
//	LASTBOARD_TEST_HOMEASSISTANT_KEY=… go test -v -run Real ./internal/web/services/homeassistant/
func TestAgainstARealServer(t *testing.T) {
	url := os.Getenv("LASTBOARD_TEST_HOMEASSISTANT_URL")
	if url == "" {
		t.Skip("LASTBOARD_TEST_HOMEASSISTANT_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	c := services.Config{URL: url, Secrets: map[string]string{"key": os.Getenv("LASTBOARD_TEST_HOMEASSISTANT_KEY")}}
	see := func(view, span string) {
		c.Values = map[string]string{"view": view, "span": span}
		start := time.Now()
		v, err := adapter{}.Read(ctx, c)
		if err != nil {
			t.Fatalf("%s: %v", view, err)
		}
		for i := range v.Charts {
			v.Charts[i].Times = nil
			for j := range v.Charts[i].Series {
				p := v.Charts[i].Series[j].Points
				said := 0
				for _, x := range p {
					if x != nil {
						said++
					}
				}
				t.Logf("%s: %d points of %d", v.Charts[i].Series[j].Label, said, len(p))
				v.Charts[i].Series[j].Points = nil
			}
		}
		b, _ := json.Marshal(v)
		t.Logf("%s %s in %v: %s", view, span, time.Since(start), b)
	}
	for _, view := range []string{viewHome, viewEntities, viewRooms, viewAlerts, viewAgenda} {
		see(view, "")
	}
	for _, span := range []string{"6", "24", "168"} {
		see(viewChart, span)
	}
	choices, err := adapter{}.Choices(ctx, c)
	if err != nil || len(choices["entities"]) == 0 {
		t.Fatalf("choices: %v", err)
	}
	b, _ := json.Marshal(choices["entities"][:3])
	t.Logf("%d choices: %s…", len(choices["entities"]), b)
	c.Secrets["key"] = "wrong"
	if _, err := (adapter{}).Read(ctx, c); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong token: %v", err)
	}
}
