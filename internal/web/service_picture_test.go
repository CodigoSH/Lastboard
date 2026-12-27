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

// A guest of a shared board has the covers its owner chose to show, and no word
// of where they are.
func TestTheCoversOfASharedWidgetAreTheGuestsToo(t *testing.T) {
	r := newSharedRig(t)
	media := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, q *http.Request) {
		if strings.HasSuffix(q.URL.Path, "/Images/Primary") {
			io.WriteString(w, "\xff\xd8\xff\xe0 a cover")
			return
		}
		if q.Header.Get("Authorization") != `MediaBrowser Token="media-key"` {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		switch q.URL.Path {
		case "/System/Info":
			io.WriteString(w, `{"Id":"srv","Version":"12.4.0"}`)
		case "/Library/VirtualFolders":
			io.WriteString(w, `[{"ItemId":"a","Name":"Movies","CollectionType":"movies","Locations":["/m"]}]`)
		case "/Items":
			io.WriteString(w, `{"Items":[{"Id":"f1","Type":"Movie","Name":"Low Tide","DateCreated":"2026-12-01T00:00:00Z","ImageTags":{"Primary":"x"}}]}`)
		}
	}))
	defer media.Close()
	content, _ := json.Marshal(map[string]any{"widgetId": "service", "service": "jellyfin", "url": media.URL, "values": map[string]string{"view": "recent"}})
	r.exec(`UPDATE items SET content = ? WHERE id = ?`, string(content), itService)
	if err := api.NewWidgetSecrets(r.srv.DB).Apply(itService, map[string]string{"key": "media-key"}, nil, media.URL); err != nil {
		t.Fatal(err)
	}
	poster := func(body string) (image, link string) {
		t.Helper()
		var out struct {
			View struct {
				Posters []struct{ Title, Image, Link string }
			}
			Reply struct {
				View struct {
					Posters []struct{ Title, Image, Link string }
				}
			}
		}
		if err := json.Unmarshal([]byte(body), &out); err != nil {
			t.Fatal(err)
		}
		p := append(out.View.Posters, out.Reply.View.Posters...)
		if len(p) != 1 || p[0].Title != "Low Tide" {
			t.Fatalf("posters in %s", body)
		}
		return p[0].Image, p[0].Link
	}
	owners := fmt.Sprintf("/api/widget/%d/service", itService)
	if _, link := poster(r.get(r.admin, owners)); !strings.HasPrefix(link, media.URL+"/web/") {
		t.Errorf("its owner's link: %q", link)
	}

	r.share(r.anaID, true, map[int]bool{itService: true})
	code, body := r.widget(r.ana, itService, `{}`)
	if code != 200 {
		t.Fatalf("a guest's reading: %d %s", code, body)
	}
	image, link := poster(body)
	without(t, body, media.URL, "media-key", "/web/")
	if link != "" {
		t.Errorf("a guest has the link %q", link)
	}
	w := r.ana("GET", image, "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" || w.Header().Get("X-Content-Type-Options") != "nosniff" ||
		!strings.HasPrefix(w.Header().Get("Cache-Control"), "private") {
		t.Errorf("a guest's cover: %d %v", w.Code, w.Header())
	}
	// Its owner's next reading is whole: the guest's was taken from a copy.
	if _, link := poster(r.get(r.admin, owners)); link == "" {
		t.Error("the owner's covers lost their links to a guest's reading")
	}
	if w := r.ana("GET", "/api/service/picture/"+strings.Repeat("0", 64), ""); w.Code != 404 {
		t.Errorf("an invented code: %d", w.Code)
	}
	// A board of covers opens whole: it asks for them all at once.
	for i := range 150 {
		if w := r.ana("GET", image, ""); w.Code != 200 {
			t.Fatalf("cover %d of a board: %d", i+1, w.Code)
		}
	}
	req := httptest.NewRequest("GET", image, nil)
	rec := httptest.NewRecorder()
	r.srv.Router.ServeHTTP(rec, req)
	if rec.Code == 200 {
		t.Error("a cover was given to nobody signed in")
	}
}
