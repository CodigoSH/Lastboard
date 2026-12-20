package api

// A mute holds back what would be sent about one service and nothing else.
// What matters is how it ends: nothing was marked as told while it lasted, so a
// service still down when it is over is an outage nobody has heard of.

import (
	"context"
	"testing"
	"time"
)

// endMute makes a mute's time pass without waiting for it.
func endMute(t *testing.T, r *alertRig) {
	t.Helper()
	if _, err := r.db.Exec(`UPDATE monitor_mutes SET until = ? WHERE item_id = ?`, time.Now().Add(-time.Minute).Unix(), r.item.ID); err != nil {
		t.Fatal(err)
	}
}

func TestAnOutageDuringAMuteIsToldOnceItIsOverIfTheServiceIsStillDown(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(true, cfg)
	if err := r.store.SetMute(r.item.ID, time.Now().Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}
	for range 3 {
		r.check(false, cfg)
	}
	r.want(h, "", "the service is down while its alerts are muted")
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Fatalf("a mute marked the outage as told: %v", told)
	}

	endMute(t, r)
	r.check(false, cfg)
	r.want(h, "down", "the mute is over and the service is still down")
	r.check(false, cfg)
	r.want(h, "down", "told once, not at every check")
}

func TestAServiceThatIsBackWhenAMuteEndsIsNeverToldOf(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	if err := r.store.SetMute(r.item.ID, time.Now().Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}
	r.check(false, cfg)
	r.check(true, cfg)
	endMute(t, r)
	r.check(true, cfg)
	r.want(h, "", "it fell and recovered inside the mute")
}

// Told of an outage before the mute, the channel is not sent the recovery that
// comes during it, and it is not left "told": the next outage must reach it.
func TestARecoveryDuringAMuteIsNotSentAndTheNextOutageStillIs(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	r.check(true, cfg)
	r.check(false, cfg)
	r.want(h, "down", "before the mute")

	if err := r.store.SetMute(r.item.ID, time.Time{}); err != nil { // until turned back on
		t.Fatal(err)
	}
	r.check(true, cfg)
	r.want(h, "down", "the recovery came during the mute")
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 0 {
		t.Fatalf("the outage stayed told after a muted recovery: %v", told)
	}

	if err := r.store.ClearMute(r.item.ID); err != nil {
		t.Fatal(err)
	}
	r.check(false, cfg)
	r.want(h, "down down", "a new outage after the mute was turned off")
}

// A mute with no end holds back for as long as nobody turns it off, however long.
func TestAMuteWithNoEndHoldsUntilItIsTurnedOff(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	if err := r.store.SetMute(r.item.ID, time.Time{}); err != nil {
		t.Fatal(err)
	}
	if !r.store.Muted(r.item.ID, time.Now().Add(365*24*time.Hour)) {
		t.Fatal("a mute with no end ended")
	}
	r.check(false, cfg)
	r.want(h, "", "muted with no end")
	if err := r.store.ClearMute(r.item.ID); err != nil {
		t.Fatal(err)
	}
	r.check(false, cfg)
	r.want(h, "down", "turned off while still down")
}

// The mute is about one service: another one of the account is told as always.
func TestAMuteOnlyHoldsBackItsOwnService(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	other := r.item
	other.ID = seedItemFor(t, r.store, r.item.UserID)
	other.Name = "Blog"
	if err := r.store.SetMute(r.item.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	r.m.evalAlertCode(context.Background(), other, false, 0, cfg)
	r.settle()
	r.want(h, "down", "the service that is not muted fell")
}

func TestACertificateWarningWaitsForAMuteToEnd(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	cfg := channels(1, h)
	expires := time.Now().Add(5 * 24 * time.Hour)
	check := func() {
		r.m.evalCert(context.Background(), r.item, seenCert{expires: expires}, cfg)
		r.settle()
	}
	if err := r.store.SetMute(r.item.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	check()
	r.want(h, "", "muted")
	endMute(t, r)
	check()
	r.want(h, "certificate_expiring", "the mute is over and the certificate still ends soon")
	check()
	r.want(h, "certificate_expiring", "told once")
}

func TestMutesListsWhatIsMutedNowAndDropsWhatEnded(t *testing.T) {
	r := newAlertRig(t)
	uid := r.item.UserID
	timed, forever, ended := r.item.ID, seedItemFor(t, r.store, uid), seedItemFor(t, r.store, uid)
	stranger := seedItemFor(t, r.store, seedOtherUser(t, r))
	now := time.Now()
	for id, until := range map[int]time.Time{timed: now.Add(time.Hour), forever: {}, ended: now.Add(-time.Hour), stranger: now.Add(time.Hour)} {
		if err := r.store.SetMute(id, until); err != nil {
			t.Fatal(err)
		}
	}
	got, err := r.store.Mutes(uid, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("muted now: %v, want the timed one and the one with no end", got)
	}
	if e, ok := got[timed]; !ok || e.until == nil {
		t.Errorf("the timed mute lost its end: %+v", got[timed])
	}
	if e, ok := got[forever]; !ok || e.until != nil {
		t.Errorf("the mute with no end should have a nil end: %+v", got[forever])
	}
	var left int
	r.db.QueryRow(`SELECT COUNT(*) FROM monitor_mutes WHERE item_id = ?`, ended).Scan(&left)
	if left != 0 {
		t.Error("a mute that ended was kept")
	}
	r.db.QueryRow(`SELECT COUNT(*) FROM monitor_mutes WHERE item_id = ?`, stranger).Scan(&left)
	if left != 1 {
		t.Error("another account's mute was touched")
	}
}

func seedOtherUser(t *testing.T, r *alertRig) int {
	t.Helper()
	res, err := r.db.Exec(`INSERT INTO users (username, password) VALUES ('other', 'p')`)
	if err != nil {
		t.Fatal(err)
	}
	id, _ := res.LastInsertId()
	return int(id)
}

func TestAMuteGoesWithItsBookmark(t *testing.T) {
	r := newAlertRig(t)
	if err := r.store.SetMute(r.item.ID, time.Time{}); err != nil {
		t.Fatal(err)
	}
	if _, err := r.db.Exec(`DELETE FROM items WHERE id = ?`, r.item.ID); err != nil {
		t.Fatal(err)
	}
	var n int
	r.db.QueryRow(`SELECT COUNT(*) FROM monitor_mutes`).Scan(&n)
	if n != 0 {
		t.Errorf("a deleted bookmark left %d mutes behind", n)
	}
}
