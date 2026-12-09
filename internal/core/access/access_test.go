package access

import "testing"

var allCaps = []Cap{
	BoardEdit, BoardMultiple, BoardTransfer, IconsInternet, WidgetAPI, WidgetRemoteStats, ServiceControl,
	DockerView, DockerControl, ProxmoxView, ProxmoxControl,
	WatchStatus, WatchMonitor, WatchAlerts, ServerTelemetry,
}

// What each profile allows, written out in full so a change to a profile is a
// change to this table that somebody has to read.
func TestWhatEachProfileAllows(t *testing.T) {
	want := map[string]map[Cap]bool{
		ProfileViewer: {ServerTelemetry: true},
		ProfileStandard: {
			BoardEdit: true, BoardMultiple: true, BoardTransfer: true, IconsInternet: true,
			WidgetAPI: true, WatchStatus: true, ServerTelemetry: true,
		},
		ProfileHomelab: {
			BoardEdit: true, BoardMultiple: true, BoardTransfer: true, IconsInternet: true,
			WidgetAPI: true, WidgetRemoteStats: true, ServiceControl: true,
			DockerView: true, DockerControl: true, ProxmoxView: true, ProxmoxControl: true,
			WatchStatus: true, WatchMonitor: true, WatchAlerts: true, ServerTelemetry: true,
		},
	}
	for name, allowed := range want {
		g, ok := Named(name)
		if !ok {
			t.Fatalf("%s is not a profile", name)
		}
		for _, c := range allCaps {
			if got := g.Allows(c); got != allowed[c] {
				t.Errorf("%s: Allows(%s) = %v, want %v", name, c, got, allowed[c])
			}
		}
	}
	if Viewer().NetworkLocal || Standard().NetworkLocal || !Homelab().NetworkLocal {
		t.Error("only Homelab reaches the local network")
	}
}

// The administrator's own capability is not something a member can be given,
// whatever its grants say.
func TestNoGrantsAllowWhatOnlyTheAdministratorMayDo(t *testing.T) {
	everything := Homelab()
	if everything.Allows(Admin) {
		t.Error("a member was allowed Admin")
	}
	if everything.Allows(Cap("something_new")) {
		t.Error("a capability the catalogue does not know must be refused, not allowed")
	}
}

func TestDependentPermissions(t *testing.T) {
	g := Grants{BoardMultiple: true, WatchAlerts: true, ServiceControl: true}
	if g.Allows(BoardMultiple) {
		t.Error("more boards without editing boards")
	}
	if g.Allows(WatchAlerts) {
		t.Error("alerts without monitoring")
	}
	if g.Allows(ServiceControl) {
		t.Error("service buttons without the widgets they are on")
	}
	g.BoardEdit, g.WatchMonitor, g.WidgetAPI = true, true, true
	if !g.Allows(BoardMultiple) || !g.Allows(WatchAlerts) || !g.Allows(ServiceControl) {
		t.Error("with what they depend on, all three are allowed")
	}
}

func TestLevels(t *testing.T) {
	view := Grants{Docker: View, Proxmox: View}
	if !view.Allows(DockerView) || view.Allows(DockerControl) || !view.Allows(ProxmoxView) || view.Allows(ProxmoxControl) {
		t.Error("View reads and does not control")
	}
	none := Grants{}
	if none.Allows(DockerView) || none.Allows(ProxmoxView) {
		t.Error("None offers nothing")
	}
}

func TestProfileOf(t *testing.T) {
	for _, name := range []string{ProfileViewer, ProfileStandard, ProfileHomelab} {
		g, _ := Named(name)
		if got := ProfileOf(g); got != name {
			t.Errorf("ProfileOf(%s) = %s", name, got)
		}
	}
	g := Standard()
	g.NetworkLocal = true
	if ProfileOf(g) != ProfileCustom {
		t.Error("a profile with one switch changed is custom")
	}
	if _, ok := Named(ProfileCustom); ok {
		t.Error("custom is not a profile one can start from")
	}
}

// Accounts that existed before permissions keep what they could do.
func TestExistingAccountsKeepWhatTheyHad(t *testing.T) {
	if Existing() != Homelab() {
		t.Error("an existing member must keep everything it could do before the update")
	}
}

func TestDecode(t *testing.T) {
	// A round trip keeps everything.
	g := Homelab()
	g.Docker = View
	if Decode(Encode(g)) != g {
		t.Error("Encode then Decode changed the grants")
	}
	// A permission the stored text predates takes the Standard value, never more.
	old := Decode(`{"board_edit":false}`)
	if old.BoardEdit {
		t.Error("a field that is stored keeps its stored value")
	}
	if old.NetworkLocal || old.Docker != None || !old.WidgetAPI {
		t.Errorf("fields the text does not have take Standard's values, got %+v", old)
	}
	// Unreadable text reaches nothing.
	if Decode("not json") != Viewer() {
		t.Error("unreadable grants must fall back to Viewer")
	}
	// Levels outside the scale are clamped.
	if c := Decode(`{"docker":7,"proxmox":-3}`); c.Docker != Control || c.Proxmox != None {
		t.Errorf("levels must be clamped, got docker=%d proxmox=%d", c.Docker, c.Proxmox)
	}
}

// What a Homelab account looked like when 1.11 stored it: every field but
// service_control. Written out rather than derived from Homelab(), so it stays
// what an older version wrote.
const homelabBefore112 = `{"board_edit":true,"board_multiple":true,"board_transfer":true,"icons_internet":true,` +
	`"widget_api":true,"widget_remote_stats":true,"network_local":true,"docker":2,"proxmox":2,` +
	`"watch_status":true,"watch_monitor":true,"watch_alerts":true,"server_telemetry":true}`

func TestHomelabFromBeforeServiceControlGainsIt(t *testing.T) {
	// Without the step, the old Homelab reads as custom and cannot press anything.
	if ProfileOf(Decode(homelabBefore112)) != ProfileCustom || Decode(homelabBefore112).Allows(ServiceControl) {
		t.Fatal("the stored text no longer predates service_control; the fixture is wrong")
	}
	raw, changed := GainsServiceControl(homelabBefore112)
	if !changed {
		t.Fatal("an old Homelab account must gain service_control")
	}
	if g := Decode(raw); ProfileOf(g) != ProfileHomelab || !g.Allows(ServiceControl) {
		t.Errorf("after the step it is Homelab with the buttons, got %s %+v", ProfileOf(g), g)
	}
	// Once written it is never touched again.
	if _, again := GainsServiceControl(raw); again {
		t.Error("the step ran twice on the same account")
	}
}

func TestOnlyAnExactOldHomelabGainsServiceControl(t *testing.T) {
	for name, raw := range map[string]string{
		"standard": `{"board_edit":true,"board_multiple":true,"board_transfer":true,"icons_internet":true,"widget_api":true,"watch_status":true,"server_telemetry":true}`,
		"homelab, docker only viewed": `{"board_edit":true,"board_multiple":true,"board_transfer":true,"icons_internet":true,` +
			`"widget_api":true,"widget_remote_stats":true,"network_local":true,"docker":1,"proxmox":2,` +
			`"watch_status":true,"watch_monitor":true,"watch_alerts":true,"server_telemetry":true}`,
		"chosen off by the administrator": Encode(func() Grants { g := Homelab(); g.ServiceControl = false; return g }()),
		"unreadable":                      "not json",
	} {
		if out, changed := GainsServiceControl(raw); changed || out != raw {
			t.Errorf("%s: changed to %s", name, out)
		}
	}
}

// A restore reads the file through Restored: an old Homelab account comes back
// with the buttons, a choice written by a newer version comes back as it was,
// and out-of-scale or unreadable text is still made safe.
func TestRestored(t *testing.T) {
	if g := Decode(Restored(homelabBefore112)); ProfileOf(g) != ProfileHomelab || !g.Allows(ServiceControl) {
		t.Errorf("an old Homelab account came back as %s", ProfileOf(g))
	}
	off := Homelab()
	off.ServiceControl = false
	if Decode(Restored(Encode(off))) != off {
		t.Error("a newer backup's choice was changed on the way back")
	}
	if g := Decode(Restored(`{"docker":7}`)); g.Docker != Control {
		t.Errorf("levels must still be clamped, got %d", g.Docker)
	}
	if Decode(Restored("not json")) != Viewer() {
		t.Error("unreadable grants must still fall back to Viewer")
	}
}
