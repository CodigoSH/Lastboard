package homeassistant

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// The controls: a light, a plug and a scene, from their rows. They are off until
// the widget's owner turns them on, and then only what they chose has one. What
// is drawn and what is done ask the same question, control, so there is no
// asking for more than what is on the tile.

// The actions, by what they are done to.
const (
	actLight = "light"
	actPlug  = "plug"
	actScene = "scene"
)

var controlViews = []string{viewEntities, viewRooms}

func controlActions() []services.Action {
	return []services.Action{
		{ID: actLight, Label: k("switch"), Toggle: true, Row: true, Option: "controls", Busy: k("sending")},
		// What is plugged in may be a freezer or the router.
		{ID: actPlug, Label: k("switch"), Toggle: true, Row: true, Option: "controls", Busy: k("sending"),
			Confirm: &services.Confirm{Title: k("plug_title"), Text: k("plug_text"), Button: k("plug_button")}},
		{ID: actScene, Label: k("launch"), Icon: "play", Row: true, Option: "controls", Busy: k("sending")},
	}
}

var (
	// guards are the kinds of entity that open, close or lock: never acted on, nor
	// is a switch of the same device.
	guards = []string{"lock", "cover", "alarm_control_panel", "valve"}
	// harmless are the kinds a scene may move.
	harmless = []string{"light", "switch", "fan", "climate", "media_player", "humidifier"}
	// lightsOnly are the integrations whose scenes only have lights in them, and do
	// not say which.
	lightsOnly = []string{"hue"}
)

// controlling: the owner wants controls, and this is a view that has them.
func (r *reading) controlling() bool {
	return !r.c.Guest && slices.Contains(controlViews, r.c.Value(r.s, services.FieldView)) && r.shows("controls")
}

// control is the action a thing takes, or "" when it takes none.
func (r *reading) control(t *thing) string {
	switch {
	case t.gone || t.reg.Category != nil:
		return ""
	case t.is("light"):
		return actLight
	case t.is("switch") && r.plug(t, 0):
		return actPlug
	case t.is("scene") && r.launchable(t):
		return actScene
	}
	return ""
}

// plug: a switch of a device with nothing that opens or locks, or a group of them.
// Without the registry there is no telling.
func (r *reading) plug(t *thing, depth int) bool {
	if !r.house.known || t.reg.Category != nil || r.house.guarded[t.reg.Device] || depth > 4 {
		return false
	}
	if !t.group() {
		return true
	}
	for _, id := range t.Attributes.Members.([]any) {
		if in := r.byID[text(id)]; in == nil || !in.is("switch") || !r.plug(in, depth+1) {
			return false
		}
	}
	return true
}

// launchable: a scene that says what it moves, all of it harmless. One can unlock
// a door, so one that does not say is not launched.
func (r *reading) launchable(t *thing) bool {
	if !t.group() {
		return slices.Contains(lightsOnly, t.reg.Platform)
	}
	for _, id := range t.Attributes.Members.([]any) {
		in := thing{ID: text(id)}
		if !slices.Contains(harmless, in.domain()) {
			return false
		}
		if in.is("switch") {
			if at := r.byID[in.ID]; at == nil || !r.plug(at, 0) {
				return false
			}
		}
	}
	return true
}

// offers is what the row of a thing has at its end.
func (r *reading) offers(t *thing) *services.RowAct {
	if !r.controlling() || !r.picked(t.ID) {
		return nil
	}
	id := r.control(t)
	if id == "" || t.silent() {
		return nil
	}
	out := &services.RowAct{ID: id, On: t.ID}
	if id != actScene {
		is := t.State == "on"
		out.Is = &is
	}
	return out
}

// picked: its owner chose it.
func (r *reading) picked(id string) bool {
	if r.picks == nil {
		r.picks = map[string]bool{}
		for _, t := range r.chosen() {
			r.picks[t.ID] = true
		}
	}
	return r.picks[id]
}

// controlsFoot is the foot of a view with controls, which says when there are none
// to press because nobody chose any.
func (r *reading) controlsFoot(list []*thing, chosen bool) {
	if r.controlling() && (!chosen || !slices.ContainsFunc(list, func(t *thing) bool { return r.control(t) != "" })) &&
		!slices.ContainsFunc(list, (*thing).danger) {
		r.say(services.Status{Tone: warn, Text: k("choose_controls")})
		return
	}
	r.foot(list)
}

/* ------------------------------------------------------------------- acting */

// How long a thing is waited for to be as it was asked, and how often it is
// looked at. A radio plug takes a couple of seconds after Home Assistant has
// answered; the tests do not wait that long.
var settle, look = 8 * time.Second, 400 * time.Millisecond

// ActOn turns a light or a plug on or off, or launches a scene.
func (a adapter) ActOn(ctx context.Context, c services.Config, action, on, value string) error {
	r, err := a.start(ctx, c)
	if err != nil {
		return err
	}
	if err := r.read(ctx); err != nil {
		return err
	}
	t := r.byID[on]
	if t == nil {
		return services.ErrRefused
	}
	if can := r.offers(t); can == nil || can.ID != action {
		return services.ErrRefused
	}
	service := "turn_on"
	if value == "off" {
		service = "turn_off"
	}
	if err := r.post(ctx, "/api/services/"+t.domain()+"/"+service, t.ID); err != nil {
		return err
	}
	// It answers 200 as well when the thing did not answer it, so what counts is how
	// the thing is afterwards. A scene says when it was last launched.
	return r.wait(ctx, t.ID, func(state string) bool {
		if action == actScene {
			return state != t.State
		}
		return state == value
	})
}

func (cn conn) post(ctx context.Context, path, id string) error {
	b, _ := json.Marshal(map[string]string{"entity_id": id})
	a, err := cn.call(ctx, services.Request{Method: http.MethodPost, Path: path, Body: b})
	switch {
	case err != nil:
		return err
	case a.Status == http.StatusOK:
		return nil
	case a.Status == http.StatusUnauthorized, a.Status == http.StatusForbidden:
		// The same is said to a wrong token and to somebody who may only look.
		if err := cn.get(ctx, "/api/config", nil, &struct{}{}); err != nil {
			return err
		}
		return services.ErrReadOnly
	}
	return services.ErrRefused
}

func (cn conn) wait(ctx context.Context, id string, done func(state string) bool) error {
	ctx, cancel := context.WithTimeout(ctx, settle)
	defer cancel()
	for {
		var now struct{ State string }
		// A look that fails is not the last one.
		if err := cn.get(ctx, "/api/states/"+url.PathEscape(id), nil, &now); err == nil && done(now.State) {
			return nil
		}
		select {
		case <-ctx.Done():
			return services.ErrNoChange
		case <-time.After(look):
		}
	}
}
