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

// Chooser is a service with fields whose choices only it knows: its datastores,
// the machines it keeps. The answer is by field key.
type Chooser interface {
	Choices(ctx context.Context, c Config) (map[string][]Choice, error)
}

// RowActor is a service whose rows can be acted on one by one: a light, a list.
type RowActor interface {
	// ActOn does an action declared with Action.Row on the thing a row says in its
	// Act.On. The action and its value are checked before; that this widget may act
	// on that thing is for the service to check, as on is whatever the browser sent.
	ActOn(ctx context.Context, c Config, action, on, value string) error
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
	// Where it is and what it says of itself in the list of widgets to add.
	Category Category `json:"category"`
	About    string   `json:"about"`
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

// Category is what a service is about: the list of widgets to add is grouped by it.
type Category string

const (
	CategoryInfra   Category = "infra"
	CategoryNetwork Category = "net"
	CategoryMedia   Category = "media"
	CategoryHome    Category = "home"
)

// Categories are the ones the page has a name and a drawing for.
var Categories = []Category{CategoryInfra, CategoryNetwork, CategoryMedia, CategoryHome}

// FieldKind is how a field is asked for.
type FieldKind string

const (
	FieldText   FieldKind = "text"
	FieldSecret FieldKind = "secret" // stored apart and never sent back to the page
	FieldSelect FieldKind = "select"
	FieldNumber FieldKind = "number"
	// FieldPick is a list of the service's things, to hide, name and order. Its
	// value is a Picked, as JSON.
	FieldPick FieldKind = "pick"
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
	// Few: of a list of things, only the ones chosen are shown, and none is to
	// begin with: there are hundreds. Picked.Order is what was chosen.
	Few bool `json:"few,omitempty"`
	// Plain: which of a list of things, and nothing else: neither their order nor
	// their names are the widget's.
	Plain bool `json:"plain,omitempty"`
	// Ask: its choices are the service's to say (see Chooser).
	Ask bool `json:"ask,omitempty"`
	// Views: the views it is about, for a service that has several; none is all.
	Views []string `json:"views,omitempty"`
}

// FieldView is the key of the field that says which of a service's views a
// widget shows, for the services that have more than one.
const FieldView = "view"

// Picked is what the owner of a widget made of a list of things. What is new is
// shown, so only the hidden ones are kept; where a few are chosen (Field.Few),
// they are the ones in Order.
type Picked struct {
	Hidden []string          `json:"hidden,omitempty"`
	Names  map[string]string `json:"names,omitempty"`
	Order  []string          `json:"order,omitempty"`
}

// Choice is one value a select field or an action can take.
type Choice struct {
	Value string `json:"value"`
	Label string `json:"label"`
	// Wide: the last, different choice of a menu ("until I turn it back on"),
	// set apart across the menu's whole width.
	Wide bool `json:"wide,omitempty"`
	// Note: said beside it in a list of things ("VM 100").
	Note string `json:"note,omitempty"`
	// Says: how it is now, after the note.
	Says *RowValue `json:"says,omitempty"`
}

// Option is one thing the widget can show, switched on or off by its owner.
type Option struct {
	Key     string `json:"key"`
	Label   string `json:"label"`
	Group   string `json:"group"`
	Default bool   `json:"default"`
	// Views: the views it is about, for a service that has several; none is all.
	Views []string `json:"views,omitempty"`
}

// Action is one button. An action with choices takes one of them (how long to
// pause for, on or off); the server refuses any other value. Every text is a
// translation key; the ones said after or before the action may use {name}
// (the widget's title), {choice} (the choice's label) and {until} (the time a
// duration ends).
type Action struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Icon: "pause", "play" or "search".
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
	// Row: it is done to the thing of one row, and drawn at the end of the rows
	// that offer it (Row.Act), not in the foot. The words of its question may use
	// {name} for that thing.
	Row bool `json:"row,omitempty"`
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
	// Guest: it is read for somebody the dashboard is shared with, and not for its owner.
	Guest bool `json:"-"`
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
	// Rows: things one under another, each with how it stands. Not nil and empty
	// is a list with nothing in it.
	Rows []Row `json:"rows,omitzero"`
	// Posters: things shown by their picture, the first ones as many as fit. Not
	// nil and empty is none yet.
	Posters []Poster `json:"posters,omitzero"`
	// Square: the pictures are drawn square, as photos are, and not upright as covers.
	Square bool `json:"square,omitempty"`
	// Notice is said in place of everything else: why there is nothing to show.
	Notice *Notice `json:"notice,omitempty"`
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

// Notice is why there is nothing to show when nothing failed: a permission the
// credential lacks, something its owner does not share.
type Notice struct {
	Title string `json:"title"`
	Text  string `json:"text"`
	// Name goes in the {name} of the text, as it comes.
	Name string `json:"name,omitempty"`
}

// KPI is one figure. The first ones are what a small widget keeps.
type KPI struct {
	Key   string   `json:"key"`
	Label string   `json:"label"`
	Value *float64 `json:"value"` // nil: the service did not say
	// Text: what it says, when that is a word and not a number.
	Text string `json:"text,omitempty"`
	Unit string `json:"unit,omitempty"`
	// Kind: what the value is when it is not a plain number.
	Kind Kind `json:"kind,omitempty"`
	// Of: the whole the value is counted from ("12/14").
	Of *float64 `json:"of,omitempty"`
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
	// Mini: only for a tile of one row, where the rows it repeats have no room.
	Mini bool `json:"mini,omitempty"`
}

// Chart is a series over time: bars for counts, lines for measurements.
type Chart struct {
	Key    string   `json:"key"`
	Kind   string   `json:"kind"` // "bars" or "lines"
	Title  string   `json:"title"`
	Times  []int64  `json:"times"`
	Series []Series `json:"series"`
	// Fit: drawn between its lowest and its highest, for what does not count from
	// zero (a temperature).
	Fit bool `json:"fit,omitempty"`
}

// Kind is what a value is, for the page to write it in the reader's language.
type Kind string

const (
	KindSince   Kind = "since"   // a moment that was, in Unix ms: said as how long ago
	KindUntil   Kind = "until"   // a moment to come, in Unix ms: said as how long until
	KindSpan    Kind = "span"    // seconds
	KindMinutes Kind = "minutes" // seconds, said in whole minutes however many
	KindBytes   Kind = "bytes"   // bytes
	KindPercent Kind = "percent" // 0 to 100
	KindTimes   Kind = "times"   // so many times over
	KindMoment  Kind = "moment"  // a moment, in Unix ms: said as its day and its time
	KindDay     Kind = "day"     // a whole day, by any moment of it, in Unix ms
	KindDate    Kind = "date"    // the same, said as its date
)

// Row is one thing of a list of them: a machine, a task.
type Row struct {
	// Label is a translation key, which may say the {name}; Name is the thing's
	// own name, as it comes.
	Label string `json:"label,omitempty"`
	Name  string `json:"name,omitempty"`
	// Group: what it belongs to, a translation key or its own name. Rows that
	// follow one another with the same are drawn together under it, with
	// GroupNote, which the first one has, at its side.
	Group     string    `json:"group,omitempty"`
	GroupNote *RowValue `json:"group_note,omitempty"`
	// Before and After are said small beside the name.
	Before string `json:"before,omitempty"`
	After  string `json:"after,omitempty"`
	// Mark is said after them: a translation key, of something that is so of this row.
	Mark string `json:"mark,omitempty"`
	// Face is a small picture of it (see Picture).
	Face string `json:"face,omitempty"`
	// Tone: "ok", "warn", "bad", or "off" for what is neither.
	Tone string `json:"tone"`
	// Progress is how far along it is, 0 to 100, drawn as a bar.
	Progress *float64   `json:"progress,omitempty"`
	Values   []RowValue `json:"values,omitempty"`
	// Note is said in place of the values.
	Note *RowValue `json:"note,omitempty"`
	// Act is what can be done to it from its own row.
	Act *RowAct `json:"act,omitempty"`
}

// RowAct is what a row offers to do to its thing: a switch, which its first value
// says in words, or a button.
type RowAct struct {
	ID string `json:"id"` // of an Action declared with Row
	On string `json:"on"` // the thing, as the service calls it
	// Is: whether the switch is on; nil for a button.
	Is *bool `json:"is,omitempty"`
}

// Poster is one thing shown by its picture: a film, an album.
type Poster struct {
	Title string `json:"title"`
	// Image is its picture (see Picture); without one its title is written in its place.
	Image string `json:"image,omitempty"`
	// Caption is said under it, with how long ago At was.
	Caption string `json:"caption,omitempty"`
	At      int64  `json:"at,omitempty"`
	// Says is said under the caption in place of At, or alone without a caption.
	Says *RowValue `json:"says,omitempty"`
	Link string    `json:"link,omitempty"`
}

// RowValue is one thing said of a row: a text, a value, or a text with the
// value in its {time}.
type RowValue struct {
	Title string   `json:"title"`
	Text  string   `json:"text,omitempty"`
	Value *float64 `json:"value,omitempty"`
	// Of: the whole the value is a part of ("47 / 131 min").
	Of *float64 `json:"of,omitempty"`
	// To: what the value is on its way to ("20 → 21.5 °C").
	To       *float64 `json:"to,omitempty"`
	Unit     string   `json:"unit,omitempty"`
	Decimals int      `json:"decimals,omitempty"`
	Kind     Kind     `json:"kind,omitempty"`
	Bad      bool     `json:"bad,omitempty"`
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
	Key   string `json:"key"`
	Title string `json:"title"`
	Tone  string `json:"tone,omitempty"`
	// Kind: what its values are when they are not plain numbers.
	Kind  Kind       `json:"kind,omitempty"`
	Items []ListItem `json:"items"`
	// Max: what a whole bar is, when it is not the highest of the list.
	Max float64 `json:"max,omitempty"`
}

// ListItem is one entry of a list; its label is the service's own text.
type ListItem struct {
	Label string  `json:"label"`
	Value float64 `json:"value"`
}

// Table is a small grid of figures: minimum, average and maximum per measure.
type Table struct {
	Key     string   `json:"key"`
	Columns []string `json:"columns"`
	// Kinds: what each column's values are, when they are not plain numbers.
	Kinds []Kind     `json:"kinds,omitempty"`
	Rows  []TableRow `json:"rows"`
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
	// Name goes in the {name} of the text, as it comes.
	Name string `json:"name,omitempty"`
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
	Kind  Kind    `json:"kind,omitempty"`
}

// Num is a figure as a View carries it.
func Num(v float64) *float64 { return &v }

/* ---------------------------------------------------------------------------
 * Why a read or an action failed, in terms the widget can explain
 * ------------------------------------------------------------------------ */

var (
	ErrUnreachable = errors.New("unreachable")
	// The service is there and says it is not ready yet.
	ErrStarting     = errors.New("starting")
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
	// ErrNoChange: the service said yes, and the thing is still as it was.
	ErrNoChange = errors.New("no_change")
	// ErrNothing: a search went well and found nothing to download.
	ErrNothing = errors.New("nothing_found")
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
