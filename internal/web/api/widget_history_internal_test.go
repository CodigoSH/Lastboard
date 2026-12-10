package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
)

type historyRig struct {
	*WidgetAPIHandler
	t     *testing.T
	url   string
	asked int
	reply string
	code  int
}

func newHistoryRig(t *testing.T) *historyRig {
	t.Helper()
	db, err := database.InitDB(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	rig := &historyRig{WidgetAPIHandler: NewWidgetAPIHandler(db.DB), t: t, reply: `{"total": 12, "left": 3, "rows": [{"n": 1}]}`, code: 200}
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rig.asked++
		w.WriteHeader(rig.code)
		w.Write([]byte(rig.reply))
	}))
	t.Cleanup(up.Close)
	rig.url = up.URL
	rig.exec(`INSERT INTO users (id, username, password) VALUES (?, 'nobody', 'x')`, nobody)
	return rig
}

func (r *historyRig) exec(q string, args ...any) int {
	r.t.Helper()
	res, err := r.DB.Exec(q, args...)
	if err != nil {
		r.t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return int(id)
}

// nobody is the account of a request with no session on it, as fetch makes them.
const nobody = 0

// widget adds an API widget of an account, with what its content says besides its address.
func (r *historyRig) widget(owner int, rest string) int {
	r.t.Helper()
	return r.exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'widget', 0, 0, 2, 1, ?)`,
		owner, `{"widgetId":"api","url":"`+r.url+`",`+rest+`}`)
}

func (r *historyRig) points(id int) (out []float64) {
	r.t.Helper()
	rows, err := r.DB.Query(`SELECT value FROM widget_history WHERE item_id = ? ORDER BY at`, id)
	if err != nil {
		r.t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var v float64
		if err := rows.Scan(&v); err != nil {
			r.t.Fatal(err)
		}
		out = append(out, v)
	}
	return out
}

// fetch is the widget asking.
func (r *historyRig) fetch(id int, body string) map[string]any {
	r.t.Helper()
	req := httptest.NewRequest("POST", "/", strings.NewReader(body))
	req.SetPathValue("id", strconv.Itoa(id))
	rec := httptest.NewRecorder()
	r.Fetch(rec, req)
	var out map[string]any
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
		r.t.Fatalf("fetch: %d %s", rec.Code, rec.Body)
	}
	return out
}

const withHistory = `"mappings":[{"path":"total"},{"path":"left"}],"show":{"history":true}`

func TestWidgetHistoryFollowsTheFirstFigure(t *testing.T) {
	for name, c := range map[string]struct{ rest, want string }{
		"off":                      {`"mappings":[{"path":"total"}]`, ""},
		"figures":                  {withHistory, "total"},
		"a list has its own":       {`"viewMode":"list","arrayPath":"rows","mappings":[{"path":"n"}],"figures":[{"path":" left "}],"show":{"history":true}`, "left"},
		"a list without figures":   {`"viewMode":"list","arrayPath":"rows","mappings":[{"path":"n"}],"show":{"history":true}`, ""},
		"a list from before views": {`"arrayPath":"rows","mappings":[{"path":"n"}],"show":{"history":true}`, ""},
		"figures with an array":    {`"viewMode":"metrics","arrayPath":"rows",` + withHistory, "total"},
		"a view written oddly":     {`"show":"yes","mappings":[{"path":"total"}]`, ""},
	} {
		t.Run(name, func(t *testing.T) {
			got, ok := readAPIWidget(`{"widgetId":"api","url":"http://a",` + c.rest + `}`)
			if !ok || got.URL != "http://a" || got.historyPath() != c.want {
				t.Errorf("ok %v, url %q, path %q, want %q", ok, got.URL, got.historyPath(), c.want)
			}
		})
	}
}

func TestWidgetHistoryNumber(t *testing.T) {
	for _, c := range []struct {
		in   any
		want float64
		ok   bool
	}{{12.5, 12.5, true}, {" 73 ", 73, true}, {"online", 0, false}, {"NaN", 0, false}, {"Inf", 0, false}, {nil, 0, false}, {true, 0, false}} {
		if got, ok := historyNumber(c.in); ok != c.ok || ok && got != c.want {
			t.Errorf("%v: %v %v", c.in, got, ok)
		}
	}
}

func TestWidgetHistoryKeepsOnePointAnHour(t *testing.T) {
	rig := newHistoryRig(t)
	on, off := rig.widget(nobody, withHistory), rig.widget(nobody, `"mappings":[{"path":"total"}]`)
	c, _ := readAPIWidget(`{"widgetId":"api","url":"http://a",` + withHistory + `}`)
	hour := time.Unix(1_765_360_800, 0)
	for i, at := range []time.Time{hour, hour.Add(59 * time.Minute), hour.Add(time.Hour)} {
		rig.keepPoint(context.Background(), on, c, map[string]any{"ok": true, "values": map[string]any{"total": float64(i)}}, at)
	}
	if got := rig.points(on); len(got) != 2 || got[0] != 0 || got[1] != 2 {
		t.Errorf("points: %v", got)
	}
	if out := rig.fetch(off, `{"paths":["total"],"history":true}`); out["history"] != nil || len(rig.points(off)) != 0 {
		t.Error("a widget without the chart keeps a history")
	}
}

func TestWidgetHistoryComesWithTheReadingWhenAsked(t *testing.T) {
	rig := newHistoryRig(t)
	id := rig.widget(nobody, withHistory)
	if out := rig.fetch(id, `{"paths":["total","left"]}`); out["ok"] != true || out["history"] != nil {
		t.Errorf("not asked for: %v", out)
	}
	// The service goes down: the reading says so, and the chart is still there.
	rig.code = 500
	out := rig.fetch(id, `{"paths":["total","left"],"history":true}`)
	points, _ := out["history"].([]any)
	if out["ok"] != false || len(points) != 1 {
		t.Fatalf("%v", out)
	}
	p := points[0].([]any)
	if at := int64(p[0].(float64)); at%3600 != 0 || time.Now().Unix()-at > 7200 || p[1] != 12.0 {
		t.Errorf("point: %v", p)
	}
}

func TestWidgetHistoryOfAnotherFigureIsAnotherLine(t *testing.T) {
	rig := newHistoryRig(t)
	id := rig.widget(nobody, withHistory)
	rig.fetch(id, `{"paths":["total"]}`)
	line := func(paths string) []any {
		points, _ := rig.fetch(id, `{"paths":[`+paths+`],"history":true}`)["history"].([]any)
		return points
	}
	rig.exec(`UPDATE items SET content = replace(content, '{"path":"total"},', '') WHERE id = ?`, id)
	if points := line(`"left"`); len(points) != 1 || points[0].([]any)[1] != 3.0 {
		t.Errorf("the line of another figure: %v", points)
	}
	rig.exec(`UPDATE items SET content = replace(content, ?, ?) WHERE id = ?`, rig.url, rig.url+"/other", id)
	if points := line(""); len(points) != 0 {
		t.Errorf("another address: %v", points)
	}
}

func TestKeepHistoryReadsForTheOwnersWhoMay(t *testing.T) {
	rig := newHistoryRig(t)
	bossID := rig.exec(`INSERT INTO users (username, password, role) VALUES ('boss', 'x', 'admin')`)
	memberID := rig.exec(`INSERT INTO users (username, password) VALUES ('member', 'x')`)
	rig.exec(`INSERT OR REPLACE INTO user_access (user_id, grants) VALUES (?, ?)`, memberID, access.Encode(access.Viewer()))
	boss, member := rig.widget(bossID, withHistory), rig.widget(memberID, withHistory)
	plain := rig.widget(bossID, `"mappings":[{"path":"total"}],"title":"history"`)

	now := time.Now()
	rig.keepHistoryOnce(context.Background(), now)
	if rig.asked != 1 {
		t.Errorf("the service was asked %d times", rig.asked)
	}
	if len(rig.points(boss)) != 1 || len(rig.points(member)) != 0 || len(rig.points(plain)) != 0 {
		t.Errorf("boss %v, member %v, plain %v", rig.points(boss), rig.points(member), rig.points(plain))
	}

	// An hour on, another point; a service that fails leaves none.
	rig.reply = `{"total": 15}`
	rig.keepHistoryOnce(context.Background(), now.Add(time.Hour))
	rig.code = 503
	rig.keepHistoryOnce(context.Background(), now.Add(2*time.Hour))
	if got := rig.points(boss); len(got) != 2 || got[1] != 15 {
		t.Errorf("points: %v", got)
	}

	// Thirty-one days later the line has nothing of today, and the widget takes its points with it.
	rig.code = 200
	rig.keepHistoryOnce(context.Background(), now.AddDate(0, 0, 31))
	if got := rig.points(boss); len(got) != 1 {
		t.Errorf("after a month: %v", got)
	}
	rig.exec(`DELETE FROM items WHERE id = ?`, boss)
	if got := rig.points(boss); len(got) != 0 {
		t.Errorf("after the widget: %v", got)
	}
}

func TestKeepHistoryReachesWhatItsOwnerReaches(t *testing.T) {
	rig := newHistoryRig(t) // The service is on this machine.
	member := rig.exec(`INSERT INTO users (username, password) VALUES ('member', 'x')`)
	may := func(g access.Grants) {
		rig.exec(`INSERT OR REPLACE INTO user_access (user_id, grants) VALUES (?, ?)`, member, access.Encode(g))
	}
	id := rig.widget(member, withHistory)
	may(access.Grants{WidgetAPI: true})
	rig.keepHistoryOnce(context.Background(), time.Now())
	if rig.asked != 0 {
		t.Error("an account kept to the internet reached the local network")
	}
	may(access.Grants{NetworkLocal: true})
	rig.keepHistoryOnce(context.Background(), time.Now())
	if rig.asked != 0 {
		t.Error("an account without API widgets had one read")
	}
	may(access.Grants{WidgetAPI: true, NetworkLocal: true})
	rig.keepHistoryOnce(context.Background(), time.Now())
	if rig.asked != 1 || len(rig.points(id)) != 1 {
		t.Errorf("asked %d, points %v", rig.asked, rig.points(id))
	}
}

func TestWidgetHistoryIsThirtyDays(t *testing.T) {
	rig := newHistoryRig(t)
	id := rig.widget(nobody, withHistory)
	c, _ := readAPIWidget(`{"widgetId":"api","url":"http://a",` + withHistory + `}`)
	now := time.Now()
	for _, days := range []int{31, 29, 0} {
		rig.keepPoint(context.Background(), id, c, map[string]any{"ok": true, "values": map[string]any{"total": float64(days)}}, now.AddDate(0, 0, -days))
	}
	points, err := rig.history(context.Background(), id, c, now)
	if err != nil || len(points) != 2 || points[0][1] != 29 {
		t.Errorf("%v %v", points, err)
	}
}

func TestKeepHistorySendsACredentialOnlyWhereItWasTypedFor(t *testing.T) {
	rig := newHistoryRig(t)
	boss := rig.exec(`INSERT INTO users (username, password, role) VALUES ('boss', 'x', 'admin')`)
	id := rig.widget(boss, `"secret_headers":["X-Api-Key"],`+withHistory)
	rig.exec(`INSERT INTO widget_secrets (item_id, name, value, origin) VALUES (?, 'header.x-api-key', 's', 'http://elsewhere.test')`, id)
	rig.keepHistoryOnce(context.Background(), time.Now())
	if rig.asked != 0 || len(rig.points(id)) != 0 {
		t.Errorf("asked %d, points %v", rig.asked, rig.points(id))
	}
}
