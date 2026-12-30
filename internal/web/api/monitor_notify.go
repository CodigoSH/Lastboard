package api

import (
	"bytes"
	"context"
	"crypto/tls"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

// notifyClient sends outbound alerts. InsecureSkipVerify matches the self-hosted
// threat model (private IPs / self-signed notification servers are expected).
var notifyClient = &http.Client{
	Timeout: 8 * time.Second,
	// A Gotify key travels as X-Gotify-Key, which Go would carry to another host.
	CheckRedirect: util.KeepToOrigin,
	Transport: util.ByReach(func() *http.Transport {
		return &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: true}, // #nosec G402 — self-hosted, private targets by design
			DialContext:     util.NewDialer(5*time.Second, 30*time.Second).DialContext,
		}
	}),
}

// notifyConfig is one account's alerting channel, from its own settings.
type notifyConfig struct {
	Enabled       bool
	Type          string // ntfy | gotify | webhook | push | none
	URL           string
	Token         string
	FailThreshold int
	// CertWarnDays is how many days before a certificate expires the account is warned; none is the default.
	CertWarnDays int
	// CertWarnOff: this destination does not carry certificate warnings; AlertsOff: nor outages and recoveries.
	CertWarnOff bool
	AlertsOff   bool

	// UserID and Push are what the "push" type needs and the others do not: whose browsers to tell,
	// and the means to tell them. A channel that goes to a URL has neither.
	UserID int
	Push   *PushSender

	// Channel is the id of the channel this config is, so the result of an alert can be noted against it.
	// Others are the account's remaining channels that are on: an alert goes to this one and to each of them.
	Channel string
	Others  []notifyConfig

	// ChannelsUnread is set when the account's list of channels could not be read: which are on is then
	// not known, and an account with none on must not be told apart from it.
	ChannelsUnread bool

	// Lang, Texts and Catalog are where the wording of an alert comes from: the language of the
	// account, any text it wrote for itself, and the translations. A config without them says
	// everything in English, which is how a channel that has never heard of them behaves.
	Lang    string
	Texts   alerttext.Templates
	Catalog *alerttext.Catalog
}

// userLanguage is the language an account reads the product in, which is the one its alerts are
// written in. A value that is not a language code reads as English.
func userLanguage(db *sql.DB, userID int) string {
	var lang sql.NullString
	if err := db.QueryRow(`SELECT language FROM users WHERE id = ?`, userID).Scan(&lang); err != nil || lang.String == "" {
		return "en"
	}
	return lang.String
}

// alertTemplates are the texts an account wrote for its alerts.
func alertTemplates(db *sql.DB, userID int) alerttext.Templates {
	return alerttext.Templates{
		DownTitle: monitorSetting(db, userID, keyMonTextDownTitle),
		DownBody:  monitorSetting(db, userID, keyMonTextDownBody),
		UpTitle:   monitorSetting(db, userID, keyMonTextUpTitle),
		UpBody:    monitorSetting(db, userID, keyMonTextUpBody),
	}
}

// Notice is one alert as it is sent: the service it is about, a title and a body already written in
// the account's language, and whether it is good news.
type Notice struct {
	Service string
	Title   string
	Body    string
	Up      bool

	// Event is what the notice is about: empty for an alert, noticeUpdate for a new version. Version and
	// Current are the release available and the one that runs, for an update.
	Event   string
	Version string
	Current string

	// Status replaces the webhook's "down" or "up" for an alert that is neither:
	// a certificate warning is not an outage, and must not read as one.
	Status string
}

// noticeUpdate is the Event of the notice of a new version.
const noticeUpdate = "update"

// isUpdate says whether the notice is the one of a new version, which is news and not an alarm: it goes with the
// lowest urgency each channel has.
func (n Notice) isUpdate() bool { return n.Event == noticeUpdate }

// updateNotice writes the notice of a new version for an account, in its language.
func (c notifyConfig) updateNotice(version, current string) Notice {
	title, body := c.Catalog.Update(c.Lang, alerttext.Values{Version: version, Current: current})
	return Notice{Service: "Lastboard", Title: title, Body: body, Up: true, Event: noticeUpdate, Version: version, Current: current}
}

// outageNotice and recoveryNotice write an alert for an account. count is how many checks in a row
// failed, code what the failing one got back (0 when nothing answered) and down how long the outage
// lasted (0 when that is not known).
func (c notifyConfig) outageNotice(service string, count, code int) Notice {
	title, body := c.Catalog.Down(c.Lang, alerttext.Values{Service: service, Count: count, Code: code}, c.Texts)
	return Notice{Service: service, Title: title, Body: body}
}

func (c notifyConfig) recoveryNotice(service string, down time.Duration) Notice {
	title, body := c.Catalog.Up(c.Lang, alerttext.Values{Service: service, Down: down}, c.Texts)
	return Notice{Service: service, Title: title, Body: body, Up: true}
}

// certNotice tells of a certificate near its end or past it. It does not ring as
// a recovery: it asks for something to be done.
func (c notifyConfig) certNotice(service string, days int, expires time.Time, expired bool) Notice {
	title, body := c.Catalog.Cert(c.Lang, alerttext.Values{Service: service, Count: days}, expires, expired)
	status := "certificate_expiring"
	if expired {
		status = "certificate_expired"
	}
	return Notice{Service: service, Title: title, Body: body, Status: status}
}

// testNotice is what the test button sends: an outage of an example service, in the account's own
// wording, with the word Test in front so it cannot be mistaken for a real one.
func (c notifyConfig) testNotice() Notice {
	n := c.outageNotice("Lastboard", 1, 0)
	n.Title = c.Catalog.TestLabel(c.Lang) + " · " + n.Title
	n.Up = true // a test must not ring like an alarm
	n.Status = "test"
	return n
}

func (c notifyConfig) active() bool {
	if c.Type == "push" {
		// Its destination is the account's subscribed browsers, not an address.
		return c.Enabled && c.Push != nil && c.UserID > 0
	}
	return c.Enabled && c.Type != "" && c.Type != "none" && c.URL != ""
}

// targets are the channels an alert goes to: this one and the others of the account, those that can send.
func (c notifyConfig) targets() []notifyConfig {
	var out []notifyConfig
	if c.active() {
		own := c
		own.Others = nil
		out = append(out, own)
	}
	for _, o := range c.Others {
		if o.active() {
			out = append(out, o)
		}
	}
	return out
}

// alertTargets are the channels an outage or a recovery goes to.
func (c notifyConfig) alertTargets() []notifyConfig {
	return slices.DeleteFunc(c.targets(), func(t notifyConfig) bool { return t.AlertsOff })
}

// certTargets are the channels a certificate warning goes to.
func (c notifyConfig) certTargets() []notifyConfig {
	return slices.DeleteFunc(c.targets(), func(t notifyConfig) bool { return t.CertWarnOff })
}

// gate lets alerts through only when the account may send them: without that, every channel stays quiet.
func (c notifyConfig) gate(alerts bool) notifyConfig {
	c.Enabled = c.Enabled && alerts
	others := make([]notifyConfig, len(c.Others))
	for i, o := range c.Others {
		o.Enabled = o.Enabled && alerts
		others[i] = o
	}
	c.Others = others
	return c
}

// sendNotice dispatches one written alert to the configured provider. n.Up says
// whether it is a recovery (true) or an outage (false).
func sendNotice(ctx context.Context, cfg notifyConfig, n Notice) error {
	switch cfg.Type {
	case "ntfy":
		return sendNtfy(ctx, cfg, n)
	case "gotify":
		return sendGotify(ctx, cfg, n)
	case "webhook":
		return sendWebhook(ctx, cfg, n)
	case "push":
		return sendPush(ctx, cfg, n)
	default:
		return fmt.Errorf("unknown notify type %q", cfg.Type)
	}
}

// withoutAddress is a send's error fit to be written down: a transport error
// names the whole address it was sending to, and a webhook's path or query, a
// Gotify server's or a push endpoint is a credential. What went wrong is kept.
func withoutAddress(err error) error {
	var urlErr *url.Error
	if errors.As(err, &urlErr) {
		return fmt.Errorf("%s: %w", urlErr.Op, urlErr.Err)
	}
	return err
}

// sendPush tells the account's subscribed browsers. A tag per service makes a recovery replace the
// notification of the outage it ends; the tap opens the status page.
func sendPush(ctx context.Context, cfg notifyConfig, n Notice) error {
	if cfg.Push == nil {
		return errors.New("push is not available")
	}
	msg := PushMessage{Title: n.Title, Body: n.Body, Tag: "service:" + n.Service, URL: "/?view=monitor", Up: n.Up}
	if n.isUpdate() {
		// A new version waits for whoever reads it: it is not what a phone should wake for, so it does not ask for the
		// high urgency the alerts do, and it replaces the notice of the version before it.
		msg.Tag, msg.URL, msg.Urgency = "update", "/", "low"
	}
	res, err := cfg.Push.SendToUser(ctx, cfg.UserID, msg)
	if err != nil {
		return err
	}
	if res.Sent == 0 {
		return fmt.Errorf("push: no device could be told (%d failed, %d forgotten)", res.Failed, res.Removed)
	}
	return nil
}

// headerText makes a title fit in an HTTP header: ntfy reads RFC 2047 words, which is how text that
// is not ASCII (a Japanese title, an emoji) gets through without being mangled on the way. Line
// breaks are removed, since a header is one line.
func headerText(s string) string {
	s = strings.NewReplacer("\r", " ", "\n", " ").Replace(s)
	for _, r := range s {
		if r > 126 || r < 32 {
			return mime.QEncoding.Encode("UTF-8", s)
		}
	}
	return s
}

func sendNtfy(ctx context.Context, cfg notifyConfig, n Notice) error {
	req, err := http.NewRequestWithContext(ctx, "POST", cfg.URL, strings.NewReader(n.Body))
	if err != nil {
		return err
	}
	req.Header.Set("Title", headerText(n.Title))
	if n.isUpdate() {
		req.Header.Set("Tags", "package")
		req.Header.Set("Priority", "low")
	} else if n.Up {
		req.Header.Set("Tags", "white_check_mark")
		req.Header.Set("Priority", "default")
	} else {
		req.Header.Set("Tags", "rotating_light")
		req.Header.Set("Priority", "high")
	}
	if cfg.Token != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.Token)
	}
	return doNotify(req)
}

func sendGotify(ctx context.Context, cfg notifyConfig, n Notice) error {
	url := strings.TrimRight(cfg.URL, "/") + "/message"
	priority := 5
	if n.isUpdate() {
		priority = 3
	}
	body, _ := json.Marshal(map[string]any{"title": n.Title, "message": n.Body, "priority": priority})
	req, err := http.NewRequestWithContext(ctx, "POST", url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	// The token goes in a header Gotify reads, not in the URL: a URL is written
	// to the access log of every proxy between here and the server.
	if cfg.Token != "" {
		req.Header.Set("X-Gotify-Key", cfg.Token)
	}
	return doNotify(req)
}

// sendWebhook posts JSON. "event", "service" and "status" are the fields another system can rely on and stay
// as they were; "title" and "message" are text for people, in the language of the account. "event" is "alert"
// for an outage, a recovery or a certificate warning, whose status is "certificate_expiring" or
// "certificate_expired" rather than "down", and "test" for what the test button sends, and "update" for a new version, which also carries "version" and
// "current_version" and the status "update_available".
func sendWebhook(ctx context.Context, cfg notifyConfig, n Notice) error {
	status := "down"
	if n.Up {
		status = "up"
	}
	if n.Status != "" {
		status = n.Status
	}
	fields := map[string]any{
		"event": "alert", "service": n.Service, "status": status, "title": n.Title, "message": n.Body,
		"timestamp": time.Now().UTC().Format(time.RFC3339),
	}
	if n.isUpdate() {
		fields["event"], fields["status"] = noticeUpdate, "update_available"
		fields["version"], fields["current_version"] = n.Version, n.Current
	}
	body, _ := json.Marshal(fields)
	req, err := http.NewRequestWithContext(ctx, "POST", cfg.URL, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if cfg.Token != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.Token)
	}
	return doNotify(req)
}

func doNotify(req *http.Request) error {
	resp, err := notifyClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("notify failed: HTTP %d", resp.StatusCode)
	}
	return nil
}

// certWindow is how long before a certificate expires this account is warned.
func (c notifyConfig) certWindow() time.Duration { return certWindow(c.CertWarnDays) }
