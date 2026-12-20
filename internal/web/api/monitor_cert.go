package api

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

/*
Certificates of the monitored services. A check does not verify them (a home
service with a certificate of its own is a normal one), so an expired one passed
in silence. Each check notes when the certificate of an https address expires;
each channel is told once when that is the account's number of days away (14 unless it chose another) or less and once when it
has passed, by the same rule as every alert (see monitor_alerts.go). It never
counts as the service being down.
*/

// How far a certificate is from its end. A warning is about one of the last two.
const (
	certFine = iota
	certSoon
	certExpired
)

// The first warning goes out this many days before a certificate expires, unless the account chose another number
// (at most certWarnDaysMax: a certificate is seldom issued for much longer than that anyway).
const (
	certWarnDaysDefault = 14
	certWarnDaysMax     = 90
)

// certWindow is how long before it expires the first warning goes out, for an account that asked for so many days;
// none (zero or less) is the default.
func certWindow(days int) time.Duration {
	if days < 1 {
		days = certWarnDaysDefault
	}
	if days > certWarnDaysMax {
		days = certWarnDaysMax
	}
	return time.Duration(days) * 24 * time.Hour
}

// certWarnDaysOf reads the number of days the account chose, clamped; zero when it has not chosen one. That
// difference matters: until it chooses, a short-lived certificate is not warned of early (see stage).
func certWarnDaysOf(saved string) int {
	d, err := strconv.Atoi(strings.TrimSpace(saved))
	if err != nil || d < 1 {
		return 0
	}
	return min(d, certWarnDaysMax)
}

// idleClosedAt is when evalCert last dropped the kept connections, in Unix seconds.
var idleClosedAt atomic.Int64

// certShortLife is the longest a certificate may live and still count as one
// that is renewed on its own, all the time: a home CA's (Caddy's internal one
// lasts hours) or a short ACME profile's. Such a certificate always has less
// than two weeks left, so "it expires soon" would be said at every renewal of
// a service that is fine. It is warned about only once it has expired.
const certShortLife = 28 * 24 * time.Hour

// seenCert is what a check notes of the certificate it was shown: when it began
// and when it ends. Both zero when the answer did not come over TLS.
type seenCert struct {
	issued, expires time.Time
}

// shortLived says whether the certificate is one renewed every few days.
func (c seenCert) shortLived() bool {
	return !c.issued.IsZero() && c.expires.Sub(c.issued) <= certShortLife
}

// stage is certStage, with no "soon" for a short-lived certificate unless the account chose its number of days:
// with the default, such a certificate would be "soon" at every renewal of a service that is fine.
func (c seenCert) stage(now time.Time, chosenDays int) int {
	s := certStage(c.expires, now, certWindow(chosenDays))
	if s == certSoon && chosenDays < 1 && c.shortLived() {
		return certFine
	}
	return s
}

// nearEnd says whether a kept connection should be dropped so that the next
// check sees a renewal. A short-lived certificate always has less than the
// warning window left, so for it "near" is its last third: when such
// certificates are renewed, and not every check of its whole life — the client
// is shared, and dropping its connections costs every other monitor too.
func (c seenCert) nearEnd(now time.Time, window time.Duration) bool {
	if c.shortLived() {
		return c.expires.Sub(now) < c.expires.Sub(c.issued)/3
	}
	return certStage(c.expires, now, window) != certFine
}

func certStage(expires, now time.Time, window time.Duration) int {
	switch left := expires.Sub(now); {
	case left <= 0:
		return certExpired
	case left <= window:
		return certSoon
	}
	return certFine
}

// certDaysLeft counts a day that has started as one: with an hour to go there is
// still a day to act in. Zero once it has expired.
func certDaysLeft(expires, now time.Time) int {
	left := expires.Sub(now)
	if left <= 0 {
		return 0
	}
	return int((left + 24*time.Hour - time.Nanosecond) / (24 * time.Hour))
}

// certSeenIn is the certificate of the address asked: that of the first answer,
// not of wherever it redirected to. Zero when that answer did not come over TLS.
func certSeenIn(resp *http.Response) seenCert {
	first := resp
	for first.Request != nil && first.Request.Response != nil {
		first = first.Request.Response
	}
	if first.TLS == nil || len(first.TLS.PeerCertificates) == 0 {
		return seenCert{}
	}
	leaf := first.TLS.PeerCertificates[0]
	return seenCert{issued: leaf.NotBefore, expires: leaf.NotAfter}
}

// monitorCert is the certificate seen at one address.
type monitorCert struct {
	address string
	seenCert
}

// certFor is the certificate to show for a monitored bookmark: the one seen at
// the address it has now. A port check reads none.
func certFor(certs map[int]monitorCert, it MonitoredItem) (seenCert, bool) {
	c, ok := certs[it.ID]
	if !ok || c.address != it.URL || it.Check.kind == checkTCP {
		return seenCert{}, false
	}
	return c.seenCert, true
}

// SaveCert keeps what a check saw. A check that saw none leaves what is known of
// the same address; what was known of another, or of one that is no longer
// https, goes, and so does the record of what was told about it.
func (s *MonitorStore) SaveCert(itemID int, address string, seen seenCert) error {
	expires := seen.expires
	if !strings.HasPrefix(strings.ToLower(address), "https://") {
		address = "" // nothing is kept about it
	}
	// One transaction: a check of the same bookmark cannot land between what is
	// forgotten and what is written.
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// First, while the row still says which address the telling was about.
	if _, err := tx.Exec(`DELETE FROM monitor_told WHERE item_id = ? AND what LIKE 'cert:%'
		AND EXISTS (SELECT 1 FROM monitor_certs c WHERE c.item_id = ? AND c.address <> ?)`,
		itemID, itemID, address); err != nil {
		return err
	}
	if address == "" || expires.IsZero() {
		_, err = tx.Exec(`DELETE FROM monitor_certs WHERE item_id = ? AND address <> ?`, itemID, address)
	} else {
		_, err = tx.Exec(
			`INSERT INTO monitor_certs (item_id, address, expires_at, issued_at) VALUES (?, ?, ?, ?)
			 ON CONFLICT (item_id) DO UPDATE SET address = excluded.address,
			     expires_at = excluded.expires_at, issued_at = excluded.issued_at`,
			itemID, address, expires.Unix(), unixOrZero(seen.issued))
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}

// certWarning is the "what" of one warning in monitor_told: its stage and the
// end of the certificate it is about. A renewed certificate is another warning,
// also when it ends before the one it replaces; two servers behind one address,
// seen in turn with certificates of their own, are told of once each.
func certWarning(stage int, expires time.Time) string {
	return fmt.Sprintf("cert:%d:%d", stage, expires.Unix())
}

// Certs is what is known of each of an account's certificates, by item.
func (s *MonitorStore) Certs(userID int) (map[int]monitorCert, error) {
	rows, err := s.DB.Query(
		`SELECT c.item_id, c.address, c.expires_at, c.issued_at FROM monitor_certs c JOIN items i ON i.id = c.item_id WHERE i.user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]monitorCert{}
	for rows.Next() {
		var id int
		var address string
		var at, issued int64
		if err := rows.Scan(&id, &address, &at, &issued); err != nil {
			return nil, err
		}
		c := monitorCert{address: address}
		c.expires = time.Unix(at, 0).UTC()
		if issued != 0 {
			c.issued = time.Unix(issued, 0).UTC()
		}
		out[id] = c
	}
	return out, rows.Err()
}

// unixOrZero stores "not known" as 0, not as the Unix time of year one.
func unixOrZero(t time.Time) int64 {
	if t.IsZero() {
		return 0
	}
	return t.Unix()
}

// evalCert saves the certificate a check saw and warns of it when its time has
// come. With no channel to tell, the warning is left for when there is one.
func (m *MonitorScheduler) evalCert(ctx context.Context, it MonitoredItem, seen seenCert, cfg notifyConfig) {
	failed := func(doing string, err error) {
		slog.Error("monitor: certificate", "doing", doing, "item", it.ID, "error", err)
	}
	expires := seen.expires
	address := it.URL
	if it.Check.kind == checkTCP {
		address = "" // a port check is shown no certificate: what was known goes
	}
	if err := m.store.SaveCert(it.ID, address, seen); err != nil {
		failed("saving", err)
		return
	}
	targets := cfg.targets()
	now := time.Now()
	window := cfg.certWindow()
	if !expires.IsZero() && seen.nearEnd(now, window) {
		// A kept connection goes on showing the certificate it was opened with.
		// While one is near its end, kept connections are dropped so a renewal
		// is seen — a short-lived one too, or its old certificate would end up
		// reported as expired. At most once an hour: the client is shared, and a
		// renewal seen within the hour is soon enough.
		if last := idleClosedAt.Load(); now.Unix()-last >= 3600 && idleClosedAt.CompareAndSwap(last, now.Unix()) {
			healthClient.CloseIdleConnections()
		}
	}
	if expires.IsZero() || len(targets) == 0 {
		return
	}
	stage := seen.stage(now, cfg.CertWarnDays)
	if stage == certFine {
		return
	}
	// Muted, a warning waits: nothing is marked as told, so it goes out once the mute is over.
	if m.store.Muted(it.ID, now) {
		return
	}
	what := certWarning(stage, expires)
	told, err := m.store.Told(it.ID, what)
	if err != nil {
		failed("reading what was told", err)
		return
	}
	name := it.Name
	if name == "" {
		name = it.URL
	}
	notice := cfg.certNotice(name, certDaysLeft(expires, now), expires, stage == certExpired)
	for _, t := range targets {
		// Told to this destination: a channel pointed elsewhere has not heard of it. A bookmark
		// pointed at another address is already dealt with, as SaveCert drops what was told of it.
		if news, knows := told[t.Channel]; knows && news.dest == destOf(t) {
			continue
		}
		m.deliver(ctx, it, t, t.Channel+"|"+what, notice, func() error {
			// What it was told before was about another destination or address: replace it.
			if err := m.store.ForgetTold(it.ID, t.Channel, what); err != nil {
				return err
			}
			return m.store.MarkTold(it.ID, t.Channel, what, time.Time{}, it.URL, destOf(t))
		})
	}
}
