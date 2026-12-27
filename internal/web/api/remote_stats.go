package api

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
)

// RemoteStats is what the Server Health widget shows for a server other than
// the one Lastboard runs on. A metric the source does not provide is nil, which
// the widget draws as a grey ring: "no temperature sensor" is not "0 degrees".
type RemoteStats struct {
	CPU     *float64 `json:"cpu,omitempty"`
	RAM     *float64 `json:"ram,omitempty"`
	Temp    *float64 `json:"temp,omitempty"`
	Source  string   `json:"source,omitempty"`
	Version string   `json:"version,omitempty"`

	// Read only when the widget shows them, and left out where the server does
	// not say.
	Disk      *float64     `json:"disk,omitempty"` // Percent of the system's disk.
	Load      *float64     `json:"load,omitempty"` // The average of the last minute.
	NetRx     *float64     `json:"net_rx,omitempty"`
	NetTx     *float64     `json:"net_tx,omitempty"` // Bytes a second.
	Uptime    int64        `json:"uptime,omitempty"` // Seconds.
	Processes []ProcessUse `json:"processes,omitempty"`
	// For the views that draw them: each core's use, the load of the last one,
	// five and fifteen minutes, and every disk.
	Cores []float64 `json:"cores,omitempty"`
	Loads []float64 `json:"loads,omitempty"`
	Disks []DiskUse `json:"disks,omitempty"`
	// Host is the name of the machine Lastboard runs on, on a board of somebody else's.
	Host string `json:"host,omitempty"`
}

// remoteWant is what a widget shows beyond processor, memory and temperature.
type remoteWant struct {
	disk, load, net, uptime, processes bool
	// Each core with the three loads; every disk.
	cores, disks bool
}

func parseWant(s string) remoteWant {
	var w remoteWant
	for _, part := range strings.Split(s, ",") {
		switch part {
		case "disk":
			w.disk = true
		case "load":
			w.load = true
		case "net":
			w.net = true
		case "uptime":
			w.uptime = true
		case "processes":
			w.processes = true
		case "cores":
			w.cores = true
		case "disks":
			w.disks = true
		}
	}
	return w
}

func pct(v float64) *float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return nil
	}
	v = math.Max(0, math.Min(100, v))
	v = math.Round(v*10) / 10
	return &v
}

func round1(v float64) *float64 {
	v = math.Round(v*10) / 10
	return &v
}

// tempCandidate is one temperature reading and the name its source gives it.
type tempCandidate struct {
	name  string
	value float64
}

// pickCPUTemperature chooses the reading that stands for "the processor".
//
// A host reports many sensors: package and core temperatures, but also the NVMe
// drive, the ACPI zone, the Wi-Fi card and the battery. Taking the first or the
// hottest would label a disk as the CPU. The package reading is the one
// everybody means; failing that the hottest core; failing that the hottest
// reading that is not obviously something else. Nothing plausible is nil.
func pickCPUTemperature(c []tempCandidate) *float64 {
	var pkg, core, other *float64
	bump := func(dst **float64, v float64) {
		if *dst == nil || v > **dst {
			x := v
			*dst = &x
		}
	}
	for _, t := range c {
		if math.IsNaN(t.value) || math.IsInf(t.value, 0) || t.value <= 0 || t.value > 150 {
			continue
		}
		n := strings.ToLower(t.name)
		switch {
		case containsAny(n, "nvme", "composite", "acpitz", "acpi", "wifi", "iwlwifi", "battery", "bat ", "gpu", "amdgpu", "nouveau", "drivetemp", "sensor 1", "sensor 2"):
			continue
		case containsAny(n, "package", "tctl", "tdie", "cpu_thermal", "cpu-thermal", "cpu thermal", "x86_pkg_temp", "soc_thermal"):
			bump(&pkg, t.value)
		case strings.Contains(n, "core"), strings.Contains(n, "cpu"):
			bump(&core, t.value)
		default:
			bump(&other, t.value)
		}
	}
	switch {
	case pkg != nil:
		return round1(*pkg)
	case core != nil:
		return round1(*core)
	case other != nil:
		return round1(*other)
	}
	return nil
}

func containsAny(s string, subs ...string) bool {
	for _, x := range subs {
		if strings.Contains(s, x) {
			return true
		}
	}
	return false
}

// glancesQuicklook reads CPU and memory from /api/N/quicklook, which both
// Glances 3 and 4 serve with the same two fields.
func parseGlancesQuicklook(body []byte) (cpu, mem *float64, ok bool) {
	var q struct {
		CPU *float64 `json:"cpu"`
		Mem *float64 `json:"mem"`
	}
	if json.Unmarshal(body, &q) != nil || q.CPU == nil || q.Mem == nil {
		return nil, nil, false
	}
	return pct(*q.CPU), pct(*q.Mem), true
}

// parseGlancesSensors turns /api/N/sensors into the processor temperature. Only
// temperature entries count (the same list carries batteries, as percentages),
// and a reading that is not a number — Glances sends null or a string for a
// sensor it cannot read — is skipped rather than read as zero.
func parseGlancesSensors(body []byte) *float64 {
	var raw []struct {
		Label string `json:"label"`
		Unit  string `json:"unit"`
		Value any    `json:"value"`
		Type  string `json:"type"`
	}
	if json.Unmarshal(body, &raw) != nil {
		return nil
	}
	var cands []tempCandidate
	for _, s := range raw {
		if !strings.HasPrefix(s.Type, "temperature") {
			continue
		}
		v, ok := s.Value.(float64)
		if !ok {
			continue
		}
		if strings.EqualFold(s.Unit, "F") {
			v = (v - 32) * 5 / 9
		}
		cands = append(cands, tempCandidate{name: s.Label, value: v})
	}
	return pickCPUTemperature(cands)
}

// parseNetdataAllmetrics reads Netdata's /api/v1/allmetrics?format=json, which
// Netdata 1.x and 2.x both serve. CPU is 100 minus idle: the chart's
// dimensions are the *shares* of each mode, so summing them all (what a first
// reading suggests) counts idle time as load. RAM is used over used + free +
// cached + buffers, which is how Netdata itself draws the chart.
func parseNetdataAllmetrics(body []byte, want remoteWant) (RemoteStats, bool) {
	var all map[string]struct {
		Family     string `json:"family"`
		Dimensions map[string]struct {
			Value *float64 `json:"value"`
		} `json:"dimensions"`
	}
	if json.Unmarshal(body, &all) != nil {
		return RemoteStats{}, false
	}
	var out RemoteStats
	found := false

	if cpu, ok := all["system.cpu"]; ok {
		if idle := cpu.Dimensions["idle"].Value; idle != nil {
			out.CPU = pct(100 - *idle)
			found = true
		}
	}
	if ram, ok := all["system.ram"]; ok {
		used, free, cached, buffers := ram.Dimensions["used"].Value, ram.Dimensions["free"].Value, ram.Dimensions["cached"].Value, ram.Dimensions["buffers"].Value
		if used != nil && free != nil {
			total := *used + *free
			if cached != nil {
				total += *cached
			}
			if buffers != nil {
				total += *buffers
			}
			if total > 0 {
				out.RAM = pct(*used / total * 100)
				found = true
			}
		}
	}

	var cands []tempCandidate
	for key, chart := range all {
		if !strings.HasPrefix(key, "sensors.temperature_") {
			continue
		}
		if v := chart.Dimensions["input"].Value; v != nil {
			cands = append(cands, tempCandidate{name: strings.TrimPrefix(key, "sensors.temperature_"), value: *v})
		}
	}
	out.Temp = pickCPUTemperature(cands)

	value := func(chart, dimension string) *float64 { return all[chart].Dimensions[dimension].Value }
	for _, chart := range []string{"disk_space./", "disk_space._"} {
		if used, avail := value(chart, "used"), value(chart, "avail"); used != nil && avail != nil && *used+*avail > 0 {
			out.Disk = pct(*used / (*used + *avail) * 100)
			break
		}
	}
	out.Load = value("system.load", "load1")
	// In kilobits, and what is sent below zero: that is how its chart is drawn.
	for _, way := range []struct {
		id, name string
		to       **float64
	}{{"InOctets", "received", &out.NetRx}, {"OutOctets", "sent", &out.NetTx}} {
		v := value("system.net", way.id)
		if v == nil {
			v = value("system.net", way.name)
		}
		if v != nil {
			*way.to = round1(math.Abs(*v) * 1000 / 8)
		}
	}
	if v := value("system.uptime", "uptime"); v != nil {
		out.Uptime = int64(*v)
	}
	if want.cores {
		out.Loads = threeLoads(value("system.load", "load1"), value("system.load", "load5"), value("system.load", "load15"))
		// By number and not by counting up: a core switched off leaves a gap.
		numbers := []int{}
		for key := range all {
			if rest, ok := strings.CutPrefix(key, "cpu.cpu"); ok {
				if n, err := strconv.Atoi(rest); err == nil {
					numbers = append(numbers, n)
				}
			}
		}
		sort.Ints(numbers)
		for _, n := range numbers[:min(len(numbers), maxCores)] {
			chart := all[fmt.Sprintf("cpu.cpu%d", n)]
			// Its idle time is hidden on some versions: then it is what the rest add up to.
			busy := 0.0
			if idle := chart.Dimensions["idle"].Value; idle != nil {
				busy = 100 - *idle
			} else {
				for name, d := range chart.Dimensions {
					if d.Value != nil && name != "idle" {
						busy += *d.Value
					}
				}
			}
			v := pct(busy)
			if v == nil {
				continue
			}
			out.Cores = append(out.Cores, *v)
		}
	}
	if want.disks {
		const gib = 1 << 30
		for key, chart := range all {
			mount, ok := strings.CutPrefix(key, "disk_space.")
			if !ok {
				continue
			}
			if chart.Family != "" {
				mount = chart.Family
			} else {
				mount = strings.ReplaceAll(mount, "_", "/")
			}
			used, avail := value(key, "used"), value(key, "avail")
			if used == nil || avail == nil || systemMount(mount) {
				continue
			}
			size := *used + *avail
			if kept := value(key, "reserved_for_root"); kept != nil {
				size += *kept
			}
			if d, ok := diskUse(mount, "", uint64(*used*gib), uint64(size*gib), uint64(*avail*gib)); ok {
				out.Disks = append(out.Disks, d)
			}
		}
		out.Disks = firstDisks(out.Disks)
	}
	return out, found
}

// threeLoads is the three averages, or nothing when one is missing.
func threeLoads(a, b, c *float64) []float64 {
	if a == nil || b == nil || c == nil {
		return nil
	}
	return []float64{*a, *b, *c}
}

// firstDisks puts the root first, the rest in order of their path, and keeps
// as many as a widget lists.
func firstDisks(disks []DiskUse) []DiskUse {
	sort.Slice(disks, func(i, j int) bool { return mountLess(disks[i].Mount, disks[j].Mount) })
	return disks[:min(len(disks), disksShown)]
}

// parseGlancesDisk is how full the system's disk is: the one mounted at the
// root or, when Glances does not list it, the largest.
func parseGlancesDisk(body []byte) *float64 {
	var disks []struct {
		Mount   string   `json:"mnt_point"`
		Percent *float64 `json:"percent"`
		Size    float64  `json:"size"`
	}
	if json.Unmarshal(body, &disks) != nil {
		return nil
	}
	var best *float64
	largest := -1.0
	for _, d := range disks {
		if d.Percent == nil {
			continue
		}
		if d.Mount == "/" {
			return pct(*d.Percent)
		}
		if d.Size > largest {
			best, largest = pct(*d.Percent), d.Size
		}
	}
	return best
}

func parseGlancesLoad(body []byte) (*float64, []float64) {
	var l struct {
		Min1  *float64 `json:"min1"`
		Min5  *float64 `json:"min5"`
		Min15 *float64 `json:"min15"`
	}
	if json.Unmarshal(body, &l) != nil {
		return nil, nil
	}
	return l.Min1, threeLoads(l.Min1, l.Min5, l.Min15)
}

// maxCores bounds a list the other machine writes.
const maxCores = 1024

// parseGlancesDisks is every disk Glances lists, each once: a device mounted in
// several places is the place with the shortest path.
func parseGlancesDisks(body []byte) []DiskUse {
	var list []struct {
		Device string   `json:"device_name"`
		Mount  string   `json:"mnt_point"`
		Size   *float64 `json:"size"`
		Used   *float64 `json:"used"`
		Free   *float64 `json:"free"`
	}
	if json.Unmarshal(body, &list) != nil {
		return nil
	}
	sort.SliceStable(list, func(i, j int) bool { return len(list[i].Mount) < len(list[j].Mount) })
	seen := map[string]bool{}
	out := []DiskUse{}
	for _, d := range list {
		if d.Size == nil || d.Used == nil || d.Free == nil || *d.Size <= 0 || systemMount(d.Mount) {
			continue
		}
		on := d.Device
		if on == "" {
			on = d.Mount
		}
		if seen[on] {
			continue
		}
		seen[on] = true
		if u, ok := diskUse(d.Mount, d.Device, uint64(*d.Used), uint64(*d.Size), uint64(*d.Free)); ok {
			out = append(out, u)
		}
	}
	return firstDisks(out)
}

// glancesCoreUse is each core's use, from the quicklook it already gave.
func glancesCoreUse(body []byte) []float64 {
	var q struct {
		PerCPU []struct {
			Total *float64 `json:"total"`
		} `json:"percpu"`
	}
	if json.Unmarshal(body, &q) != nil {
		return nil
	}
	var out []float64
	for _, c := range q.PerCPU[:min(len(q.PerCPU), maxCores)] {
		v := (*float64)(nil)
		if c.Total != nil {
			v = pct(*c.Total)
		}
		if v == nil {
			return nil
		}
		out = append(out, *v)
	}
	return out
}

// virtualInterface is a name whose traffic also goes by a physical card.
func virtualInterface(name string) bool {
	for _, p := range []string{"lo", "veth", "docker", "br-", "bridge", "vmbr", "virbr", "fwbr", "fwln", "fwpr", "tap", "tun", "wg", "cni", "flannel", "cali", "podman", "tailscale"} {
		if strings.HasPrefix(name, p) {
			return true
		}
	}
	return false
}

// parseGlancesNetwork adds up the physical cards, in bytes a second. Version 4
// gives the rate; both give the bytes since its last reading and how long ago
// that was, under different names.
func parseGlancesNetwork(body []byte) (rx, tx *float64) {
	var cards []struct {
		Name   string   `json:"interface_name"`
		Since  float64  `json:"time_since_update"`
		Recv4  *float64 `json:"bytes_recv"`
		Sent4  *float64 `json:"bytes_sent"`
		Recv3  *float64 `json:"rx"`
		Sent3  *float64 `json:"tx"`
		RateIn *float64 `json:"bytes_recv_rate_per_sec"`
		RateTo *float64 `json:"bytes_sent_rate_per_sec"`
	}
	if json.Unmarshal(body, &cards) != nil {
		return nil, nil
	}
	var in, out float64
	found := false
	for _, c := range cards {
		if virtualInterface(c.Name) {
			continue
		}
		recv, sent := c.RateIn, c.RateTo
		if recv == nil || sent == nil {
			if recv, sent = c.Recv4, c.Sent4; recv == nil || sent == nil {
				recv, sent = c.Recv3, c.Sent3
			}
			if recv == nil || sent == nil || c.Since <= 0 {
				continue
			}
			a, b := *recv/c.Since, *sent/c.Since
			recv, sent = &a, &b
		}
		in, out, found = in+*recv, out+*sent, true
	}
	if !found {
		return nil, nil
	}
	return round1(in), round1(out)
}

// parseGlancesUptime reads "19 days, 5:41:56", or the hours alone, as seconds.
func parseGlancesUptime(body []byte) int64 {
	var s string
	if json.Unmarshal(body, &s) != nil {
		return 0
	}
	var days, h, m, sec int64
	if before, after, ok := strings.Cut(s, ","); ok {
		if _, err := fmt.Sscanf(before, "%d day", &days); err != nil {
			return 0
		}
		s = after
	}
	if _, err := fmt.Sscanf(strings.TrimSpace(s), "%d:%d:%d", &h, &m, &sec); err != nil {
		return 0
	}
	return days*86400 + h*3600 + m*60 + sec
}

// parseGlancesProcesses is the use of each program as a share of the machine:
// Glances counts a whole core as a hundred.
func parseGlancesProcesses(body []byte, cores int) []ProcessUse {
	var list []struct {
		Name string   `json:"name"`
		CPU  *float64 `json:"cpu_percent"`
	}
	if json.Unmarshal(body, &list) != nil || cores < 1 {
		return nil
	}
	use := map[string]float64{}
	for _, p := range list {
		if p.CPU != nil {
			use[p.Name] += *p.CPU / float64(cores)
		}
	}
	return topProcesses(use)
}

// glancesCores is how many processors a quicklook lists.
func glancesCores(body []byte) int {
	var q struct {
		PerCPU []json.RawMessage `json:"percpu"`
	}
	_ = json.Unmarshal(body, &q)
	return len(q.PerCPU)
}
