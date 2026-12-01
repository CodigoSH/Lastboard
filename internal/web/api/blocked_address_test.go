package api_test

import (
	"encoding/json"
	"net/http"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
)

// An account that may not reach the local network is told that, not that the
// host could not be reached: nothing was tried, and nothing on the host's side
// would fix it.
func TestAMemberWithoutTheLocalNetworkIsToldSoAndNotThatTheAgentIsDown(t *testing.T) {
	rig := newMemberRig(t)
	grants, _ := json.Marshal(access.Grants{Docker: access.Control})
	if _, err := rig.db.DB.Exec(`UPDATE user_access SET grants = ? WHERE user_id = ?`,
		string(grants), userID(t, rig.db.DB, "member")); err != nil {
		t.Fatal(err)
	}
	far := newFarEnd(t, http.StatusOK, `{"status":"ok"}`)
	rig.keeps("member", hostList(agentAt("h", far.Listener.Addr().String(), "t")))

	for _, req := range memberDockerCalls {
		code, answer := rig.call("member", "POST", req.path, req.body)
		if code != http.StatusBadGateway || answer != "monitorpage.cause_blocked" {
			t.Errorf("%s = %d %q, want 502 monitorpage.cause_blocked", req.path, code, answer)
		}
	}
	if got := far.calls(); len(got) != 0 {
		t.Errorf("the local address was reached: %v", got)
	}
}
