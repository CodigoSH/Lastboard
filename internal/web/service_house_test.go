package web

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
)

// Who is at home and whether it is locked are not for the guests of a board,
// even when its owner put them on the tile, unless that is what they want.
func TestAGuestIsNotToldWhoIsHome(t *testing.T) {
	r := newSharedRig(t)
	home := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if q.Header.Get("Authorization") != "Bearer house-token" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch q.URL.Path {
		case "/api/config":
			io.WriteString(w, `{"version":"2026.12.3","state":"RUNNING","time_zone":"UTC"}`)
		case "/api/states":
			io.WriteString(w, `[{"entity_id":"light.hall","state":"on","attributes":{"friendly_name":"Hall light"}},
				{"entity_id":"person.ana","state":"home","attributes":{"friendly_name":"Someone"}},
				{"entity_id":"lock.front","state":"unlocked","attributes":{"friendly_name":"Front lock"}},
				{"entity_id":"alarm_control_panel.house","state":"disarmed","attributes":{"friendly_name":"House alarm"}}]`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer home.Close()
	private := []string{"Someone", "Front lock", "House alarm", "person.ana", "lock.front"}
	chosen := `{"order":["light.hall","person.ana","lock.front","alarm_control_panel.house"]}`
	save := func(view string, show map[string]bool) {
		t.Helper()
		content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "homeassistant", "url": home.URL, "show": show,
			"values": map[string]string{"view": view, "entities": chosen}})
		r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	}
	save("entities", nil)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"key": "house-token"}, nil, home.URL); err != nil {
		t.Fatal(err)
	}
	r.share(r.anaID, true, map[int]bool{itService: true})

	for _, view := range []string{"entities", "home", "rooms", "alerts"} {
		save(view, nil)
		// Its owner looks first: what is kept of their reading is not the guest's.
		owner := r.get(r.admin, fmt.Sprintf("/api/widget/%d/service", itService))
		if view != "alerts" && !strings.Contains(owner, "Front lock") {
			t.Fatalf("%s, its owner: %s", view, owner)
		}
		code, body := r.widget(r.ana, itService, `{}`)
		if code != 200 || (view != "alerts" && !strings.Contains(body, "Hall light")) {
			t.Fatalf("%s, a guest: %d %s", view, code, body)
		}
		without(t, body, append(private, home.URL, "house-token")...)
	}
	save("entities", map[string]bool{"guests": true})
	if _, body := r.widget(r.ana, itService, `{}`); !strings.Contains(body, "Front lock") || !strings.Contains(body, "Someone") {
		t.Errorf("its owner wants them told: %s", body)
	}
}
