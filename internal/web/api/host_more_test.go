package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"runtime"
	"testing"
)

func TestMountsAreDisksEachOnce(t *testing.T) {
	table := `/dev/nvme0n1p2 / btrfs rw,relatime 0 0
proc /proc proc rw 0 0
tmpfs /run tmpfs rw 0 0
/dev/nvme0n1p2 /home btrfs rw,subvol=/home 0 0
/dev/nvme0n1p1 /boot/efi vfat rw 0 0
/dev/sdb1 /mnt/My\040Backup ext4 rw 0 0
nas:/share /mnt/nas nfs4 rw 0 0
/dev/fuse /mnt/x fuse.sshfs rw 0 0
/dev/sdc1 /var/lib/docker/overlay ext4 rw 0 0
overlay /var/lib/containers/x overlay rw 0 0
/dev/sda1 /data xfs rw 0 0
/dev/sdd1 /etc/hosts ext4 rw 0 0
/dev/sdd1 /etc/resolv.conf ext4 rw 0 0
/dev/sdd1 /var/lib/lastboard ext4 rw 0 0`
	got := fmt.Sprint(mountsOf(table))
	if want := "[[/ /dev/nvme0n1p2] [/data /dev/sda1] [/mnt/My Backup /dev/sdb1] [/var/lib/lastboard /dev/sdd1]]"; got != want {
		t.Errorf("mounts:\n got %s\nwant %s", got, want)
	}
	if unescapeMount(`a\\b\04`) != `a\\b\04` {
		t.Error("an escape cut short")
	}
}

func TestDiskShareIsOfWhatCanBeWritten(t *testing.T) {
	// df: 75 used of 100, 20 left to write (5 kept for the system): 79 %.
	d, ok := diskUse("/", "/dev/sda1", 75, 100, 20)
	if !ok || d.Percent != 78.9 || d.Size != 100 || d.Used != 75 {
		t.Errorf("%+v %v", d, ok)
	}
	if _, ok := diskUse("/", "", 0, 0, 0); ok {
		t.Error("a disk of no size")
	}
}

func TestEachCoreOnItsOwn(t *testing.T) {
	a := "cpu  20 0 20 160 0 0 0 0 0 0\ncpu0 10 0 10 80 0 0 0 0 0 0\ncpu1 10 0 10 80 0 0 0 0 0 0\nintr 1 2 3\n"
	b := "cpu  95 0 45 260 0 0 0 0 0 0\ncpu0 85 0 35 80 0 0 0 0 0 0\ncpu1 10 0 10 180 0 0 0 0 0 0\n"
	ia, ta := coreTimes(a)
	ib, tb := coreTimes(b)
	if len(ia) != 2 {
		t.Fatalf("cores: %v", ia)
	}
	if got := fmt.Sprint(coreUse(ia, ta, ib, tb)); got != "[100 0]" {
		t.Errorf("use: %s", got)
	}
	if coreUse(ia[:1], ta[:1], ib, tb) != nil {
		t.Error("cores that are not the same ones")
	}
	if fmt.Sprint(loadAverages("0.52 0.58 0.59 1/389 12345")) != "[0.52 0.58 0.59]" || loadAverages("0.5") != nil || loadAverages("a b c") != nil {
		t.Error("load averages")
	}
}

func TestRemoteCoresAndDisks(t *testing.T) {
	cores := glancesCoreUse([]byte(`{"cpu": 9, "mem": 9, "percpu": [{"cpu_number": 0, "total": 12.34}, {"cpu_number": 1, "total": 100}]}`))
	if fmt.Sprint(cores) != "[12.3 100]" {
		t.Errorf("glances cores: %v", cores)
	}
	if glancesCoreUse([]byte(`{"percpu": [{"total": null}]}`)) != nil {
		t.Error("a core with no reading")
	}
	disks := parseGlancesDisks([]byte(`[
		{"device_name": "/dev/sdb1", "mnt_point": "/srv", "size": 200, "used": 150, "free": 50},
		{"device_name": "/dev/sda1", "mnt_point": "/", "size": 100, "used": 30, "free": 70},
		{"device_name": "/dev/sda1", "mnt_point": "/", "size": 100, "used": 30, "free": 70},
		{"device_name": "/dev/sdb1", "mnt_point": "/srv/bound/again", "size": 200, "used": 150, "free": 50},
		{"device_name": "x", "mnt_point": "/boot/efi", "size": 1, "used": 1, "free": 0},
		{"device_name": "y", "mnt_point": "/z", "size": null, "used": 1, "free": 0}]`))
	if len(disks) != 2 || disks[0].Mount != "/" || disks[0].Percent != 30 || disks[1].Mount != "/srv" || disks[1].Percent != 75 {
		t.Errorf("glances disks: %+v", disks)
	}

	body := []byte(`{
		"system.cpu": {"dimensions": {"idle": {"value": 50}}},
		"system.load": {"dimensions": {"load1": {"value": 1}, "load5": {"value": 0.5}, "load15": {"value": 0.25}}},
		"cpu.cpu0": {"dimensions": {"user": {"value": 30}, "system": {"value": 10}}},
		"cpu.cpu2": {"dimensions": {"user": {"value": 5}, "idle": {"value": 90}}},
		"disk_space._": {"family": "/", "dimensions": {"used": {"value": 30}, "avail": {"value": 70}}},
		"disk_space._mnt_data": {"family": "/mnt/data", "dimensions": {"used": {"value": 3}, "avail": {"value": 1}, "reserved_for_root": {"value": 1}}},
		"disk_space._dev": {"family": "/dev", "dimensions": {"used": {"value": 0}, "avail": {"value": 1}}}}`)
	s, ok := parseNetdataAllmetrics(body, remoteWant{cores: true, disks: true})
	if !ok || fmt.Sprint(s.Cores) != "[40 10]" || fmt.Sprint(s.Loads) != "[1 0.5 0.25]" {
		t.Errorf("netdata cores: %v %v %v", ok, s.Cores, s.Loads)
	}
	if len(s.Disks) != 2 || s.Disks[0].Mount != "/" || s.Disks[1].Mount != "/mnt/data" || s.Disks[1].Percent != 75 || s.Disks[1].Size != 5<<30 {
		t.Errorf("netdata disks: %+v", s.Disks)
	}
	if s, _ := parseNetdataAllmetrics(body, remoteWant{}); s.Cores != nil || s.Loads != nil || s.Disks != nil {
		t.Errorf("what nobody asked for: %+v", s)
	}
	if w := parseWant("cores,disks"); !w.cores || !w.disks || w.load {
		t.Errorf("want: %+v", w)
	}
}

func TestHostMoreAnswersWhatIsAsked(t *testing.T) {
	ask := func(want string) hostMore {
		rec := httptest.NewRecorder()
		GetHostMore(rec, httptest.NewRequest(http.MethodGet, "/api/server/more?want="+want, nil))
		var out hostMore
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || !out.OK {
			t.Fatalf("%s: %v %s", want, err, rec.Body)
		}
		if rec.Header().Get("Cache-Control") != "no-store" {
			t.Error("a reading kept")
		}
		return out
	}
	if out := ask(""); out.Cores != nil || out.Disks != nil || out.Loads != nil {
		t.Errorf("unasked: %+v", out)
	}
	out := ask("cores,disks")
	if len(out.Cores) != runtime.NumCPU() && len(out.Cores) == 0 {
		t.Errorf("cores: %v", out.Cores)
	}
	if len(out.Loads) != 3 {
		t.Errorf("loads: %v", out.Loads)
	}
	for _, d := range out.Disks {
		if d.Size == 0 || d.Percent < 0 || d.Percent > 100 || d.Mount == "" {
			t.Errorf("disk: %+v", d)
		}
	}
}

func TestADiskWithoutItsNamesKeepsItsFigures(t *testing.T) {
	disks := []DiskUse{{Mount: "/", Device: "/dev/sda1", Percent: 10}, {Mount: "/home/ana", Device: "tank/ana", Percent: 20}}
	nameless(disks)
	if fmt.Sprint(disks) != fmt.Sprint([]DiskUse{{Mount: "/", Percent: 10}, {Mount: "#2", Percent: 20}}) {
		t.Errorf("%+v", disks)
	}
}
