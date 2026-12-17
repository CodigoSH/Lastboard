package api

// What a channel was told stops counting once it is about something else, or
// once nothing will ever follow it up: otherwise a later outage is kept from the
// channel, or a recovery arrives about an address nobody watches any more.

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// Told of an outage, the channel is switched off; the service recovers, falls
// again, and the channel is back on: it hears of the new outage.
func TestAChannelOffDuringTheRecoveryHearsOfTheNextOutage(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	on, off := channels(1, h), channels(1)
	r.check(true, on)
	r.check(false, on)
	r.check(true, off)
	r.check(false, off)
	r.check(false, on)
	r.want(h, "down down", "the channel was off while the service came back")
}

// Told about one address, the bookmark is pointed at another that answers: no
// recovery is sent about it, and an outage of the new address is told.
func TestAnOutageOfAnOldAddressIsNotRecoveredFromByANewOne(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(true, cfg)
	r.check(false, cfg)
	r.item.URL = "https://other.example"
	r.check(true, cfg)
	r.want(h, "down", "the bookmark now points somewhere that answers")
	r.check(false, cfg)
	r.want(h, "down down", "the new address fell")
}

// Told of an outage, the channel is pointed somewhere else (same channel): the
// new destination hears of the outage that is still going on.
func TestAChannelPointedElsewhereHearsOfTheOngoingOutage(t *testing.T) {
	r, h1, h2 := newAlertRig(t), newAlertHook(t), newAlertHook(t)
	r.check(true, channels(1, h1))
	r.check(false, channels(1, h1))
	moved := channels(1, h2) // the same channel id, a new address
	r.check(false, moved)
	r.want(h2, "down", "the new destination")
	r.want(h1, "down", "the old destination")
}

// A bookmark that stops being watched while down is not recovered weeks later
// when it is watched again: what was told of it goes a day after the watching.
func TestABookmarkNoLongerWatchedForgetsItsOutage(t *testing.T) {
	r := newAlertRig(t)
	if err := r.store.MarkTold(r.item.ID, "cha", toldDown, time.Now(), r.item.URL, "webhook|x"); err != nil {
		t.Fatal(err)
	}
	if err := r.store.ForgetUnwatched(r.item.UserID, []int{r.item.ID}); err != nil {
		t.Fatal(err)
	}
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 1 {
		t.Fatalf("a bookmark still watched lost what was told of it: %v", told)
	}
	if err := r.store.ForgetUnwatched(r.item.UserID, nil); err != nil {
		t.Fatal(err)
	}
	ageUnwatched(t, r)
	if err := r.store.ForgetUnwatched(r.item.UserID, nil); err != nil {
		t.Fatal(err)
	}
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Errorf("a bookmark no longer watched kept what was told of it: %v", told)
	}
}

// ageUnwatched makes every outage waiting for its bookmark older than it is kept for.
func ageUnwatched(t *testing.T, r *alertRig) {
	t.Helper()
	res, err := r.db.Exec(`UPDATE monitor_told SET unwatched = ? WHERE unwatched > 0`, time.Now().Add(-toldKept-time.Hour).Unix())
	if err != nil {
		t.Fatal(err)
	}
	if n, _ := res.RowsAffected(); n != 1 {
		t.Fatalf("outages waiting for their bookmark: %d, want 1", n)
	}
}

// An account that leaves 24/7 monitoring forgets its outages once; one whose
// mode could not be read forgets nothing.
func TestAnAccountNoLongerWatchedForgetsItsOutagesOnce(t *testing.T) {
	r := newAlertRig(t)
	mark := func() {
		if err := r.store.MarkTold(r.item.ID, "cha", toldDown, time.Now(), r.item.URL, "webhook|x"); err != nil {
			t.Fatal(err)
		}
	}
	mark()
	r.m.quieten(r.item.UserID)
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Fatalf("leaving 24/7 kept what was told: %v", told)
	}
	mark()
	r.m.quieten(r.item.UserID) // the next tick: already done, nothing more
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 1 {
		t.Errorf("an account already quiet was cleared again on the next tick: %v", told)
	}
	r.m.awaken(r.item.UserID)
	r.m.quieten(r.item.UserID)
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Errorf("leaving 24/7 a second time did not clear: %v", told)
	}

	r.db.Close()
	if _, err := r.m.modeOf(r.item.UserID); err == nil {
		t.Errorf("a mode that could not be read was taken for one: it would read as off")
	}
}

// A recovery says how long the outage lasted up to when the service came back,
// not up to when the recovery was sent: a retry minutes later adds nothing.
func TestARecoveryRetriedLaterSaysHowLongTheOutageReallyLasted(t *testing.T) {
	r := newAlertRig(t)
	var mu sync.Mutex
	var bodies []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		b, _ := io.ReadAll(req.Body)
		mu.Lock()
		bodies = append(bodies, string(b))
		mu.Unlock()
	}))
	defer srv.Close()
	cfg := channels(1)
	cfg.Enabled, cfg.Type, cfg.URL, cfg.Channel = true, "webhook", srv.URL, "cha"
	if err := r.store.MarkTold(r.item.ID, "cha", toldDown, time.Now().Add(-3*time.Hour), r.item.URL, destOf(cfg)); err != nil {
		t.Fatal(err)
	}
	// It came back two hours ago; the recovery is only going out now.
	r.m.alertState[r.item.ID] = &itemAlert{user: r.item.UserID, back: time.Now().Add(-2 * time.Hour), retry: map[string]time.Time{}}
	r.m.evalAlertCode(context.Background(), r.item, true, 0, cfg)
	r.settle()
	mu.Lock()
	defer mu.Unlock()
	if len(bodies) != 1 || !strings.Contains(bodies[0], "1 h") {
		t.Errorf("the recovery should say the outage lasted 1 h, got %q", bodies)
	}
}

// The cycle itself drops what was told of a bookmark whose check was turned off.
func TestACycleDropsWhatWasToldOfABookmarkNoLongerChecked(t *testing.T) {
	r := newAlertRig(t)
	if _, err := r.db.Exec(`UPDATE users SET role = 'admin' WHERE id = ?`, r.item.UserID); err != nil {
		t.Fatal(err)
	}
	if err := r.store.MarkTold(r.item.ID, "cha", toldDown, time.Now(), r.item.URL, "webhook|x"); err != nil {
		t.Fatal(err)
	}
	r.m.itemsFor = r.store.MonitoredItemsForUser // the seeded bookmark has no check
	r.m.runCycleFor(r.item.UserID)
	ageUnwatched(t, r)
	r.m.runCycleFor(r.item.UserID)
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Errorf("a cycle kept what was told of a bookmark it no longer checks: %v", told)
	}
}

// The loop itself drops the outages of an account that is not in 24/7 mode.
func TestTheLoopDropsTheOutagesOfAnAccountNotWatched(t *testing.T) {
	r := newAlertRig(t)
	if err := r.store.MarkTold(r.item.ID, "cha", toldDown, time.Now(), r.item.URL, "webhook|x"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.db.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, 'off')`, r.item.UserID, keyMonMode); err != nil {
		t.Fatal(err)
	}
	r.m.tick(time.Now(), map[int]time.Time{})
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Errorf("an account out of 24/7 kept what it was told: %v", told)
	}
}

// A list of channels that cannot be read says nothing about which channels are
// on, so the service coming back must not make the account forget what its
// channels were told: they would never hear of the recovery, and the next outage
// would be sent as a new one.
func TestAnUnreadableListOfChannelsKeepsWhatWasToldWhenTheServiceRecovers(t *testing.T) {
	r := newAlertRig(t)
	uid := r.item.UserID
	if err := r.store.MarkTold(r.item.ID, "cha", toldDown, time.Now(), r.item.URL, "webhook|x"); err != nil {
		t.Fatal(err)
	}
	if err := NewUserSettings(r.db).Set(uid, keyMonChannels, "{not json"); err != nil {
		t.Fatal(err)
	}
	cfg := r.m.notifyCfg(uid).gate(true)
	r.check(true, cfg)
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 1 {
		t.Fatalf("the service came back while the channels could not be read and what was told was dropped: %v", told)
	}

	// Once the list reads again and has no channel on, the cleanup is the usual one.
	if err := saveChannels(NewUserSettings(r.db), uid, nil); err != nil {
		t.Fatal(err)
	}
	r.check(true, r.m.notifyCfg(uid).gate(true))
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Errorf("a readable list with no channel on left what was told: %v", told)
	}
}

// A certificate warning counts as told only to the destination it went to: a
// channel pointed somewhere else has not heard of it. A bookmark pointed at
// another address with the same certificate hears it again too.
func TestACertificateWarningIsToldAgainToAChannelPointedElsewhere(t *testing.T) {
	r, h1, h2 := newAlertRig(t), newAlertHook(t), newAlertHook(t)
	seen := seenCert{expires: time.Now().Add(10 * 24 * time.Hour)}
	eval := func(cfg notifyConfig) {
		t.Helper()
		r.m.evalCert(context.Background(), r.item, seen, cfg)
		r.settle()
	}
	eval(channels(1, h1))
	eval(channels(1, h1))
	r.want(h1, "certificate_expiring", "the same channel twice")
	eval(channels(1, h2)) // the same channel id, a new address
	r.want(h2, "certificate_expiring", "the channel was pointed somewhere else")
	r.later()
	eval(channels(1, h2))
	r.want(h2, "certificate_expiring", "told once, not at every check, after the move")

	r.later()
	r.item.URL = "https://other.example" // the same certificate, served at another address
	eval(channels(1, h2))
	r.want(h2, "certificate_expiring certificate_expiring", "the bookmark was pointed at another address")
}
