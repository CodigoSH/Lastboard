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

// TestActingOnARealServer turns things on and off, in a Home Assistant made for it:
// it needs lights, plugs that answer late or not at all, and scenes that open
// things. It runs only when told to, with the token of somebody who may only look:
//
//	LASTBOARD_TEST_HOMEASSISTANT_READER=… (and the two above)
func TestActingOnARealServer(t *testing.T) {
	url, reader := os.Getenv("LASTBOARD_TEST_HOMEASSISTANT_URL"), os.Getenv("LASTBOARD_TEST_HOMEASSISTANT_READER")
	if url == "" || reader == "" {
		t.Skip("LASTBOARD_TEST_HOMEASSISTANT_READER is not set")
	}
	ids := []string{"light.living_room_light", "switch.coffee_maker", "switch.slow_plug", "switch.late_plug", "switch.broken_plug", "scene.movie_night", "scene.come_in", "scene.garage", "lock.front_door", "cover.garage_door"}
	c := controls(url, viewEntities, ids...)
	c.Secrets["key"] = os.Getenv("LASTBOARD_TEST_HOMEASSISTANT_KEY")
	t.Logf("offered: %q", offered(read(t, c)))
	for _, x := range []struct {
		action, on, value string
		want              error
	}{
		{actLight, ids[0], "off", nil}, {actLight, ids[0], "on", nil}, {actPlug, ids[1], "on", nil}, {actPlug, ids[1], "off", nil},
		{actPlug, ids[2], "on", nil}, {actPlug, ids[2], "off", nil}, {actPlug, ids[3], "on", nil}, {actPlug, ids[3], "off", nil},
		{actPlug, ids[4], "on", services.ErrNoChange}, {actScene, ids[5], "", nil}, {actScene, ids[6], "", services.ErrRefused}, {actScene, ids[7], "", services.ErrRefused},
		{actLight, ids[8], "on", services.ErrRefused}, {actPlug, ids[9], "on", services.ErrRefused},
	} {
		start := time.Now()
		if err := act(c, x.action, x.on, x.value); !errors.Is(err, x.want) {
			t.Errorf("%s %s: %v", x.on, x.value, err)
		}
		t.Logf("%s %s in %v", x.on, x.value, time.Since(start).Round(time.Millisecond))
	}
	c.Secrets["key"] = reader
	if err := act(c, actLight, ids[0], "off"); !errors.Is(err, services.ErrReadOnly) {
		t.Errorf("somebody who may only look: %v", err)
	}
	read(t, c)
}
