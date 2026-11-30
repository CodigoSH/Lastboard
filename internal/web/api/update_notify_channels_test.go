package api

// Each channel hears of each version once, and only a channel that took it
// counts as told: one that failed, or one that starts later, still hears of it.

import (
	"context"
	"testing"
)

func updatesTo(id, url string) notifyChannel {
	return notifyChannel{ID: id, Type: "webhook", URL: url, Enabled: true, Updates: true}
}

func TestAChannelThatDidNotTakeTheVersionIsToldAlone(t *testing.T) {
	good, bad := newRecorder(t, 200), newRecorder(t, 500)
	f := newUpdateFixture(t, []notifyChannel{updatesTo("good", good.srv.URL), updatesTo("bad", bad.srv.URL)})
	f.h.notifyUpdate(context.Background())
	f.h.notifyUpdate(context.Background())
	if good.count() != 1 || bad.count() != 2 {
		t.Errorf("the one that took it was told %d times (want 1), the one that failed %d (want 2)", good.count(), bad.count())
	}
}

func TestAChannelAddedLaterHearsOfTheVersionWaiting(t *testing.T) {
	first, later := newRecorder(t, 200), newRecorder(t, 200)
	f := newUpdateFixture(t, []notifyChannel{updatesTo("a", first.srv.URL)})
	f.h.notifyUpdate(context.Background())
	if err := saveChannels(f.store, f.admin, []notifyChannel{updatesTo("a", first.srv.URL), updatesTo("b", later.srv.URL)}); err != nil {
		t.Fatal(err)
	}
	f.h.notifyUpdate(context.Background())
	if first.count() != 1 || later.count() != 1 {
		t.Errorf("first %d (want 1), added later %d (want 1)", first.count(), later.count())
	}
}

func TestAChannelPointedElsewhereHearsOfTheVersionAgain(t *testing.T) {
	old, moved := newRecorder(t, 200), newRecorder(t, 200)
	f := newUpdateFixture(t, []notifyChannel{updatesTo("a", old.srv.URL)})
	f.h.notifyUpdate(context.Background())
	if err := saveChannels(f.store, f.admin, []notifyChannel{updatesTo("a", moved.srv.URL)}); err != nil {
		t.Fatal(err)
	}
	f.h.notifyUpdate(context.Background())
	if old.count() != 1 || moved.count() != 1 {
		t.Errorf("old %d (want 1), new destination %d (want 1)", old.count(), moved.count())
	}
}

// An earlier version kept one release for all channels. Starting turns it into
// one for each channel that carries updates then: none of them is told again,
// and a channel that starts carrying them later hears of the one waiting.
func TestTheOldSingleMarkCountsForTheChannelsThereWereAtStart(t *testing.T) {
	had, later := newRecorder(t, 200), newRecorder(t, 200)
	f := newUpdateFixture(t, []notifyChannel{updatesTo("a", had.srv.URL)})
	if err := f.store.Set(f.admin, keyUpdateNotified, f.latest); err != nil {
		t.Fatal(err)
	}
	if err := MigrateUserSettings(f.h.DB); err != nil {
		t.Fatal(err)
	}
	if err := saveChannels(f.store, f.admin, []notifyChannel{updatesTo("a", had.srv.URL), updatesTo("b", later.srv.URL)}); err != nil {
		t.Fatal(err)
	}
	if err := MigrateUserSettings(f.h.DB); err != nil { // the next start changes nothing
		t.Fatal(err)
	}
	f.h.notifyUpdate(context.Background())
	if had.count() != 0 || later.count() != 1 {
		t.Errorf("the channel already told %d (want 0), the new one %d (want 1)", had.count(), later.count())
	}
}
