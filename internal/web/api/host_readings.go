package api

import (
	"cmp"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// What Server Health reads of this machine besides processor, memory and
// temperature. A reading this machine does not give is left out, never zero.

// DBFile is where the database is, as the server was started with it.
func DBFile() string {
	if f := os.Getenv("DB_FILE"); f != "" {
		return f
	}
	return "./lastboard.db"
}

// contained is InContainer, asked once: it does not change while this runs.
var contained = sync.OnceValue(InContainer)

// more fills in the readings beyond the first three. They are cheap: four small
// files of the kernel and one question about a filesystem.
func (s *SystemStats) more() {
	// The disk that fills up under Lastboard: the one its data is on.
	if free, total, ok := util.DiskFree(filepath.Dir(DBFile())); ok && total > 0 && free <= total {
		s.Disk = pct(float64(total-free) / float64(total) * 100)
	}
	if v, ok := firstNumber("/proc/loadavg"); ok {
		s.Load = &v
	}
	if v, ok := firstNumber("/proc/uptime"); ok {
		s.Uptime = int64(v)
	}
	// A container's name is an identifier nobody gave it.
	if !contained() {
		s.Host, _ = os.Hostname()
	}
}

func firstNumber(file string) (float64, bool) {
	b, err := os.ReadFile(file)
	if err != nil {
		return 0, false
	}
	fields := strings.Fields(string(b))
	if len(fields) == 0 {
		return 0, false
	}
	v, err := strconv.ParseFloat(fields[0], 64)
	return v, err == nil
}

// netMeter turns the kernel's counters of bytes into bytes a second.
type netMeter struct {
	at     time.Time
	rx, tx uint64
	// The longest pause that is still read as one stretch: ten seconds where
	// none is said.
	span time.Duration
}

// rate is how much came in and went out, a second, since the last time it was
// asked; nil the first time, after a pause, and inside a container, which sees
// only its own network.
func (m *netMeter) rate(now time.Time) (in, out *float64) {
	if contained() {
		return nil, nil
	}
	routes, err := os.ReadFile("/proc/net/route")
	if err != nil {
		return nil, nil
	}
	dev, err := os.ReadFile("/proc/net/dev")
	if err != nil {
		return nil, nil
	}
	rx, tx, ok := trafficOf(string(dev), outwardInterfaces(string(routes)))
	if !ok {
		return nil, nil
	}
	return m.step(now, rx, tx)
}

func (m *netMeter) step(now time.Time, rx, tx uint64) (in, out *float64) {
	last := *m
	*m = netMeter{at: now, rx: rx, tx: tx, span: last.span}
	sec := now.Sub(last.at).Seconds()
	longest := cmp.Or(last.span, 10*time.Second).Seconds()
	// A counter that went back is an interface that was started again.
	if last.at.IsZero() || sec <= 0 || sec > longest || rx < last.rx || tx < last.tx {
		return nil, nil
	}
	return round1(float64(rx-last.rx) / sec), round1(float64(tx-last.tx) / sec)
}

// outwardInterfaces are the ones a default route leaves by. Adding up every
// interface would count a virtual machine's traffic two and three times: on its
// own, on the bridge and on the card.
func outwardInterfaces(routes string) map[string]bool {
	out := map[string]bool{}
	for _, line := range strings.Split(routes, "\n") {
		if f := strings.Fields(line); len(f) > 7 && f[1] == "00000000" && f[7] == "00000000" {
			out[f[0]] = true
		}
	}
	return out
}

func trafficOf(dev string, interfaces map[string]bool) (rx, tx uint64, ok bool) {
	for _, line := range strings.Split(dev, "\n") {
		name, rest, found := strings.Cut(line, ":")
		f := strings.Fields(rest)
		if !found || len(f) < 9 || !interfaces[strings.TrimSpace(name)] {
			continue
		}
		in, err1 := strconv.ParseUint(f[0], 10, 64)
		sent, err2 := strconv.ParseUint(f[8], 10, 64)
		if err1 == nil && err2 == nil {
			rx, tx, ok = rx+in, tx+sent, true
		}
	}
	return rx, tx, ok
}

// ProcessUse is how much of the machine's processor a program takes, with all
// its processes together.
type ProcessUse struct {
	Name string  `json:"name"`
	CPU  float64 `json:"cpu"`
}

// processesShown is how many programs the list has.
const processesShown = 8

// topProcesses adds up the processes of each program and keeps the busiest.
func topProcesses(use map[string]float64) []ProcessUse {
	out := []ProcessUse{}
	for name, cpu := range use {
		if v := pct(cpu); v != nil && *v > 0 {
			out = append(out, ProcessUse{name, *v})
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CPU != out[j].CPU {
			return out[i].CPU > out[j].CPU
		}
		return out[i].Name < out[j].Name
	})
	return out[:min(len(out), processesShown)]
}

type process struct {
	name  string
	ticks uint64
}

// processSnapshot is what every process has used of the processor since it
// started, and what the whole machine has.
type processSnapshot struct {
	at    time.Time
	total uint64
	by    map[int]process
}

func readProcesses() (processSnapshot, error) {
	_, total, err := cpuTimes()
	if err != nil {
		return processSnapshot{}, err
	}
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return processSnapshot{}, err
	}
	s := processSnapshot{at: time.Now(), total: total, by: map[int]process{}}
	for _, e := range entries {
		pid, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		// One that ended meanwhile has nothing to read.
		if b, err := os.ReadFile("/proc/" + e.Name() + "/stat"); err == nil {
			if p, ok := parseProcess(string(b)); ok {
				s.by[pid] = p
			}
		}
	}
	return s, nil
}

// parseProcess reads one /proc/PID/stat. The name is between parentheses and may
// hold spaces and parentheses itself. The kernel's own threads are left out.
func parseProcess(stat string) (process, bool) {
	open, end := strings.IndexByte(stat, '('), strings.LastIndexByte(stat, ')')
	if open < 0 || end < open {
		return process{}, false
	}
	f := strings.Fields(stat[end+1:])
	if len(f) < 13 || f[1] == "2" || f[1] == "0" && strings.HasPrefix(stat, "2 ") {
		return process{}, false
	}
	user, err1 := strconv.ParseUint(f[11], 10, 64)
	system, err2 := strconv.ParseUint(f[12], 10, 64)
	return process{stat[open+1 : end], user + system}, err1 == nil && err2 == nil
}

// processUse is what each program took of the machine between two snapshots.
func processUse(a, b processSnapshot) map[string]float64 {
	use := map[string]float64{}
	if b.total <= a.total {
		return use
	}
	for pid, p := range b.by {
		ticks := p.ticks
		// One that was not there before has used all of it since; a number that
		// went back is another process with the same id.
		if was, ok := a.by[pid]; ok && was.ticks <= ticks && was.name == p.name {
			ticks -= was.ticks
		}
		use[p.name] += float64(ticks) / float64(b.total-a.total) * 100
	}
	return use
}

// processMeter measures from one request to the next, so a widget that asks
// every few seconds has the use of those seconds and nothing is measured while
// nobody looks.
type processMeter struct {
	mu   sync.Mutex
	last processSnapshot
	top  []ProcessUse
}

// Between two requests: sooner, the same answer does; later, the use of so long
// ago is not the use of now.
const (
	processesFresh = 2 * time.Second
	processesStale = 90 * time.Second
)

func (m *processMeter) read() ([]ProcessUse, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	age := time.Since(m.last.at)
	if age < processesFresh {
		return m.top, nil
	}
	if age > processesStale {
		first, err := readProcesses()
		if err != nil {
			return nil, err
		}
		m.last = first
		time.Sleep(500 * time.Millisecond)
	}
	now, err := readProcesses()
	if err != nil {
		return nil, err
	}
	m.top, m.last = topProcesses(processUse(m.last, now)), now
	return m.top, nil
}

var processes processMeter

// errContained is why a container has no list of processes: it sees its own.
var errContained = errors.New("container")

func hostProcesses() ([]ProcessUse, error) {
	if contained() {
		return nil, errContained
	}
	if runtime.GOOS != "linux" {
		return nil, errRemoteUnsupported
	}
	return processes.read()
}

// GET /api/server/processes
func GetProcesses(w http.ResponseWriter, r *http.Request) {
	top, err := hostProcesses()
	reply := map[string]any{"ok": err == nil, "processes": top}
	if err != nil {
		reply = map[string]any{"ok": false, "error": "unsupported"}
		if errors.Is(err, errContained) {
			reply["error"] = err.Error()
		}
	}
	writeFresh(w, reply)
}
