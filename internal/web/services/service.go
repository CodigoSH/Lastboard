// Package services is what a service widget knows about the services it reads
// and controls: what each one asks for, what it can show, what its buttons do,
// and how to talk to it.
//
// One file per service holds its Adapter. The widget, its configuration form,
// its states and its buttons are the same for all of them: an adapter only says
// what it needs and answers with a View made of the blocks below, and the page
// draws those. Adding a service is adding an adapter, its translations and its
// documentation; nothing else changes.
package services

import (
	"context"
	"errors"
	"sort"
	"sync"
)

// Adapter is one service.
type Adapter interface {
	// Schema says what the service asks for, shows and does.
	Schema() Schema
	// Read returns what the widget shows, as the configuration asks for it.
	Read(ctx context.Context, c Config) (View, error)
	// Act does one of the actions the schema declares. value is one of the
	// action's choices, or "" for an action without them; both are checked
	// before Act is called.
	Act(ctx context.Context, c Config, action, value string) error
}

/* ---------------------------------------------------------------------------
 * What a service declares
 * ------------------------------------------------------------------------ */

// Schema is a service as the configuration form and the server see it. Labels
// are translation keys.
type Schema struct {
	ID   string `json:"id"`
	Name string `json:"name"` // the product's own name, not translated
	Icon string `json:"icon"` // the icon slug the board uses for it
	// An example address, as the service usually answers.
	URLHint string   `json:"url_hint"`
	Fields  []Field  `json:"fields"`
	Options []Option `json:"options"`
	Actions []Action `json:"actions"`
	// How often the widget may ask, in seconds, and how often it does unless
	// its owner chooses: a speed test changes twice an hour, DNS counts do not.
	Refresh        []int `json:"refresh"`
	RefreshDefault int   `json:"refresh_default"`
	// The heading of the "⋯" menu that holds the toggle actions.
	TogglesTitle string `json:"toggles_title,omitempty"`
}

// FieldKind is how a field is asked for.
type FieldKind string

const (
	FieldText   FieldKind = "text"
	FieldSecret FieldKind = "secret" // stored apart and never sent back to the page
	FieldSelect FieldKind = "select"
	FieldNumber FieldKind = "number"
)

// Field is one thing the configuration form asks for, besides the address.
type Field struct {
	Key     string    `json:"key"`
	Kind    FieldKind `json:"kind"`
	Label   string    `json:"label"`
	Hint    string    `json:"hint,omitempty"`
	Default string    `json:"default,omitempty"`
	Choices []Choice  `json:"choices,omitempty"`
	// Optional: the service works without it (a password that may not be set).
	Optional bool `json:"optional,omitempty"`
	// Group: a choice about what is shown (rows per list, the period), drawn in
	// that group of the "what to show" tab. Without it the field is part of the
	// connection.
	Group string `json:"group,omitempty"`
}

// Choice is one value a select field or an action can take.
type Choice struct {
	Value string `json:"value"`
	Label string `json:"label"`
	// Wide: the last, different choice of a menu ("until I turn it back on"),
	// set apart across the menu's whole width.
	Wide bool `json:"wide,omitempty"`
}

// Option is one thing the widget can show, switched on or off by its owner.
type Option struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Group   string `json:"group"`
	Default bool   `json:"default"`
}

// Action is one button. An action with choices takes one of them (how long to
// pause for, on or off); the server refuses any other value. Every text is a
// translation key; the ones said after or before the action may use {name}
// (the widget's title), {choice} (the choice's label) and {until} (the time a
// duration ends).
type Action struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Icon: "pause" or "play".
	Icon string `json:"icon,omitempty"`
	// Accent: it gives something back (turns protection on again), so it wears
	// the accent.
	Accent  bool     `json:"accent,omitempty"`
	Choices []Choice `json:"choices,omitempty"`
	// Menu: the heading of the menu its choices open in.
	Menu string `json:"menu,omitempty"`
	// Duration: the choices are milliseconds, "0" for no end, so the page can
	// say when it comes back.
	Duration bool `json:"duration,omitempty"`
	// Toggle: the choices are "on" and "off", drawn as a switch in the "⋯" menu,
	// its state in View.Toggles.
	Toggle bool `json:"toggle,omitempty"`
	// Option: the "what to show" option that shows this button.
	Option string `json:"option,omitempty"`
	// Confirm: it takes something away (protection, a schedule), so the page
	// asks first. Giving it back, or asking for a test, is not asked: a switch
	// is asked about only when it is being turned off.
	Confirm *Confirm `json:"confirm,omitempty"`
	// Busy: said in the foot while it runs ("Testing now…"), with the seconds.
	Busy string `json:"busy,omitempty"`
	// Done: said once it is done.
	Done string `json:"done,omitempty"`
}

// Confirm is the question asked before an action. With a duration, Text is used
// when it has an end and Forever when it has none.
type Confirm struct {
	Title   string `json:"title"`
	Text    string `json:"text"`
	Forever string `json:"forever,omitempty"`
	Button  string `json:"button"`
}

// FindAction returns the declared action with this id.
func (s Schema) FindAction(id string) (Action, bool) {
	for _, a := range s.Actions {
		if a.ID == id {
			return a, true
		}
	}
	return Action{}, false
}

// Accepts says whether value is one this action takes: a switch is turned
// "on" or "off", an action with choices takes one of them, and any other takes
// nothing.
func (a Action) Accepts(value string) bool {
	if a.Toggle {
		return value == "on" || value == "off"
	}
	if len(a.Choices) == 0 {
		return value == ""
	}
	for _, c := range a.Choices {
		if c.Value == value {
			return true
		}
	}
	return false
}

// SecretKeys are the fields kept in the widget's secret store.
func (s Schema) SecretKeys() []string {
	var out []string
	for _, f := range s.Fields {
		if f.Kind == FieldSecret {
			out = append(out, f.Key)
		}
	}
	return out
}

/* ---------------------------------------------------------------------------
 * A widget's configuration
 * ------------------------------------------------------------------------ */

// Config is one widget's configuration, with its secrets.
type Config struct {
	URL     string            `json:"url"`
	Values  map[string]string `json:"values"`
	Show    map[string]bool   `json:"show"`
	Secrets map[string]string `json:"-"`
}

// Value is a field's value, or its default.
func (c Config) Value(s Schema, key string) string {
	if v, ok := c.Values[key]; ok && v != "" {
		return v
	}
	for _, f := range s.Fields {
		if f.Key == key {
			return f.Default
		}
	}
	return ""
}

// Shows says whether the owner wants this option shown: what they chose, or the
// option's default when they have not.
func (c Config) Shows(s Schema, key string) bool {
	if v, ok := c.Show[key]; ok {
		return v
	}
	for _, o := range s.Options {
		if o.Key == key {
			return o.Default
		}
	}
	return false
}

/* ---------------------------------------------------------------------------
 * What a widget shows
 *
 * Numbers travel as numbers and times as Unix milliseconds: the page writes
 * them in the reader's language. Labels and status texts are translation keys.
 * ------------------------------------------------------------------------ */

// View is one reading of a service.
type View struct {
	KPIs   []KPI   `json:"kpis,omitempty"`
	Charts []Chart `json:"charts,omitempty"`
	Lists  []List  `json:"lists,omitempty"`
	Table  *Table  `json:"table,omitempty"`
	Runs   *Runs   `json:"runs,omitempty"`
	Status Status  `json:"status"`
	// What the footer says beside the status, as it comes (a version number).
	Note string `json:"note,omitempty"`
	// The actions that make sense now: "resume" while paused, not "pause".
	Actions []string `json:"actions,omitempty"`
	// The state of each toggle action.
	Toggles map[string]bool `json:"toggles,omitempty"`
	// Link: where "Open" goes, when its owner wants it shown.
	Link string `json:"link,omitempty"`
}

// KPI is one figure. The first ones are what a small widget keeps.
type KPI struct {
	Key   string   `json:"key"`
	Label string   `json:"label"`
	Value *float64 `json:"value"` // nil: the service did not say
	Unit  string   `json:"unit,omitempty"`
	// Decimals the figure is written with.
	Decimals int `json:"decimals,omitempty"`
	// Tone: "" plain, "accent" what the service stops, "ok" what goes well.
	Tone string `json:"tone,omitempty"`
	// Arrow: "down" or "up", for a download and an upload.
	Arrow string `json:"arrow,omitempty"`
	// Share: a part of a whole, 0 to 1, drawn as a bar under the figure.
	Share *float64 `json:"share,omitempty"`
	// Full: a detail kept for a full tile; a smaller one shows the figures
	// without it first.
	Full bool `json:"full,omitempty"`
}

// Chart is a series over time: bars for counts, lines for measurements.
type Chart struct {
	Key    string   `json:"key"`
	Kind   string   `json:"kind"` // "bars" or "lines"
	Title  string   `json:"title"`
	Times  []int64  `json:"times"`
	Series []Series `json:"series"`
}

// Series is one line or set of bars, one point per time.
type Series struct {
	Label string `json:"label"`
	Tone  string `json:"tone,omitempty"`
	// Of: the key of the figure these points are the past of.
	Of string `json:"of,omitempty"`
	// Unit the points are in, written after a value when one is pointed at.
	Unit   string     `json:"unit,omitempty"`
	Points []*float64 `json:"points"`
}

// List is a ranking: the most blocked domains, the busiest clients.
type List struct {
	Key   string     `json:"key"`
	Title string     `json:"title"`
	Tone  string     `json:"tone,omitempty"`
	Items []ListItem `json:"items"`
}

// ListItem is one entry of a list; its label is the service's own text.
type ListItem struct {
	Label string  `json:"label"`
	Value float64 `json:"value"`
}

// Table is a small grid of figures: minimum, average and maximum per measure.
type Table struct {
	Key     string     `json:"key"`
	Columns []string   `json:"columns"`
	Rows    []TableRow `json:"rows"`
}

// TableRow is one measure.
type TableRow struct {
	Label    string     `json:"label"`
	Unit     string     `json:"unit,omitempty"`
	Decimals int        `json:"decimals,omitempty"`
	Values   []*float64 `json:"values"`
}

// Runs is a mark per run of something periodic: true went well.
type Runs struct {
	Title  string `json:"title"`
	Total  int    `json:"total"`
	Failed int    `json:"failed"`
	Marks  []bool `json:"marks"`
}

// Status is the one line at the foot of the widget.
type Status struct {
	Tone string `json:"tone"` // "ok", "warn", "busy"
	Text string `json:"text"`
	// Until: when a pause ends. At: when the last thing happened. Unix ms.
	Until int64 `json:"until,omitempty"`
	At    int64 `json:"at,omitempty"`
	// Facts said after the status, each as "label: value".
	Facts []Fact `json:"facts,omitempty"`
}

// Fact is a figure said in the foot.
type Fact struct {
	Label string  `json:"label"`
	Value float64 `json:"value"`
}

// Num is a figure as a View carries it.
func Num(v float64) *float64 { return &v }

/* ---------------------------------------------------------------------------
 * Why a read or an action failed, in terms the widget can explain
 * ------------------------------------------------------------------------ */

var (
	ErrUnreachable  = errors.New("unreachable")
	ErrAuthRequired = errors.New("auth_required")
	ErrAuthRejected = errors.New("auth_rejected")
	ErrUnsupported  = errors.New("unsupported")
	ErrBadURL       = errors.New("invalid_url")
	// The service is on the local network and the account may only reach the
	// internet.
	ErrLocalNetwork = errors.New("local_network")
	// The service understood the action and said no: paused, already running.
	ErrRefused = errors.New("refused")
	// The credential reads but may not change anything.
	ErrReadOnly = errors.New("read_only")
)

/* ---------------------------------------------------------------------------
 * The services there are
 * ------------------------------------------------------------------------ */

var (
	registryMu sync.RWMutex
	registry   = map[string]Adapter{}
)

// Register adds a service. Each adapter calls it once, from its init.
func Register(a Adapter) {
	registryMu.Lock()
	defer registryMu.Unlock()
	id := a.Schema().ID
	if _, dup := registry[id]; dup || id == "" {
		panic("services: registered twice or without an id: " + id)
	}
	registry[id] = a
}

// Get returns the service with this id.
func Get(id string) (Adapter, bool) {
	registryMu.RLock()
	defer registryMu.RUnlock()
	a, ok := registry[id]
	return a, ok
}

// Schemas lists every service, by id.
func Schemas() []Schema {
	registryMu.RLock()
	defer registryMu.RUnlock()
	out := make([]Schema, 0, len(registry))
	for _, a := range registry {
		out = append(out, a.Schema())
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}
