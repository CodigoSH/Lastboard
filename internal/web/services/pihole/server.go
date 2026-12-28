package pihole

import (
	"cmp"
	"context"
	"net/url"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// list is one of the lists of domains it downloads.
type list struct {
	Address, Comment, Type string
	Enabled                bool
	Number                 float64
	Status                 int
}

// What happened with a list the last time they were updated.
const (
	listNever     = 0
	listOldKept   = 3 // it did not come, and the one of before is in use
	listNotThere  = 4 // it did not come, and there is no other
	typeAllowed   = "allow"
	kindOfList    = "LIST"
	kindOfTooMany = "RATE_LIMIT"
)

// ownComments are the ones Pi-hole writes by itself: no name for a list.
var ownComments = []string{"Added during install", "Migrated from /etc/pihole/adlists.list"}

// name is what its owner calls it or, without a comment, whose it is and its file.
func (l list) name() string {
	if c := strings.TrimSpace(l.Comment); c != "" && !slices.Contains(ownComments, c) {
		return c
	}
	u, err := url.Parse(l.Address)
	if err != nil || u.Path == "" {
		return l.Address
	}
	of := u.Hostname()
	if of == "raw.githubusercontent.com" {
		of, _, _ = strings.Cut(strings.TrimPrefix(u.Path, "/"), "/")
	}
	file := path.Base(u.Path)
	file = cmp.Or(strings.TrimSuffix(file, path.Ext(file)), file)
	if of == "" || file == "/" {
		return of + strings.Trim(file, "/")
	}
	return of + " · " + file
}

// message is something it warns of.
type message struct {
	Type, Plain string
	Timestamp   float64
}

// messages are the ones said in the reader's language; any other comes as Pi-hole writes it.
var messages = map[string]string{
	"LOAD": k("m_load"), "SHMEM": k("m_memory"), "DISK": k("m_disk"), "DISK_EXTENDED": k("m_disk"),
}

// whom is the device in "Rate-limiting 192.168.2.42 for at least 5 seconds".
var whom = regexp.MustCompile(`^(?:Rate-limiting|Client) (\S+)`)

func (m message) row() services.Row {
	r := services.Row{Group: k("messages"), Tone: "warn", Label: messages[m.Type],
		Values: []services.RowValue{{Title: labelWhen, Kind: services.KindSince, Value: services.Num(m.Timestamp * 1000)}}}
	if m.Type == kindOfTooMany {
		if who := whom.FindStringSubmatch(m.Plain); who != nil {
			r.Label, r.Name = k("m_rate"), who[1]
		}
	}
	if r.Label == "" {
		r.Name = m.Plain
	}
	return r
}

type system struct {
	System struct {
		Memory struct {
			RAM struct {
				Used float64 `json:"%used"`
			}
		}
		CPU struct {
			Used float64 `json:"%cpu"`
		}
	}
}

type sensors struct {
	Sensors struct {
		CPU  *float64 `json:"cpu_temp"`
		Unit string
	}
}

func (r *reading) server(ctx context.Context) error {
	var (
		c     counts
		sys   system
		heat  sensors
		lists struct{ Lists []list }
		told  struct{ Messages []message }
	)
	get := func(wanted bool, path string, into any) func() error {
		return func() error {
			if !wanted {
				return nil
			}
			return r.get(ctx, path, nil, into)
		}
	}
	// The names of the lists, and what it warns of a device, are its owner's.
	err := services.Together(
		get(r.shows("domains") || r.shows("updated"), "/stats/summary", &c),
		get(r.shows("cpu") || r.shows("memory"), "/info/system", &sys),
		get(r.shows("temp"), "/info/sensors", &heat),
		get(r.shows("adlists") && !r.private(), "/lists", &lists),
		get(r.shows("messages") && !r.private(), "/info/messages", &told),
	)
	if err != nil {
		return err
	}
	r.kpi("domains", services.KPI{Label: k("domains"), Value: c.Gravity.domains()})
	updated := services.KPI{Label: k("updated"), Kind: services.KindSince}
	if c.Gravity.Updated > 0 {
		updated.Value = services.Num(c.Gravity.Updated * 1000)
	}
	r.kpi("updated", updated)
	r.kpi("cpu", services.KPI{Label: labelCPU, Value: percent(sys.System.CPU.Used), Unit: "%"})
	r.kpi("memory", services.KPI{Label: labelMemory, Value: percent(sys.System.Memory.RAM.Used), Unit: "%"})
	unit := "°" + cmp.Or(heat.Sensors.Unit, "C")
	if unit == "°K" {
		unit = "K"
	}
	r.kpi("temp", services.KPI{Label: labelTemp, Value: heat.Sensors.CPU, Unit: unit})

	if !r.private() && (r.shows("adlists") || r.shows("messages")) {
		r.view.Rows = []services.Row{}
	}
	slices.SortStableFunc(told.Messages, func(a, b message) int { return cmp.Compare(b.Timestamp, a.Timestamp) })
	for _, m := range told.Messages {
		// A list that did not come is said in its own row.
		if m.Type != kindOfList || !r.shows("adlists") {
			r.view.Rows = append(r.view.Rows, m.row())
		}
	}
	rows := make([]services.Row, 0, len(lists.Lists))
	for _, l := range lists.Lists {
		rows = append(rows, l.row())
	}
	// The ones that block, then the ones that allow; in each, what failed first.
	order := map[string]int{k("adlists"): 0, k("allowlists"): 1, "warn": 0, "ok": 1, "off": 2}
	slices.SortStableFunc(rows, func(a, b services.Row) int {
		return cmp.Or(cmp.Compare(order[a.Group], order[b.Group]), cmp.Compare(order[a.Tone], order[b.Tone]))
	})
	r.view.Rows = append(r.view.Rows, rows...)
	return nil
}

// percent is nil for what cannot be one: the first reading after a while is of
// tens of thousands.
func percent(v float64) *float64 {
	if v < 0 || v > 100 {
		return nil
	}
	return services.Num(v)
}

func (l list) row() services.Row {
	r := services.Row{Group: k("adlists"), Name: l.name(), Tone: "ok"}
	if l.Type == typeAllowed {
		r.Group = k("allowlists")
	}
	says := services.RowValue{Title: labelStatus}
	switch {
	case !l.Enabled:
		r.Tone, says.Text = "off", k("off")
	case l.Status == listOldKept || l.Status == listNotThere:
		r.Tone, says.Text = "warn", k("failed")
	case l.Status == listNever:
		r.Tone, says.Text = "off", k("waiting")
	default:
		says = services.RowValue{Title: k("domains"), Value: services.Num(l.Number)}
	}
	r.Values = []services.RowValue{says}
	return r
}

/* ----------------------------------------------------------------- versions */

type version struct {
	Local, Remote struct{ Version string }
}

type versions struct {
	Version struct {
		Core, Web, FTL version
		Docker         struct{ Local, Remote string }
	}
}

// newVersion says that there is one, before anything else. In a container
// everything comes with its image, and what counts is the image's.
func (r *reading) newVersion(v versions) {
	if !r.shows("messages") {
		return
	}
	of := []struct{ what, now, next string }{{"Pi-hole", v.Version.Docker.Local, v.Version.Docker.Remote}}
	if len(numbers(v.Version.Docker.Local)) == 0 {
		of = of[:0]
		for _, x := range []struct {
			what string
			version
		}{{"Pi-hole Core", v.Version.Core}, {"Pi-hole Web", v.Version.Web}, {"Pi-hole FTL", v.Version.FTL}} {
			of = append(of, struct{ what, now, next string }{x.what, x.Local.Version, x.Remote.Version})
		}
	}
	var rows []services.Row
	for _, x := range of {
		if now := numbers(x.now); len(now) > 0 && slices.Compare(now, numbers(x.next)) < 0 {
			rows = append(rows, services.Row{Group: k("messages"), Label: k("new_version"), Name: x.what, Tone: "warn",
				Values: []services.RowValue{{Title: "widget.service.version", Text: x.next}}})
		}
	}
	if rows != nil {
		r.view.Rows = append(rows, r.view.Rows...)
	}
}

// numbers are the ones of "v6.4.1"; none for what is not a version.
func numbers(version string) (out []int) {
	for part := range strings.SplitSeq(strings.TrimPrefix(version, "v"), ".") {
		n, err := strconv.Atoi(part)
		if err != nil {
			return nil
		}
		out = append(out, n)
	}
	return out
}
