package api

import (
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// What Server Health reads of this machine only for the views that draw it: each
// core on its own, the three load averages and every disk. They are asked for
// by the widget, not sent to every page over the socket.

// DiskUse is how full one filesystem is, in bytes, as df counts it: the share
// is of what can be written, without the room kept for the system.
type DiskUse struct {
	Mount   string  `json:"mount"`
	Device  string  `json:"device,omitempty"`
	Used    uint64  `json:"used"`
	Size    uint64  `json:"size"`
	Percent float64 `json:"pct"`
}

// disksShown is how many disks a widget lists.
const disksShown = 8

// localFilesystems are the kinds a disk is formatted with. One over the network
// is left out: asking it how full it is can wait for as long as the server does
// not answer. So is FUSE, whose answer is a program's that may hang.
var localFilesystems = map[string]bool{
	"ext2": true, "ext3": true, "ext4": true, "xfs": true, "btrfs": true, "zfs": true, "f2fs": true,
	"vfat": true, "exfat": true, "ntfs3": true, "jfs": true, "reiserfs": true, "bcachefs": true, "nilfs2": true,
}

// systemMount is a place the system keeps for itself, never a disk of the user.
// A container runtime mounts single files under /etc from the machine's disk.
func systemMount(mount string) bool {
	for _, p := range []string{"/etc", "/proc", "/sys", "/dev", "/run", "/snap", "/var/lib/docker", "/var/lib/containers", "/boot/efi"} {
		if mount == p || strings.HasPrefix(mount, p+"/") {
			return true
		}
	}
	return false
}

// mountsOf reads /proc/mounts: the disks worth showing, each once. A device
// mounted in several places (a bind mount, a subvolume) is the place with the
// shortest path.
func mountsOf(table string) [][2]string {
	byDevice := map[string]string{}
	for _, line := range strings.Split(table, "\n") {
		f := strings.Fields(line)
		if len(f) < 3 || !localFilesystems[f[2]] {
			continue
		}
		device, mount := unescapeMount(f[0]), unescapeMount(f[1])
		if systemMount(mount) {
			continue
		}
		if was, ok := byDevice[device]; !ok || len(mount) < len(was) {
			byDevice[device] = mount
		}
	}
	out := make([][2]string, 0, len(byDevice))
	for device, mount := range byDevice {
		out = append(out, [2]string{mount, device})
	}
	sort.Slice(out, func(i, j int) bool { return mountLess(out[i][0], out[j][0]) })
	return out
}

// mountLess puts the root first and the rest in order of their path.
func mountLess(a, b string) bool {
	if a == "/" || b == "/" {
		return a == "/" && b != "/"
	}
	return a < b
}

// unescapeMount undoes the kernel's octal escapes: a space is \040.
func unescapeMount(s string) string {
	if !strings.Contains(s, `\`) {
		return s
	}
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+3 < len(s) {
			if n, err := strconv.ParseUint(s[i+1:i+4], 8, 8); err == nil {
				b.WriteByte(byte(n))
				i += 3
				continue
			}
		}
		b.WriteByte(s[i])
	}
	return b.String()
}

// diskOf is how full the filesystem at mount is.
func diskOf(mount, device string) (DiskUse, bool) {
	used, size, avail, ok := util.DiskUsage(mount)
	if !ok {
		return DiskUse{}, false
	}
	return diskUse(mount, device, used, size, avail)
}

// diskUse is one disk from what it holds, its size and what is left to write.
func diskUse(mount, device string, used, size, avail uint64) (DiskUse, bool) {
	if size == 0 || used+avail == 0 {
		return DiskUse{}, false
	}
	share := pct(float64(used) / float64(used+avail) * 100)
	if share == nil {
		return DiskUse{}, false
	}
	return DiskUse{Mount: mount, Device: device, Used: used, Size: size, Percent: *share}, true
}

func hostDisks() []DiskUse {
	table, err := os.ReadFile("/proc/self/mounts")
	if err != nil {
		return nil
	}
	out := []DiskUse{}
	for _, m := range mountsOf(string(table)) {
		if d, ok := diskOf(m[0], m[1]); ok {
			out = append(out, d)
		}
		if len(out) == disksShown {
			break
		}
	}
	return out
}

// coreTimes is what each core has been idle and has run in all, in order.
func coreTimes(stat string) (idle, total []uint64) {
	for _, line := range strings.Split(stat, "\n") {
		f := strings.Fields(line)
		// "cpu" alone is all of them together.
		if len(f) < 5 || !strings.HasPrefix(f[0], "cpu") || f[0] == "cpu" {
			continue
		}
		var sum uint64
		for _, v := range f[1:] {
			n, _ := strconv.ParseUint(v, 10, 64)
			sum += n
		}
		was, _ := strconv.ParseUint(f[4], 10, 64)
		idle, total = append(idle, was), append(total, sum)
	}
	return idle, total
}

// coreUse is how busy each core was between two readings; nil where the cores
// are not the same ones (one was taken offline).
func coreUse(idleA, totalA, idleB, totalB []uint64) []float64 {
	if len(idleA) != len(idleB) || len(totalA) != len(totalB) || len(idleA) != len(totalA) {
		return nil
	}
	out := make([]float64, len(idleB))
	for i := range idleB {
		if totalB[i] <= totalA[i] || idleB[i] < idleA[i] {
			continue
		}
		if v := pct(100 * (1 - float64(idleB[i]-idleA[i])/float64(totalB[i]-totalA[i]))); v != nil {
			out[i] = *v
		}
	}
	return out
}

// coreMeter measures from one request to the next, as processMeter does.
type coreMeter struct {
	mu          sync.Mutex
	at          time.Time
	idle, total []uint64
	use         []float64
}

func readCoreTimes() ([]uint64, []uint64, error) {
	b, err := os.ReadFile("/proc/stat")
	if err != nil {
		return nil, nil, err
	}
	idle, total := coreTimes(string(b))
	if len(idle) == 0 {
		return nil, nil, errRemoteUnsupported
	}
	return idle, total, nil
}

func (m *coreMeter) read() ([]float64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	age := time.Since(m.at)
	if age < processesFresh && m.use != nil {
		return m.use, nil
	}
	if age > processesStale || len(m.idle) == 0 {
		idle, total, err := readCoreTimes()
		if err != nil {
			return nil, err
		}
		m.idle, m.total = idle, total
		time.Sleep(250 * time.Millisecond)
	}
	idle, total, err := readCoreTimes()
	if err != nil {
		return nil, err
	}
	m.use = coreUse(m.idle, m.total, idle, total)
	m.at, m.idle, m.total = time.Now(), idle, total
	return m.use, nil
}

var cores coreMeter

// loadAverages are the averages of the last one, five and fifteen minutes.
func loadAverages(loadavg string) []float64 {
	f := strings.Fields(loadavg)
	if len(f) < 3 {
		return nil
	}
	out := make([]float64, 3)
	for i := range out {
		v, err := strconv.ParseFloat(f[i], 64)
		if err != nil {
			return nil
		}
		out[i] = v
	}
	return out
}

// hostMore is this machine's answer to what a view asks for.
type hostMore struct {
	OK    bool      `json:"ok"`
	Error string    `json:"error,omitempty"`
	Cores []float64 `json:"cores,omitempty"`
	Loads []float64 `json:"loads,omitempty"`
	Disks []DiskUse `json:"disks,omitempty"`
}

// nameless leaves each disk its figures and takes what says where it is: the
// root stays "/", the others are numbered.
func nameless(disks []DiskUse) {
	for i := range disks {
		if disks[i].Mount != "/" {
			disks[i].Mount = "#" + strconv.Itoa(i+1)
		}
		disks[i].Device = ""
	}
}

// GET /api/server/more?want=cores,disks
func GetHostMore(w http.ResponseWriter, r *http.Request) {
	out := readHostMore(parseWant(r.URL.Query().Get("want")))
	// Where a disk is mounted and on what can name people and show how the
	// machine is laid out, which is for whoever runs it.
	if a, ok := accountFrom(r); !ok || !a.Allows(access.Admin) {
		nameless(out.Disks)
	}
	writeFresh(w, out)
}

func readHostMore(want remoteWant) hostMore {
	out := hostMore{OK: true}
	if want.cores {
		// A machine that cannot say has no cores to draw, and the rest still stands.
		out.Cores, _ = cores.read()
		if b, err := os.ReadFile("/proc/loadavg"); err == nil {
			out.Loads = loadAverages(string(b))
		}
	}
	if want.disks {
		out.Disks = hostDisks()
	}
	return out
}
