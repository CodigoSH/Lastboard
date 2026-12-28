package jellyfin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// library is one of the server's, as it says it.
type library struct {
	ID        string   `json:"ItemId"`
	Name      string   `json:"Name"`
	Kind      string   `json:"CollectionType"`
	Locations []string `json:"Locations"`
}

// What a library of each kind holds: the first are its titles, the ones it is
// counted by; the rest are inside them. One without a kind holds a bit of all.
var holds = map[string][]string{
	"movies":      {"Movie"},
	"tvshows":     {"Series", "Episode"},
	"music":       {"MusicAlbum", "Audio"},
	"musicvideos": {"MusicVideo"},
	"homevideos":  {"Video,Photo"},
	"books":       {"Book,AudioBook"},
	"":            {"Movie", "Series", "Episode"},
}

func (l library) holds() []string {
	if what, known := holds[l.Kind]; known {
		return what
	}
	return holds[""]
}

// inside says whether some of these are part of a title and not one.
func inside(types string) bool { return types == "Episode" || types == "Audio" }

// maxLibraries is how many a widget goes through; a home has a dozen.
const maxLibraries = 60

func (r *reading) libraries(ctx context.Context) ([]library, error) {
	var all []library
	if err := r.get(ctx, "/Library/VirtualFolders", nil, &all); err != nil {
		return nil, err
	}
	// Collections and playlists are made of what is in the others.
	all = slices.DeleteFunc(all, func(l library) bool { return l.ID == "" || l.Kind == "boxsets" || l.Kind == "playlists" })
	if len(all) > maxLibraries {
		return nil, services.ErrUnsupported
	}
	return all, nil
}

func (r *reading) picked() (p services.Picked) {
	_ = json.Unmarshal([]byte(r.c.Values["libraries"]), &p)
	return
}

// chosen is the libraries the widget shows, as their owner named and ordered them.
func (r *reading) chosen() []library {
	p := r.picked()
	out := []library{}
	for _, l := range r.all {
		if slices.Contains(p.Hidden, l.ID) {
			continue
		}
		if name := p.Names[l.ID]; name != "" {
			l.Name = name
		}
		out = append(out, l)
	}
	place := func(l library) int {
		if i := slices.Index(p.Order, l.ID); i >= 0 {
			return i
		}
		return len(p.Order)
	}
	slices.SortStableFunc(out, func(a, b library) int { return place(a) - place(b) })
	return out
}

// hides says whether some library is left out: then nothing of it may be shown,
// whichever way it would come.
func (r *reading) hides() bool { return len(r.libs) < len(r.all) }

// shown says whether something at this path may be: it is not in a library left
// out. A folder can be inside another library's, so the nearest one decides.
func (r *reading) shown(path string) bool {
	if !r.hides() {
		return true
	}
	path = folder(path)
	longest, owner := -1, ""
	for _, l := range r.all {
		for _, at := range l.Locations {
			if at = folder(at); len(at) > longest && strings.HasPrefix(path+"/", at+"/") {
				longest, owner = len(at), l.ID
			}
		}
	}
	return owner == "" || slices.ContainsFunc(r.libs, func(l library) bool { return l.ID == owner })
}

// folder writes a path one way: a server on Windows writes them its own.
func folder(path string) string {
	return strings.TrimRight(strings.ToLower(strings.ReplaceAll(path, `\`, "/")), "/")
}

/* ----------------------------------------------------------------- counting */

// counts is how many there are of each thing, by library.
type counts struct {
	of     map[string]map[string]float64 // by library, by type
	titles map[string]float64            // by library
}

func (r *reading) counts(ctx context.Context) (counts, error) {
	n := counts{map[string]map[string]float64{}, map[string]float64{}}
	type ask struct {
		lib   library
		types string
		total float64
	}
	var asks []*ask
	for _, l := range r.libs {
		for _, types := range l.holds() {
			asks = append(asks, &ask{lib: l, types: types})
		}
	}
	jobs := make([]func() error, len(asks))
	gate := make(chan struct{}, 5)
	for i, a := range asks {
		jobs[i] = func() (err error) {
			gate <- struct{}{}
			defer func() { <-gate }()
			a.total, err = remember(ctx, r.conn, keep.slow, "count/"+a.lib.ID+"/"+a.types, func() (float64, error) {
				var doc struct{ TotalRecordCount *float64 }
				err := r.get(ctx, "/Items", url.Values{"recursive": {"true"}, "parentId": {a.lib.ID}, "includeItemTypes": {a.types}, "limit": {"0"}}, &doc)
				if err == nil && doc.TotalRecordCount == nil {
					err = services.ErrUnsupported
				}
				if err != nil {
					return 0, err
				}
				return *doc.TotalRecordCount, nil
			})
			return
		}
	}
	if err := services.Together(jobs...); err != nil {
		return n, err
	}
	for _, a := range asks {
		if n.of[a.lib.ID] == nil {
			n.of[a.lib.ID] = map[string]float64{}
		}
		n.of[a.lib.ID][a.types] = a.total
		if !inside(a.types) {
			n.titles[a.lib.ID] += a.total
		}
	}
	return n, nil
}

// total is how many of a type there are in all; nil when no library can hold any.
func (n counts) total(types string) *float64 {
	var out *float64
	for _, of := range n.of {
		if v, has := of[types]; has {
			if out == nil {
				out = services.Num(0)
			}
			*out += v
		}
	}
	return out
}

var figureOf = map[string]string{"movies": "Movie", "series": "Series", "episodes": "Episode", "songs": "Audio"}

// figures adds the ones there is a library for: nobody without music is told they have 0 songs.
func (r *reading) figures(n counts, keys ...string) {
	for _, key := range keys {
		if v := n.total(figureOf[key]); v != nil {
			r.kpi(key, services.KPI{Label: k(key), Value: v, Full: r.c.Value(r.s, services.FieldView) == viewSummary})
		}
	}
}

func (r *reading) byLibrary(n counts) services.List {
	l := services.List{Key: "by_library", Title: k("by_library"), Items: []services.ListItem{}}
	for _, lib := range r.libs {
		l.Items = append(l.Items, services.ListItem{Label: lib.Name, Value: n.titles[lib.ID]})
	}
	r.rank(l.Items)
	return l
}

// rank puts the highest first, unless their owner put the libraries in an order.
func (r *reading) rank(items []services.ListItem) {
	if len(r.picked().Order) == 0 {
		highest(items)
	}
}

func highest(items []services.ListItem) {
	slices.SortStableFunc(items, func(a, b services.ListItem) int {
		switch {
		case a.Value > b.Value:
			return -1
		case a.Value < b.Value:
			return 1
		}
		return 0
	})
}

func plain(v float64) string { return strconv.FormatFloat(v, 'f', -1, 64) }

/* -------------------------------------------------------------------- room */

type place struct {
	FreeSpace, UsedSpace float64
	DeviceID             string `json:"DeviceId"`
}

type room struct {
	ProgramDataFolder place
	Libraries         []struct {
		ID      string `json:"Id"`
		Folders []place
	}
}

// share is how full the disks under some folders are, 0 to 100, each disk once;
// ok is false when the server does not know.
func share(folders []place) (float64, bool) {
	used, total := 0.0, 0.0
	seen := map[place]bool{}
	for _, f := range folders {
		if f.UsedSpace < 0 || f.FreeSpace < 0 || f.UsedSpace+f.FreeSpace <= 0 || seen[f] {
			continue
		}
		seen[f] = true
		used += f.UsedSpace
		total += f.UsedSpace + f.FreeSpace
	}
	if total == 0 {
		return 0, false
	}
	return used / total * 100, true
}

// room is the disks; ok is false for a server too old to say.
func (r *reading) room(ctx context.Context) (out room, ok bool, err error) {
	out, err = remember(ctx, r.conn, keep.quick, "room", func() (v room, err error) {
		err = r.get(ctx, "/System/Info/Storage", nil, &v)
		return
	})
	if errors.Is(err, errMissing) {
		return room{}, false, nil
	}
	return out, err == nil, err
}

func (v room) of(id string) []place {
	for _, l := range v.Libraries {
		if l.ID == id {
			return l.Folders
		}
	}
	return nil
}

func (r *reading) libraryView(ctx context.Context) error {
	var (
		n     counts
		disks room
		has   bool
		tasks []task
	)
	err := services.Together(
		func() (err error) { n, err = r.counts(ctx); return },
		func() (err error) {
			if r.shows("space") {
				disks, has, err = r.room(ctx)
			}
			return
		},
		func() (err error) { tasks, err = r.tasks(ctx); return },
	)
	if err != nil {
		return err
	}
	r.figures(n, "movies", "series", "episodes", "songs")
	if r.shows("by_library") {
		r.view.Lists = append(r.view.Lists, r.byLibrary(n))
	}
	if has {
		l := services.List{Key: "space", Title: k("space"), Max: 100, Items: []services.ListItem{}}
		for _, lib := range r.libs {
			if v, known := share(disks.of(lib.ID)); known {
				l.Items = append(l.Items, services.ListItem{Label: lib.Name, Value: math.Round(v)})
			}
		}
		r.rank(l.Items)
		if len(l.Items) > 0 {
			r.view.Lists = append(r.view.Lists, l)
		}
	}
	st := services.Status{Tone: "ok", Text: k("view_library")}
	if i := slices.IndexFunc(tasks, func(t task) bool { return t.Key == "RefreshLibrary" }); i >= 0 {
		switch t := tasks[i]; {
		case t.running():
			st = services.Status{Tone: "busy", Text: k("scanning")}
		case t.ended():
			st = services.Status{Tone: "ok", Text: k("last_scan"), At: t.Last.End.UnixMilli()}
		}
	}
	if len(r.libs) == 0 {
		st = services.Status{Tone: "warn", Text: k("no_libraries")}
	}
	r.say(st)
	if !r.shows("status") {
		r.view.Status.At = 0
	}
	return nil
}

/* ------------------------------------------------------------------ the new */

// maxPosters is how many a tile is given, more than the largest has room for;
// newest is how many of a library are asked for, to know what was added in a week.
const (
	maxPosters = 40
	newest     = 100
)

// item is a film, an episode, a song, as the server says it.
type item struct {
	ID        string `json:"Id"`
	Name      string
	Type      string
	Path      string
	Created   time.Time `json:"DateCreated"`
	Year      int       `json:"ProductionYear"`
	Ticks     float64   `json:"RunTimeTicks"`
	ImageTags map[string]string

	Series      string `json:"SeriesName"`
	SeriesID    string `json:"SeriesId"`
	SeriesImage string `json:"SeriesPrimaryImageTag"`
	Season      *int   `json:"ParentIndexNumber"`
	Number      *int   `json:"IndexNumber"`

	Artist     string `json:"AlbumArtist"`
	AlbumID    string `json:"AlbumId"`
	AlbumImage string `json:"AlbumPrimaryImageTag"`

	MediaStreams []struct {
		Type    string
		BitRate float64
	}
}

type items struct{ Items []item }

// episode is which one of its series it is: "S3 E4". The same in every language, as on a file.
func (i item) episode() string {
	switch {
	case i.Season != nil && i.Number != nil:
		return fmt.Sprintf("S%d E%d", *i.Season, *i.Number)
	case i.Number != nil:
		return fmt.Sprintf("E%d", *i.Number)
	}
	return ""
}

func join(parts ...string) string {
	return strings.Join(slices.DeleteFunc(parts, func(s string) bool { return s == "" }), " · ")
}

// cover is where the page draws its picture from, this many points high: a
// song's is its album's and an episode's its series', when it has none that would
// say which it is. Empty when it has none.
func (r *reading) cover(ctx context.Context, i item, height int) string {
	id, tag := i.ID, i.ImageTags["Primary"]
	switch {
	case i.Type == "Episode" && i.SeriesImage != "":
		id, tag = i.SeriesID, i.SeriesImage
	case tag == "" && i.AlbumImage != "":
		id, tag = i.AlbumID, i.AlbumImage
	}
	if id == "" || tag == "" {
		return ""
	}
	return services.Picture(ctx, r.base, "/Items/"+url.PathEscape(id)+"/Images/Primary",
		url.Values{"maxHeight": {strconv.Itoa(height)}, "quality": {"90"}, "format": {"Webp"}, "tag": {tag}})
}

// added is one thing for the wall: a film, an album, or a series with its newest episode.
type added struct {
	item
	at time.Time
}

// latest is what was added to a library last, the newest first. A series is where
// its newest episode is: the ones already there get new episodes all the time.
func (r *reading) latest(ctx context.Context, l library) ([]added, error) {
	ask := func(types string) (items, error) {
		var doc items
		err := r.get(ctx, "/Items", url.Values{
			"recursive": {"true"}, "parentId": {l.ID}, "includeItemTypes": {types}, "sortBy": {"DateCreated"}, "sortOrder": {"Descending"},
			"limit": {strconv.Itoa(newest)}, "fields": {"DateCreated"}, "enableUserData": {"false"}, "enableTotalRecordCount": {"false"},
			"enableImageTypes": {"Primary"}, "imageTypeLimit": {"1"},
		}, &doc)
		return doc, err
	}
	var out []added
	series := map[string]int{}
	for _, types := range l.holds() {
		// A folder of photos is hundreds of pictures of one day, and a song comes with its album.
		types = strings.TrimSuffix(types, ",Photo")
		if types == "Audio" {
			continue
		}
		doc, err := ask(types)
		if err != nil {
			return nil, err
		}
		for _, i := range doc.Items {
			if i.Type != "Episode" {
				if i.Type == "Series" {
					series[i.ID] = len(out)
				}
				out = append(out, added{i, i.Created})
				continue
			}
			// The newest of each series comes first, and is the one said.
			at, known := series[i.SeriesID]
			if !known {
				series[i.SeriesID] = len(out)
				out = append(out, added{i, i.Created})
			} else if s := &out[at]; s.Type == "Series" {
				s.item, s.at = i, i.Created
			}
		}
	}
	newestFirst(out, func(a added) time.Time { return a.at })
	return out, nil
}

func (r *reading) recentView(ctx context.Context) error {
	per := make([][]added, len(r.libs))
	jobs := make([]func() error, len(r.libs))
	gate := make(chan struct{}, 5)
	for i, l := range r.libs {
		jobs[i] = func() (err error) {
			gate <- struct{}{}
			defer func() { <-gate }()
			per[i], err = remember(ctx, r.conn, keep.quick, "latest/"+l.ID, func() ([]added, error) { return r.latest(ctx, l) })
			return
		}
	}
	if err := services.Together(jobs...); err != nil {
		return err
	}
	week := r.now.AddDate(0, 0, -7)
	lately, certain := 0.0, true
	var all []added
	for _, list := range per {
		n := 0
		for _, a := range list {
			if a.at.After(week) {
				n++
			}
		}
		// All that was asked for is of this week: there may be more that was not.
		certain = certain && n < newest
		lately += float64(n)
		all = append(all, list...)
	}
	newestFirst(all, func(a added) time.Time { return a.at })

	count := services.KPI{Key: "week", Label: k("week"), Value: services.Num(lately)}
	last := services.KPI{Key: "newest", Label: k("newest"), Kind: services.KindSince}
	st := services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("week"), Value: lately}}}
	if !certain {
		count.Value = nil
		st = services.Status{Tone: "ok", Text: k("view_recent")}
	}
	if len(all) > 0 {
		last.Value = ms(all[0].at)
	} else {
		st = services.Status{Tone: "ok", Text: k("nothing_new")}
	}
	r.view.KPIs = []services.KPI{count, last}
	r.view.Posters = []services.Poster{}
	for _, a := range all[:min(len(all), maxPosters)] {
		name, more, id := a.Name, "", a.ID
		switch {
		case a.Type == "Episode":
			name, more, id = a.Series, a.episode(), a.SeriesID
		case a.Artist != "":
			more = a.Artist
		case a.Year > 0:
			more = strconv.Itoa(a.Year)
		}
		p := services.Poster{Title: join(name, more), Image: r.cover(ctx, a.item, 420)}
		if r.shows("caption") {
			p.Caption, p.At = name, a.at.UnixMilli()
		}
		if r.shows("links") {
			p.Link = r.base + "/web/#/details?id=" + url.QueryEscape(id) + "&serverId=" + url.QueryEscape(r.info.ID)
		}
		r.view.Posters = append(r.view.Posters, p)
	}
	r.say(st)
	return nil
}
