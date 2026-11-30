package api_test

import (
	"database/sql"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
)

// A saved widget secret belongs to the server it was typed for. Whoever can edit
// a widget's address must not be able to have a secret nobody shows them sent to
// a server of their choosing.

// server counts what reaches it and keeps the last request's credentials.
type watched struct {
	url  string
	hits atomic.Int32
	last atomic.Value
}

func watch(t *testing.T) *watched {
	t.Helper()
	s := &watched{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.hits.Add(1)
		s.last.Store(r.URL.RawQuery + "|" + r.Header.Get("Authorization") + "|" + r.Header.Get("X-Api-Key"))
		w.Write([]byte(`{"n": 7, "cpu": 5}`))
	}))
	t.Cleanup(srv.Close)
	s.url = srv.URL
	return s
}

func (s *watched) got() string { v, _ := s.last.Load().(string); return v }

type originRig struct {
	t      *testing.T
	base   string
	db     *sql.DB
	cookie *http.Cookie
}

func newOriginRig(t *testing.T) originRig {
	t.Helper()
	server, db, cleanup := setupTestServer(t)
	t.Cleanup(cleanup)
	createUser(t, db, "boss", "correcthorse", "admin")
	return originRig{t, server.URL, db, loginAndGetCookie(t, server, "boss", "correcthorse")}
}

func (r originRig) widget(content string) int64 {
	r.t.Helper()
	res, err := r.db.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (1, 'widget', 0, 0, 1, 1, ?)`, content)
	if err != nil {
		r.t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return id
}

// move is any door that rewrites a widget's content.
func (r originRig) move(id int64, content string) {
	r.t.Helper()
	if _, err := r.db.Exec(`UPDATE items SET content = ? WHERE id = ?`, content, id); err != nil {
		r.t.Fatal(err)
	}
}

func (r originRig) put(id int64, body string) (int, string) {
	return secretReq(r.t, "PUT", r.base+"/api/widget/"+itoa(id)+"/secrets", r.cookie, body)
}

func (r originRig) mustPut(id int64, body string) {
	r.t.Helper()
	if code, out := r.put(id, body); code != http.StatusOK {
		r.t.Fatalf("put %s: %d %s", body, code, out)
	}
}

func (r originRig) fetch(id int64) string {
	r.t.Helper()
	code, out := secretReq(r.t, "POST", r.base+"/api/widget/"+itoa(id)+"/api-fetch", r.cookie, `{"paths":["n"]}`)
	if code != http.StatusOK {
		r.t.Fatalf("fetch: %d %s", code, out)
	}
	return out
}

func refusedAsElsewhere(body string) bool {
	return strings.Contains(body, `"ok":false`) && strings.Contains(body, `"error":"secret_again"`)
}

func TestAnAPIWidgetSecretDoesNotFollowTheAddressElsewhere(t *testing.T) {
	cases := map[string]struct {
		content    func(base string) string
		set, wants string
	}{
		"a key in a header": {func(base string) string {
			return `{"widgetId":"api","preset":"p","url":"` + base + `/a","headers":{"Authorization":"Token {{key}}"}}`
		}, `"key":"k-1"`, "Token k-1"},
		"a key in the query": {func(base string) string {
			return `{"widgetId":"api","preset":"p","url":"` + base + `/a?apikey={{key|url}}"}`
		}, `"key":"k-1"`, "apikey=k-1"},
		"a secret header": {func(base string) string {
			return `{"widgetId":"api","url":"` + base + `/a","secret_headers":["X-Api-Key"]}`
		}, `"header.x-api-key":"k-1"`, "|k-1"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			r := newOriginRig(t)
			own, other := watch(t), watch(t)
			id := r.widget(c.content(own.url))
			r.mustPut(id, `{"set":{`+c.set+`}}`)

			if r.fetch(id); !strings.Contains(own.got(), c.wants) {
				t.Fatalf("its own server saw %q", own.got())
			}
			r.move(id, c.content(other.url))
			if out := r.fetch(id); !refusedAsElsewhere(out) {
				t.Errorf("after the address moved: %s", out)
			}
			if other.hits.Load() != 0 {
				t.Errorf("the other server was asked, and saw %q", other.got())
			}
			// Another path on the same server is the same server.
			r.move(id, c.content(own.url+"/deeper"))
			if out := r.fetch(id); !strings.Contains(out, `"ok":true`) {
				t.Errorf("same server, another path: %s", out)
			}
		})
	}
}

// A secret the request does not carry has no say in where the request goes.
func TestAnUnusedWidgetSecretDoesNotStopTheRequest(t *testing.T) {
	r := newOriginRig(t)
	other := watch(t)
	id := r.widget(`{"widgetId":"api","url":"http://old.test/"}`)
	r.mustPut(id, `{"set":{"key":"k-1","header.x-api-key":"k-2"}}`)
	r.move(id, `{"widgetId":"api","url":"`+other.url+`"}`)

	if out := r.fetch(id); !strings.Contains(out, `"ok":true`) || other.hits.Load() != 1 {
		t.Fatalf("%s (hits %d)", out, other.hits.Load())
	}
}

// The editor saves what was typed before it saves the widget, so it says which
// address it was typed for. Without that, it is the address the widget has.
func TestAWidgetSecretIsKeptWithTheAddressItWasTypedFor(t *testing.T) {
	r := newOriginRig(t)
	own, next := watch(t), watch(t)
	content := func(base string) string {
		return `{"widgetId":"api","url":"` + base + `","secret_headers":["X-Api-Key"]}`
	}
	id := r.widget(content(own.url))
	r.mustPut(id, `{"set":{"header.x-api-key":"for-next"},"url":"`+next.url+`/p"}`)

	if out := r.fetch(id); !refusedAsElsewhere(out) || own.hits.Load() != 0 {
		t.Errorf("the old address was given the new secret: %s", out)
	}
	r.move(id, content(next.url))
	if r.fetch(id); !strings.HasSuffix(next.got(), "|for-next") {
		t.Errorf("the new address saw %q", next.got())
	}
}

// Dots left in a box say "keep it". The server says whether it can be kept for
// the address being saved, and a refusal changes nothing.
func TestKeepingAWidgetSecretForAnotherServerIsRefused(t *testing.T) {
	r := newOriginRig(t)
	id := r.widget(`{"widgetId":"api","url":"http://one.test/a"}`)
	r.mustPut(id, `{"set":{"key":"k-1"}}`)

	code, out := r.put(id, `{"set":{"header.x":"typed"},"keep":["key"],"url":"http://two.test/a"}`)
	if code != http.StatusBadRequest || strings.TrimSpace(out) != "error.secret_again" {
		t.Fatalf("keep elsewhere: %d %s", code, out)
	}
	var n int
	r.db.QueryRow(`SELECT COUNT(*) FROM widget_secrets WHERE item_id = ?`, id).Scan(&n)
	if n != 1 {
		t.Errorf("a refused save still wrote: %d secrets", n)
	}
	for _, body := range []string{
		`{"keep":["key"],"url":"http://one.test/other?q={{key|url}}"}`, // same server
		`{"keep":["key"],"url":"https://one.test/a"}`,                  // its own https
		`{"keep":["key"],"url":""}`,                                    // no address, nothing is sent
		`{"keep":["password"],"url":"http://two.test/a"}`,              // not saved: nothing to keep
	} {
		if code, out := r.put(id, body); code != http.StatusOK {
			t.Errorf("%s: %d %s", body, code, out)
		}
	}
	// Typed again, it is the new server's.
	r.mustPut(id, `{"set":{"key":"k-2"},"url":"http://two.test/a"}`)
	r.mustPut(id, `{"keep":["key"],"url":"http://two.test/a"}`)
}

func TestARemoteStatsSecretDoesNotFollowTheAddressElsewhere(t *testing.T) {
	cases := map[string]struct{ config, secret string }{
		"glances": {`"source":"glances"`, "password"},
		"custom":  {`"source":"custom","header_name":"X-Api-Key","cpu_path":"cpu"`, "header_value"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			r := newOriginRig(t)
			own, other := watch(t), watch(t)
			cfg := func(base string) string { return `{"widgetId":"telemetry",` + c.config + `,"url":"` + base + `"}` }
			id := r.widget(cfg(own.url))
			r.mustPut(id, `{"set":{"`+c.secret+`":"sek"}}`)
			get := func() string {
				_, _, raw := askRemote(t, "GET", r.base+"/api/widget/"+itoa(id)+"/remote-stats", r.cookie, "")
				return raw
			}
			try := func(base, password string) string {
				_, _, raw := askRemote(t, "POST", r.base+"/api/widget/remote-stats/test", r.cookie,
					`{"id":`+itoa(id)+`,"config":`+cfg(base)+`,"password":"`+password+`"}`)
				return raw
			}
			if get(); own.hits.Load() == 0 {
				t.Fatal("its own server was not asked")
			}

			// A trial, which saves nothing.
			if out := try(other.url, ""); !refusedAsElsewhere(out) || other.hits.Load() != 0 {
				t.Errorf("trial elsewhere: %s (hits %d, saw %q)", out, other.hits.Load(), other.got())
			}
			// And a saved address.
			r.move(id, cfg(other.url))
			if out := get(); !refusedAsElsewhere(out) || other.hits.Load() != 0 {
				t.Errorf("reading elsewhere: %s (hits %d, saw %q)", out, other.hits.Load(), other.got())
			}
			// The saved widget now points there, which does not make the secret its own.
			if out := try(other.url, ""); !refusedAsElsewhere(out) || other.hits.Load() != 0 {
				t.Errorf("trial after the move: %s", out)
			}
			// What is typed in the form goes where the form says.
			if try(other.url, "typed"); other.hits.Load() == 0 {
				t.Error("a typed password was not tried")
			}
		})
	}
}

// Netdata sends no secret, and neither does a JSON endpoint with no header named.
func TestARemoteSourceThatSendsNoSecretIsNotHeldBack(t *testing.T) {
	for name, config := range map[string]string{
		"netdata":               `"source":"netdata"`,
		"custom with no header": `"source":"custom","cpu_path":"cpu"`,
	} {
		t.Run(name, func(t *testing.T) {
			r := newOriginRig(t)
			other := watch(t)
			id := r.widget(`{"widgetId":"telemetry","source":"glances","url":"http://old.test"}`)
			r.mustPut(id, `{"set":{"password":"p","header_value":"h"}}`)
			r.move(id, `{"widgetId":"telemetry",`+config+`,"url":"`+other.url+`"}`)

			_, a, raw := askRemote(t, "GET", r.base+"/api/widget/"+itoa(id)+"/remote-stats", r.cookie, "")
			if a.Error == "secret_again" || other.hits.Load() == 0 {
				t.Fatalf("%s", raw)
			}
		})
	}
}

// What an installation already had keeps working: it belongs to the address its
// widget has when the server first sees it, and stays there.
func TestSecretsSavedBeforeBelongToTheAddressTheirWidgetHas(t *testing.T) {
	r := newOriginRig(t)
	own, other := watch(t), watch(t)
	content := func(base string) string {
		return `{"widgetId":"api","url":"` + base + `","secret_headers":["X-Api-Key"]}`
	}
	id := r.widget(content(own.url))
	r.db.Exec(`INSERT INTO widget_secrets (item_id, name, value) VALUES (?, 'header.x-api-key', 'old')`, id)
	migrate := func() {
		if _, err := api.MigrateWidgetSecrets(r.db); err != nil {
			t.Fatal(err)
		}
	}

	migrate()
	if r.fetch(id); !strings.HasSuffix(own.got(), "|old") {
		t.Fatalf("a secret from before is no longer sent: %q", own.got())
	}
	r.move(id, content(other.url))
	migrate() // the next start
	if out := r.fetch(id); !refusedAsElsewhere(out) || other.hits.Load() != 0 {
		t.Errorf("a restart bound it to the new address: %s", out)
	}

	// An older release run for a while leaves new rows beside bound ones: only
	// the new ones are given the address.
	r.db.Exec(`INSERT INTO widget_secrets (item_id, name, value) VALUES (?, 'header.x-other', 'newer')`, id)
	migrate()
	if out := r.fetch(id); !refusedAsElsewhere(out) || other.hits.Load() != 0 {
		t.Errorf("a bound secret followed its newer neighbour: %s", out)
	}

	// One typed while the widget had no address stays with none.
	empty := r.widget(`{"widgetId":"api","url":""}`)
	r.mustPut(empty, `{"set":{"header.x-api-key":"nowhere"}}`)
	r.move(empty, content(other.url))
	migrate()
	if out := r.fetch(empty); !refusedAsElsewhere(out) || other.hits.Load() != 0 {
		t.Errorf("a secret with no address was given one: %s", out)
	}
}

// A browser that has not reloaded sends the key inside the content, beside the
// address it is for.
func TestCredentialsMovedOutOfContentKeepItsAddress(t *testing.T) {
	r := newOriginRig(t)
	own := watch(t)
	id := r.widget(`{"widgetId":"api","preset":"paperless","apiKey":"tok","url":"` + own.url + `/s","headers":{"Authorization":"Token tok"}}`)
	if _, err := api.MigrateWidgetSecrets(r.db); err != nil {
		t.Fatal(err)
	}
	if out := r.fetch(id); !strings.Contains(out, `"ok":true`) || !strings.Contains(own.got(), "Token tok") {
		t.Fatalf("%s, saw %q", out, own.got())
	}
	var origin sql.NullString
	r.db.QueryRow(`SELECT origin FROM widget_secrets WHERE item_id = ?`, id).Scan(&origin)
	if origin.String != own.url {
		t.Errorf("origin = %v", origin)
	}
}
