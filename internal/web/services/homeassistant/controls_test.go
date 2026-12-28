package homeassistant

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// quick has the tests wait little for a thing to change.
func quick(t *testing.T) {
	was, often := settle, look
	settle, look = 300*time.Millisecond, 5*time.Millisecond
	t.Cleanup(func() { settle, look = was, often })
}

// do is POST /api/services: as the real one, it answers 200 whatever happens to
// the thing.
func (f *fake) do(w http.ResponseWriter, r *http.Request) {
	var in struct {
		ID string `json:"entity_id"`
	}
	json.NewDecoder(r.Body).Decode(&in)
	f.mu.Lock()
	defer f.mu.Unlock()
	what := strings.TrimPrefix(r.URL.Path, "/api/services/")
	f.did = append(f.did, what+" "+in.ID)
	switch {
	case f.looksOnly:
		http.Error(w, "401: Unauthorized", http.StatusUnauthorized)
		return
	case f.breaks:
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	domain, service, _ := strings.Cut(what, "/")
	for _, s := range f.states {
		if s["entity_id"] != in.ID || !strings.HasPrefix(in.ID, domain+".") || f.stuck {
			continue
		}
		state := strings.TrimPrefix(service, "turn_")
		if domain == "scene" {
			state = "2026-12-28T11:00:00+00:00"
		}
		f.late, f.next = f.slow, func() { s["state"] = state }
		if f.slow == 0 {
			f.next()
		}
	}
	fmt.Fprint(w, "[]")
}

// controlled is a house with the things the controls tell apart.
func controlled(t *testing.T) (*fake, string) {
	quick(t)
	f, url := newFake(t)
	f.add("switch.coffee", "off", hour, named("Coffee maker", "device_class", "outlet"))
	f.in("switch.coffee", "kitchen", "", nil)
	f.add("switch.tv", "on", hour, named("TV plug"))
	f.add("switch.plugs", "on", hour, named("Both plugs", "entity_id", []string{"switch.coffee", "switch.tv"}))
	f.add("switch.lost", "unavailable", hour, named("Lost plug"))
	// Of the settings of a device, and of a device that opens something.
	f.add("switch.child_lock", "off", hour, named("Child lock"))
	f.in("switch.child_lock", "", "", m{"ec": 0})
	f.add("switch.gate_relay", "off", hour, named("Gate relay"))
	f.in("switch.gate_relay", "", "gate", nil)
	f.in("cover.garage", "", "gate", nil)
	f.add("switch.with_relay", "off", hour, named("Plugs and gate", "entity_id", []string{"switch.coffee", "switch.gate_relay"}))
	scene := func(id, pl string, moves ...any) {
		a := named(id)
		if len(moves) > 0 {
			a["entity_id"] = moves
		}
		f.add("scene."+id, "unknown", hour, a)
		f.in("scene."+id, "", "", m{"pl": pl})
	}
	scene("film", "homeassistant", "light.living_room", "switch.tv", "media_player.tv")
	scene("come_in", "homeassistant", "light.living_room", "lock.front")
	scene("garage", "homeassistant", "cover.garage")
	scene("alarm", "homeassistant", "alarm_control_panel.house")
	scene("relay", "homeassistant", "switch.gate_relay")
	scene("nobody_knows", "homeassistant", "switch.not_there")
	scene("a_group", "homeassistant", "group.doors")
	scene("odd", "homeassistant", 7)
	scene("hue", "hue")
	scene("silent_about_it", "tuya")
	f.of("scene.film")["state"] = "2026-12-27T13:00:00+00:00"
	return f, url
}

// everything is what somebody may choose, for good or ill.
var everything = []string{"light.living_room", "light.kitchen", "light.all", "light.panel", "switch.coffee", "switch.tv", "switch.plugs", "switch.lost", "switch.child_lock",
	"switch.gate_relay", "switch.with_relay", "scene.film", "scene.come_in", "scene.garage", "scene.alarm", "scene.relay", "scene.nobody_knows", "scene.a_group", "scene.odd", "scene.hue", "scene.silent_about_it",
	"lock.front", "cover.garage", "cover.blind", "alarm_control_panel.house", "climate.living", "binary_sensor.front", "light.gone"}

func controls(url, view string, chosen ...string) services.Config {
	c := on(url, view, chosen...)
	c.Show = map[string]bool{"controls": true}
	return c
}

func offered(v services.View) []string {
	out := []string{}
	for _, r := range v.Rows {
		if r.Act == nil {
			continue
		}
		s := r.Act.ID + " " + r.Act.On
		if r.Act.Is != nil {
			s += fmt.Sprintf(" %v", *r.Act.Is)
		}
		out = append(out, s)
	}
	return out
}

var fair = []string{"light light.living_room true", "light light.kitchen false", "light light.all true", "plug switch.coffee false", "plug switch.tv true", "plug switch.plugs true", "scene scene.film", "scene scene.hue"}

func TestWhatHasAControl(t *testing.T) {
	f, url := controlled(t)
	same(t, "entities", offered(read(t, controls(url, viewEntities, everything...))), fair)
	rooms := offered(read(t, controls(url, viewRooms, everything...)))
	slices.Sort(rooms)
	want := slices.Clone(fair)
	slices.Sort(want)
	same(t, "rooms", rooms, want)

	none := func(what string, c services.Config) {
		t.Helper()
		same(t, what, offered(read(t, c)), []string{})
	}
	none("nobody asked for them", on(url, viewEntities, everything...))
	none("nobody chose", controls(url, viewEntities))
	for _, view := range []string{viewHome, viewAlerts} {
		none(view, controls(url, view, everything...))
	}
	guest := controls(url, viewEntities, everything...)
	guest.Guest, guest.Show["guests"] = true, true
	none("a guest", guest)

	// Without the registry a plug could be anybody's, and a scene without a list too.
	f.deaf = true
	refused.Forget(func(conn) bool { return true })
	keepRooms.Forget(func(kept) bool { return true })
	keepPast.Forget(func(kept) bool { return true })
	same(t, "without the registry", offered(read(t, controls(url, viewEntities, "light.kitchen", "switch.coffee", "scene.hue"))), []string{"light light.kitchen false"})
}

func TestTheFootSaysThatNothingWasChosen(t *testing.T) {
	f, url := controlled(t)
	for _, c := range []struct {
		what, want string
		c          services.Config
	}{
		{"nobody chose", "warn choose_controls", controls(url, viewEntities)},
		{"by room", "warn choose_controls", controls(url, viewRooms)},
		{"nothing that can be", "warn choose_controls", controls(url, viewEntities, "lock.front")},
		{"one that does not answer", "warn silent: 1", controls(url, viewEntities, "switch.lost")},
		{"one", "ok all_answer", controls(url, viewEntities, "light.kitchen")},
		{"off", "ok all_answer", on(url, viewEntities, "lock.front")},
	} {
		if got := foot(read(t, c.c)); got != c.want {
			t.Errorf("%s: %s", c.what, got)
		}
	}
	f.of("binary_sensor.leak")["state"] = "on"
	if got := foot(read(t, controls(url, viewEntities, "binary_sensor.leak"))); !strings.Contains(got, "Leak") {
		t.Errorf("a leak goes first: %s", got)
	}
}

func TestAScene(t *testing.T) {
	_, url := controlled(t)
	same(t, "rows", rows(read(t, controls(url, viewEntities, "scene.film", "scene.hue"))), []string{"off film | since 22h0m0s", "off hue"})
	v := read(t, controls(url, viewRooms, "scene.film", "light.kitchen", "scene.hue"))
	same(t, "by room", rows(v), []string{"off Kitchen (19 °C) / Kitchen light | light_off", "off no_room / film | since 22h0m0s", "off no_room / hue"})
	// What a scene did is not a figure of the house.
	if got := figures(read(t, controls(url, viewEntities, "scene.film", "light.kitchen", "scene.hue", "switch.tv", "switch.coffee"))); got != "light.kitchen=light_off switch.tv=on" {
		t.Errorf("figures: %s", got)
	}
	all, err := adapter{}.Choices(context.Background(), on(url, viewHome))
	if err != nil {
		t.Fatal(err)
	}
	var scenes []string
	for _, c := range all["entities"] {
		if strings.HasPrefix(c.Value, "scene.") {
			scenes = append(scenes, c.Value+" "+said(*c.Says))
		}
	}
	same(t, "to choose", scenes, []string{"scene.film scene", "scene.hue scene"})
}

func act(c services.Config, action, on, value string) error {
	return adapter{}.ActOn(context.Background(), c, action, on, value)
}

func TestActing(t *testing.T) {
	f, url := controlled(t)
	c := controls(url, viewEntities, everything...)
	for _, x := range [][4]string{{"light", "light.kitchen", "on", "light/turn_on"}, {"light", "light.living_room", "off", "light/turn_off"}, {"plug", "switch.coffee", "on", "switch/turn_on"}, {"scene", "scene.film", "", "scene/turn_on"}, {"scene", "scene.hue", "", "scene/turn_on"}} {
		f.did = nil
		if err := act(c, x[0], x[1], x[2]); err != nil {
			t.Errorf("%v: %v", x, err)
		}
		same(t, x[1], f.did, []string{x[3] + " " + x[1]})
	}
	// Its answer comes before the thing has changed.
	f.slow = 3
	if err := act(c, "plug", "switch.tv", "off"); err != nil {
		t.Errorf("one that takes its time: %v", err)
	}
}

// What the browser sends is only a request: it is done when the tile offers it.
func TestOnlyWhatTheTileOffersIsDone(t *testing.T) {
	f, url := controlled(t)
	refuse := func(what string, c services.Config, action, on, value string) {
		t.Helper()
		if err := act(c, action, on, value); !errors.Is(err, services.ErrRefused) {
			t.Errorf("%s: %v", what, err)
		}
	}
	all := controls(url, viewEntities, everything...)
	may := map[string]bool{}
	for _, x := range fair {
		may[strings.Fields(x)[1]] = true
	}
	for _, id := range append([]string{"all", "", "light.kitchen,lock.front", "script.anything"}, everything...) {
		if !may[id] {
			for action, value := range map[string]string{"light": "on", "plug": "on", "scene": ""} {
				refuse(action+" "+id, all, action, id, value)
			}
		}
	}
	refuse("one not chosen", controls(url, viewEntities, "light.living_room"), "light", "light.kitchen", "on")
	refuse("controls off", on(url, viewEntities, everything...), "light", "light.kitchen", "on")
	refuse("another view", controls(url, viewHome, everything...), "light", "light.kitchen", "on")
	// A plug is not turned off without its question by calling it a light.
	refuse("another action", all, "light", "switch.tv", "off")
	guest := controls(url, viewEntities, everything...)
	guest.Guest = true
	refuse("a guest", guest, "light", "light.kitchen", "on")
	if len(f.did) != 0 {
		t.Errorf("Home Assistant was asked: %v", f.did)
	}
}

func TestWhatWasNotDoneIsSaid(t *testing.T) {
	f, url := controlled(t)
	c := controls(url, viewEntities, everything...)
	f.stuck = true
	for _, x := range [][3]string{{"plug", "switch.coffee", "on"}, {"scene", "scene.film", ""}} {
		if err := act(c, x[0], x[1], x[2]); !errors.Is(err, services.ErrNoChange) {
			t.Errorf("it answered yes and did nothing, %s: %v", x[1], err)
		}
	}
	f.stuck, f.breaks = false, true
	if err := act(c, "light", "light.kitchen", "on"); !errors.Is(err, services.ErrRefused) {
		t.Errorf("it broke: %v", err)
	}
	// Somebody who may only look goes on looking.
	f.breaks, f.looksOnly = false, true
	if err := act(c, "light", "light.kitchen", "on"); !errors.Is(err, services.ErrReadOnly) {
		t.Errorf("a person who may only look: %v", err)
	}
	read(t, c)
	c.Secrets["key"] = "wrong"
	if err := act(c, "light", "light.kitchen", "on"); !errors.Is(err, services.ErrAuthRejected) {
		t.Errorf("a wrong token: %v", err)
	}
}
