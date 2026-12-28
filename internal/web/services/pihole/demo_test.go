package pihole

import (
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services/servicetest"
)

// demoURL is the address the demo's widget reads, where nothing answers.
const demoURL = "http://192.168.1.3"

// demoFile is what the demo shows of Pi-hole: the widget's settings, and a
// reading of each view in each state with everything shown, which the page
// trims to what a widget chose.
type demoFile struct {
	Anchor int64                    `json:"anchor"`
	Schema services.Schema          `json:"schema"`
	States map[string]services.View `json:"states"`
}

// demoCase is one widget's choices and the reading the adapter made for them:
// the demo's tests check that trimming gives the same.
type demoCase struct {
	State  string            `json:"state"`
	Show   map[string]bool   `json:"show,omitempty"`
	Values map[string]string `json:"values,omitempty"`
	View   services.View     `json:"view"`
}

// home is an invented house: what is asked for in it, hour by hour, and by whom.
func (f *fake) home() {
	now := clock()
	hours := []float64{610, 420, 330, 290, 310, 480, 1120, 2230, 2610, 2380, 2290, 2350, 2540, 2790, 2480, 2300, 2360, 2720, 3080, 3390, 3610, 3440, 2510, 1390}
	var total, stopped float64
	for i, q := range hours {
		b := float64(int(q * (0.19 + 0.012*float64((i*7)%9))))
		total, stopped = total+q, stopped+b
		f.history = append(f.history, m{"timestamp": now.Truncate(time.Hour).Unix() - int64(len(hours)-1-i)*3600, "total": q, "blocked": b})
	}
	f.total, f.stopped = total, stopped
	named := func(kind string, of ...any) (out []m) {
		for i := 0; i < len(of); i += 2 {
			out = append(out, m{kind: of[i], "count": of[i+1]})
		}
		return out
	}
	f.names = map[string][]m{
		"/stats/top_domainstrue": named("domain", "telemetry.tv.example", 2140, "ads.example.net", 1385, "pixel.example.com", 960, "metrics.app.example", 712, "log.camera.example", 455,
			"stats.example.org", 390, "banner.example.net", 318, "tracker.example.com", 274, "beacon.example.org", 231, "events.app.example", 188),
		"/stats/top_domainsfalse": named("domain", "time.example.org", 1910, "api.example.com", 1732, "video.example.net", 1508, "mail.example.org", 1266, "photos.example.com", 1041,
			"weather.example.net", 873, "music.example.com", 802, "news.example.org", 655, "maps.example.com", 540, "updates.example.net", 498),
		"/stats/top_clientsfalse": named("name", "living-room-tv", 9820, "laptop", 8115, "phone", 7340, "tablet", 6205, "door-camera", 4470,
			"console", 3890, "printer", 2105, "thermostat", 1720, "speaker", 1430, "desktop", 1180),
		"/stats/top_clientstrue": named("name", "living-room-tv", 3920, "phone", 2010, "door-camera", 1480, "tablet", 1190, "laptop", 905,
			"console", 610, "speaker", 402, "printer", 188, "desktop", 141, "thermostat", 96),
		"/stats/upstreams": named("name", "dns.quad9.net", 14210, "one.one.one.one", 5130),
	}
	block := func(name string, on bool, number, status int) m {
		return m{"address": "https://lists.example/x.txt", "comment": name, "enabled": on, "type": "block", "number": number, "status": status}
	}
	f.lists = []m{block("StevenBlack", true, 171204, 2), block("TV trackers", true, 0, 4), block("Ads", true, 96310, 1), block("Phishing", true, 44966, 2), block("Games", false, 5120, 2)}
	f.messages = []m{{"timestamp": now.Add(-50 * time.Hour).Unix(), "type": "RATE_LIMIT", "plain": "Rate-limiting door-camera for at least 5 seconds"}}
	f.version = m{"core": m{"local": m{"version": "v6.7"}, "remote": m{"version": "v6.8"}}}
}

func TestTheDemoShowsWhatTheAdapterMakes(t *testing.T) {
	f, url := newFake(t)
	clock = time.Now
	f.gravity["last_update"] = clock().Add(-31 * time.Hour).Unix()
	f.home()
	s := adapter{}.Schema()
	at := func(blocking string, show map[string]bool, values map[string]string) services.View {
		f.set(func() { f.blocking = blocking })
		v := read(t, conf(url, values, show))
		if v.Link != "" {
			v.Link = demoURL
		}
		return v
	}
	all := map[string]bool{}
	for _, o := range s.Options {
		all[o.Key] = true
	}
	server := map[string]string{"view": viewServer}
	most := map[string]string{"rows": "10"}
	file := demoFile{Anchor: clock().UnixMilli(), Schema: s, States: map[string]services.View{
		"on/summary": at("enabled", all, most), "on/server": at("enabled", all, server),
		"paused/summary": at("disabled", all, most), "paused/server": at("disabled", all, server),
	}}
	cases := []demoCase{{State: "on", Values: most, View: at("enabled", nil, most)}}
	for _, values := range []map[string]string{nil, server} {
		cases = append(cases, demoCase{State: "on", Values: values, View: at("enabled", nil, values)}, demoCase{State: "paused", Values: values, View: at("disabled", nil, values)})
		for _, o := range s.Options {
			show := map[string]bool{o.Key: !o.Default}
			cases = append(cases, demoCase{State: "on", Show: show, Values: values, View: at("enabled", show, values)})
		}
	}
	servicetest.Demo(t, "pihole.json", file)
	servicetest.Demo(t, "pihole.cases.json", cases)
}
