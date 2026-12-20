package api_test

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/api"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

func setupMuteServer(t *testing.T) (*httptest.Server, *sql.DB) {
	t.Helper()
	tmp, err := os.CreateTemp("", "lastboard_mute_*.db")
	if err != nil {
		t.Fatal(err)
	}
	tmp.Close()
	db, err := database.InitDB(tmp.Name())
	if err != nil {
		t.Fatal(err)
	}
	protect := middleware.AuthRequired(db.DB, testSecret)
	auth := api.NewAuthHandler(db.DB, testSecret)
	h := api.NewMonitorHandler(db.DB)
	mux := http.NewServeMux()
	mux.Handle("POST /api/login", http.HandlerFunc(auth.Login))
	mux.Handle("GET /api/monitor/overview", protect(http.HandlerFunc(h.GetOverview)))
	mux.Handle("GET /api/monitor/settings", protect(http.HandlerFunc(h.GetSettings)))
	mux.Handle("POST /api/monitor/settings", protect(http.HandlerFunc(h.UpdateSettings)))
	mux.Handle("POST /api/monitor/mute", protect(http.HandlerFunc(h.SetMute)))
	mux.Handle("DELETE /api/monitor/mute", protect(http.HandlerFunc(h.ClearMute)))
	server := httptest.NewServer(mux)
	t.Cleanup(func() {
		server.Close()
		db.Close()
		os.Remove(tmp.Name())
	})
	return server, db.DB
}

// monitoredBookmark gives an account a bookmark with its status check on, and returns its id.
func monitoredBookmark(t *testing.T, db *sql.DB, username string) int {
	t.Helper()
	var uid int
	if err := db.QueryRow(`SELECT id FROM users WHERE username = ?`, username).Scan(&uid); err != nil {
		t.Fatal(err)
	}
	res, err := db.Exec(`INSERT INTO items (user_id, type, x, y, w, h, content) VALUES (?, 'bookmark', 0, 0, 1, 1, ?)`,
		uid, `{"label":"Shop","url":"https://a.example","statusCheck":true}`)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return int(id)
}

type muteRow struct {
	ItemID     int        `json:"item_id"`
	Muted      bool       `json:"muted"`
	MutedUntil *time.Time `json:"muted_until"`
}

func overviewOf(t *testing.T, s *userSession, base string) []muteRow {
	t.Helper()
	code, body := pushCall(t, s, "GET", base+"/api/monitor/overview", "")
	var rows []muteRow
	if code != 200 || json.Unmarshal([]byte(body), &rows) != nil {
		t.Fatalf("overview: %d %s", code, body)
	}
	return rows
}

func TestAServiceCanBeMutedForAWhileOrUntilTurnedOnAndShowsItInTheOverview(t *testing.T) {
	server, db := setupMuteServer(t)
	createUser(t, db, "ana", "password1", "admin")
	ana := doLogin(t, server.URL, "ana", "password1")
	id := monitoredBookmark(t, db, "ana")

	if rows := overviewOf(t, ana, server.URL); len(rows) != 1 || rows[0].Muted || rows[0].MutedUntil != nil {
		t.Fatalf("before muting: %+v", rows)
	}

	before := time.Now()
	if code, body := pushCall(t, ana, "POST", server.URL+"/api/monitor/mute", fmt.Sprintf(`{"item_id":%d,"minutes":10}`, id)); code != 200 {
		t.Fatalf("mute for 10 minutes: %d %s", code, body)
	}
	rows := overviewOf(t, ana, server.URL)
	if !rows[0].Muted || rows[0].MutedUntil == nil {
		t.Fatalf("muted for a while: %+v", rows[0])
	}
	if d := rows[0].MutedUntil.Sub(before); d < 9*time.Minute || d > 11*time.Minute {
		t.Errorf("the mute ends in %v, want about 10 minutes", d)
	}

	if code, body := pushCall(t, ana, "POST", server.URL+"/api/monitor/mute", fmt.Sprintf(`{"item_id":%d,"minutes":0}`, id)); code != 200 {
		t.Fatalf("mute with no end: %d %s", code, body)
	}
	if rows := overviewOf(t, ana, server.URL); !rows[0].Muted || rows[0].MutedUntil != nil {
		t.Errorf("a mute with no end should be muted with a null end: %+v", rows[0])
	}

	if code, body := pushCall(t, ana, "DELETE", fmt.Sprintf("%s/api/monitor/mute?item_id=%d", server.URL, id), ""); code != 200 {
		t.Fatalf("turn back on: %d %s", code, body)
	}
	if rows := overviewOf(t, ana, server.URL); rows[0].Muted {
		t.Errorf("still muted after turning it back on: %+v", rows[0])
	}
}

func TestOneAccountCannotMuteAnothersService(t *testing.T) {
	server, db := setupMuteServer(t)
	createUser(t, db, "ana", "password1", "admin")
	createUser(t, db, "ben", "password1", "user")
	ben := doLogin(t, server.URL, "ben", "password1")
	id := monitoredBookmark(t, db, "ana")

	if code, _ := pushCall(t, ben, "POST", server.URL+"/api/monitor/mute", fmt.Sprintf(`{"item_id":%d,"minutes":5}`, id)); code != http.StatusNotFound {
		t.Errorf("muting another account's service answered %d, want 404", code)
	}
	var n int
	db.QueryRow(`SELECT COUNT(*) FROM monitor_mutes`).Scan(&n)
	if n != 0 {
		t.Errorf("a mute was stored for a service that is not theirs")
	}
	if code, _ := pushCall(t, ben, "DELETE", fmt.Sprintf("%s/api/monitor/mute?item_id=%d", server.URL, id), ""); code != http.StatusNotFound {
		t.Errorf("turning on another account's service answered %d, want 404", code)
	}
}

func TestAMuteRequestThatMakesNoSenseIsRefused(t *testing.T) {
	server, db := setupMuteServer(t)
	createUser(t, db, "ana", "password1", "admin")
	ana := doLogin(t, server.URL, "ana", "password1")
	id := monitoredBookmark(t, db, "ana")
	for _, body := range []string{
		`{"item_id":0,"minutes":5}`,
		fmt.Sprintf(`{"item_id":%d,"minutes":-1}`, id),
		fmt.Sprintf(`{"item_id":%d,"minutes":%d}`, id, 7*24*60+1),
		`not json`,
		strings.Repeat("x", 4000),
	} {
		if code, _ := pushCall(t, ana, "POST", server.URL+"/api/monitor/mute", body); code != http.StatusBadRequest {
			t.Errorf("%.40q answered %d, want 400", body, code)
		}
	}
	if code, _ := pushCall(t, ana, "DELETE", server.URL+"/api/monitor/mute?item_id=abc", ""); code != http.StatusBadRequest {
		t.Errorf("a bad id answered %d, want 400", code)
	}
}

func TestTheDaysOfACertificateWarningAreSavedPerAccountAndKeptWhenAPageDoesNotSendThem(t *testing.T) {
	server, db := setupMuteServer(t)
	createUser(t, db, "ana", "password1", "admin")
	createUser(t, db, "ben", "password1", "user")
	ana, ben := doLogin(t, server.URL, "ana", "password1"), doLogin(t, server.URL, "ben", "password1")
	days := func(s *userSession) int {
		code, body := pushCall(t, s, "GET", server.URL+"/api/monitor/settings", "")
		var got struct {
			Days int `json:"cert_warn_days"`
		}
		if code != 200 || json.Unmarshal([]byte(body), &got) != nil {
			t.Fatalf("settings: %d %s", code, body)
		}
		return got.Days
	}
	if days(ana) != 14 {
		t.Fatalf("the default is %d days, want 14", days(ana))
	}
	if code, body := pushCall(t, ana, "POST", server.URL+"/api/monitor/settings", `{"mode":"tab","interval_sec":300,"fail_threshold":1,"cert_warn_days":30}`); code != 200 {
		t.Fatalf("save: %d %s", code, body)
	}
	if days(ana) != 30 || days(ben) != 14 {
		t.Errorf("ana %d, ben %d: want 30 and 14", days(ana), days(ben))
	}
	// An old page sends the form without the field: what was chosen stays.
	pushCall(t, ana, "POST", server.URL+"/api/monitor/settings", `{"mode":"tab","interval_sec":300,"fail_threshold":2}`)
	if days(ana) != 30 {
		t.Errorf("a save without the field changed it to %d", days(ana))
	}
	on := func(s *userSession) bool {
		_, body := pushCall(t, s, "GET", server.URL+"/api/monitor/settings", "")
		var got struct {
			On *bool `json:"cert_warn_on"`
		}
		if json.Unmarshal([]byte(body), &got) != nil || got.On == nil {
			t.Fatalf("no cert_warn_on in %s", body)
		}
		return *got.On
	}
	if !on(ana) || !on(ben) {
		t.Error("the warning is on until an account switches it off")
	}
	pushCall(t, ana, "POST", server.URL+"/api/monitor/settings", `{"mode":"tab","interval_sec":300,"fail_threshold":2,"cert_warn_on":false}`)
	if on(ana) || !on(ben) {
		t.Errorf("switched off: ana %v, ben %v, want false and true", on(ana), on(ben))
	}
	pushCall(t, ana, "POST", server.URL+"/api/monitor/settings", `{"mode":"tab","interval_sec":300,"fail_threshold":2}`)
	if on(ana) {
		t.Error("a save without the field switched the warning back on")
	}
	pushCall(t, ana, "POST", server.URL+"/api/monitor/settings", `{"mode":"tab","interval_sec":300,"fail_threshold":2,"cert_warn_days":9999}`)
	if days(ana) != 90 {
		t.Errorf("9999 days was kept as %d, want 90", days(ana))
	}
}
