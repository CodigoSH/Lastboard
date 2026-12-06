package api

import (
	"context"
	"testing"
)

// Stopping the server cancels the cycles, but an alert on its way is let finish:
// cut off, it could be taken by the channel and not noted, and sent again after
// the restart.
func TestAnAlertOnItsWayIsNotCutOffByTheServerStopping(t *testing.T) {
	r, h := newAlertRig(t), newAlertHook(t)
	ctx, stop := context.WithCancel(context.Background())
	stop()
	r.m.evalAlertCode(ctx, r.item, false, 0, channels(1, h))
	r.settle()
	r.want(h, "down", "the server was stopping")
	if told, _ := r.store.Told(r.item.ID, toldDown); len(told) != 1 {
		t.Errorf("what the channel took was not noted: %v", told)
	}
}
