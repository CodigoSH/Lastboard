package immich

import (
	"cmp"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// maxPictures is how many a reading brings: what the largest tile has room for.
const maxPictures = 40

type asset struct {
	ID               string
	OriginalFileName string
	Thumbhash        string // none until its small picture is made
	FileCreatedAt    time.Time
	LocalDateTime    string // the day and time where it was taken
	Visibility       string
	IsTrashed        bool
}

// picture is the address the page draws a small picture from: Immich gives none
// without the key, which stays in this server.
func (r *reading) picture(ctx context.Context, id, version string) string {
	q := url.Values{"size": {"thumbnail"}}
	if version != "" {
		// Another when the photo is edited, so that a browser does not keep the old one.
		q.Set("c", version)
	}
	return services.PictureWith(ctx, r.base, "/api/assets/"+url.PathEscape(id)+"/thumbnail", q, r.auth)
}

func (r *reading) poster(ctx context.Context, a asset) services.Poster {
	p := services.Poster{Title: a.OriginalFileName}
	if a.Thumbhash != "" {
		p.Image = r.picture(ctx, a.ID, a.Thumbhash)
	}
	if r.shows("caption") && len(a.LocalDateTime) >= len(time.DateOnly) {
		// Midday, so that it is the day it was taken wherever it is read.
		if day, err := time.Parse(time.DateOnly, a.LocalDateTime[:len(time.DateOnly)]); err == nil {
			p.Says = &services.RowValue{Kind: services.KindDate, Value: services.Num(float64(day.Add(12 * time.Hour).UnixMilli()))}
		}
	}
	if r.shows("links") {
		p.Link = r.base + "/photos/" + url.PathEscape(a.ID)
	}
	return p
}

// filter is which photos a search is about: the ones of the timeline, never the
// archived nor the locked ones, and of the chosen albums when there are some.
func filter(albums []album, favorites bool) map[string]any {
	f := map[string]any{"visibility": map[string]string{"eq": "timeline"}}
	if favorites {
		f["isFavorite"] = map[string]bool{"eq": true}
	}
	if len(albums) > 0 {
		ids := make([]string, len(albums))
		for i, a := range albums {
			ids[i] = a.ID
		}
		f["albumIds"] = map[string][]string{"any": ids}
	}
	return f
}

func (r *reading) photosView(ctx context.Context) error {
	if r.private() {
		r.notice("guest", "guest_text", "")
		return nil
	}
	which := r.c.Value(r.s, "which")
	picked := r.picked()
	r.wants("asset.view")
	if which == today {
		r.wants("memory.read")
	} else {
		r.wants("asset.read")
		if len(picked.Order) > 0 {
			r.wants("album.read")
		}
	}
	if len(r.lacks) > 0 {
		r.blocked()
		return nil
	}

	var (
		photos []services.Poster
		foot   services.Status
		n      counts
	)
	err := services.Together(
		func() (err error) {
			n, err = when(r.can("asset.statistics"), func() (counts, error) { return r.mine(ctx) })
			return
		},
		func() (err error) {
			if which == today {
				if photos, foot, err = r.memories(ctx); err != nil || len(photos) > 0 {
					return err
				}
				// Nothing was taken this day in other years, or not said yet: any others, and it is said.
				foot = services.Status{Tone: "ok", Text: k("no_memories")}
				if !r.can("asset.read") || (len(picked.Order) > 0 && !r.can("album.read")) {
					return nil
				}
				photos, _, err = r.search(ctx, random)
				return err
			}
			photos, foot, err = r.search(ctx, which)
			return err
		},
	)
	if err != nil {
		return err
	}
	if r.can("asset.statistics") {
		r.view.KPIs = []services.KPI{{Key: "photos", Label: k("photos"), Value: services.Num(n.Images)}, {Key: "videos", Label: k("videos"), Value: services.Num(n.Videos)}}
	}
	r.view.Square = true
	r.view.Posters = append([]services.Poster{}, photos...)
	r.say(foot)
	return nil
}

// search brings photos and what the foot says of them.
func (r *reading) search(ctx context.Context, which string) ([]services.Poster, services.Status, error) {
	foot := services.Status{Tone: "ok", Text: k("no_photos")}
	var albums []album
	if len(r.picked().Order) > 0 {
		all, err := r.albums(ctx)
		if err != nil {
			return nil, foot, err
		}
		// The chosen ones that are gone are not every one: there is nothing to show.
		if albums = r.chosen(all); len(albums) == 0 {
			return nil, foot, nil
		}
	}
	f := filter(albums, which == favorite)
	body := map[string]any{"size": maxPictures, "filter": f}
	var list []asset
	var total struct{ Total float64 }
	var err error
	if which == random {
		err = r.call(ctx, http.MethodPost, "/search/random", nil, body, &list)
	} else {
		var got struct {
			Assets struct{ Items []asset }
		}
		body["orderBy"] = map[string]string{"field": "fileCreatedAt", "direction": "desc"}
		err = services.Together(
			func() error { return r.call(ctx, http.MethodPost, "/search/metadata", nil, body, &got) },
			func() error {
				if which != favorite || !r.can("asset.statistics") {
					return nil
				}
				return r.call(ctx, http.MethodPost, "/search/statistics", nil, map[string]any{"filter": f}, &total)
			},
		)
		list = got.Assets.Items
	}
	if err != nil || len(list) == 0 {
		return nil, foot, err
	}
	var out []services.Poster
	for _, a := range list {
		out = append(out, r.poster(ctx, a))
	}
	switch {
	case which == recent:
		foot = services.Status{Tone: "ok", Text: k("newest"), At: list[0].FileCreatedAt.UnixMilli()}
		if len(albums) > 0 {
			// It may be older than the latest of the account.
			foot.Text = k("newest_albums")
		}
	case which == favorite && total.Total > 0:
		foot = services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("favorites"), Value: total.Total}}}
	case which == favorite:
		foot = services.Status{Tone: "ok", Text: k("favorites")}
	default:
		foot = services.Status{Tone: "ok", Text: k("random")}
	}
	return out, foot, nil
}

// memories is what was taken this day in other years, one of each year in turn:
// however few a tile has room for, they are not all of the last one.
func (r *reading) memories(ctx context.Context) ([]services.Poster, services.Status, error) {
	var got []struct {
		Type   string
		Data   struct{ Year int }
		Assets []asset
	}
	foot := services.Status{Tone: "ok"}
	if err := r.get(ctx, "/memories", url.Values{"for": {r.now.Format(time.DateOnly)}}, &got); err != nil {
		return nil, foot, err
	}
	of := map[int][]asset{}
	var years []int
	for _, m := range got {
		if m.Type != "on_this_day" {
			continue
		}
		for _, a := range m.Assets {
			if a.IsTrashed || a.Visibility != "timeline" {
				continue
			}
			if of[m.Data.Year] == nil {
				years = append(years, m.Data.Year)
			}
			of[m.Data.Year] = append(of[m.Data.Year], a)
		}
	}
	slices.SortFunc(years, func(a, b int) int { return cmp.Compare(b, a) })
	var out []services.Poster
	for n := 0; len(out) < maxPictures; n++ {
		before := len(out)
		for _, y := range years {
			if n < len(of[y]) && len(out) < maxPictures {
				p := r.poster(ctx, of[y][n])
				if p.Says = nil; r.shows("caption") {
					p.Caption = strconv.Itoa(y)
				}
				out = append(out, p)
			}
		}
		if len(out) == before {
			break
		}
	}
	foot.Facts = []services.Fact{{Label: k("years"), Value: float64(len(years))}}
	return out, foot, nil
}

/* ------------------------------------------------------------------- albums */

type album struct {
	ID      string
	Name    string    `json:"albumName"`
	Cover   string    `json:"albumThumbnailAssetId"`
	Count   float64   `json:"assetCount"`
	EndDate time.Time `json:"endDate"` // when its last photo was taken
}

// albums is every album of the account, the ones with the latest photos first.
func (r *reading) albums(ctx context.Context) ([]album, error) {
	var list []album
	if err := r.get(ctx, "/albums", nil, &list); err != nil {
		return nil, err
	}
	slices.SortStableFunc(list, func(a, b album) int { return b.EndDate.Compare(a.EndDate) })
	return list, nil
}

// picked is what the owner made of the list of albums.
func (r *reading) picked() (p services.Picked) {
	_ = json.Unmarshal([]byte(r.c.Values["albums"]), &p)
	return p
}

// chosen is the albums the widget is about, as their owner named and ordered
// them; every one when none was chosen.
func (r *reading) chosen(all []album) []album {
	p := r.picked()
	if len(p.Order) == 0 {
		return all
	}
	out := []album{}
	for _, id := range p.Order {
		if i := slices.IndexFunc(all, func(a album) bool { return a.ID == id }); i >= 0 {
			a := all[i]
			a.Name = cmp.Or(p.Names[id], a.Name)
			out = append(out, a)
		}
	}
	return out
}

func (r *reading) albumsView(ctx context.Context) error {
	if r.private() {
		r.notice("guest", "guest_text", "")
		return nil
	}
	r.wants("album.read")
	r.wants("asset.view")
	if len(r.lacks) > 0 {
		r.blocked()
		return nil
	}
	list, err := r.albums(ctx)
	if err != nil {
		return err
	}
	list = r.chosen(list)
	r.view.Square, r.view.Posters = true, []services.Poster{}
	photos := 0.0
	for i, a := range list {
		photos += a.Count
		if i >= maxPictures {
			continue
		}
		p := services.Poster{Title: a.Name}
		if a.Cover != "" {
			p.Image = r.picture(ctx, a.Cover, "")
		}
		if r.shows("count") {
			p.Caption, p.Says = a.Name, &services.RowValue{Text: k("photos_count"), Value: services.Num(a.Count)}
		}
		if r.shows("links") {
			p.Link = r.base + "/albums/" + url.PathEscape(a.ID)
		}
		r.view.Posters = append(r.view.Posters, p)
	}
	n := float64(len(list))
	r.view.KPIs = []services.KPI{{Key: "albums", Label: k("albums"), Value: services.Num(n)}, {Key: "photos", Label: k("photos"), Value: services.Num(photos)}}
	if n == 0 {
		r.say(services.Status{Tone: "ok", Text: k("no_albums")})
		return nil
	}
	r.say(services.Status{Tone: "ok", Facts: []services.Fact{{Label: k("albums"), Value: n}}})
	return nil
}
