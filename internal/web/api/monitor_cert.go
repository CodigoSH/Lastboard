package api

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

/*
Certificates of the monitored services. A check does not verify them (a home
service with a certificate of its own is a normal one), so an expired one passed
in silence. Each check notes when the certificate of an https address expires;
the owner is told once when that is two weeks away or less and once when it has
passed. It never counts as the service being down.
*/

// How far a certificate is from its end. A warning is about one of the last two.
const (
	certFine = iota
	certSoon
	certExpired
)

// certWarnWindow is how long before it expires the first warning goes out.
const certWarnWindow = 14 * 24 * time.Hour

// certRetryAfter is how long a warning that no channel took waits to be tried
// again: soon enough to arrive in time, far enough apart not to fill the log.
const certRetryAfter = time.Hour

// certHoldKey names the one warning that waits: the same certificate having
// expired, another one, or another address is a different warning.
type certHoldKey struct {
	item, stage int
	address     string
	expires     int64
}

func holdKeyFor(it MonitoredItem, stage int, expires time.Time) certHoldKey {
	return certHoldKey{item: it.ID, stage: stage, address: it.URL, expires: expires.Unix()}
}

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

// stage is certStage, with no "soon" for a short-lived certificate.
func (c seenCert) stage(now time.Time) int {
	s := certStage(c.expires, now)
	if s == certSoon && c.shortLived() {
		return certFine
	}
	return s
}

// nearEnd says whether a kept connection should be dropped so that the next
// check sees a renewal. A short-lived certificate always has less than the
// warning window left, so for it "near" is its last third: when such
// certificates are renewed, and not every check of its whole life — the client
// is shared, and dropping its connections costs every other monitor too.
func (c seenCert) nearEnd(now time.Time) bool {
	if c.shortLived() {
		return c.expires.Sub(now) < c.expires.Sub(c.issued)/3
	}
	return certStage(c.expires, now) != certFine
}

func certStage(expires, now time.Time) int {
	switch left := expires.Sub(now); {
	case left <= 0:
		return certExpired
	case left <= certWarnWindow:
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
	// First, while the row still says which address the telling was about.
	if _, err := s.DB.Exec(`DELETE FROM monitor_cert_told WHERE item_id = ?
		AND EXISTS (SELECT 1 FROM monitor_certs c WHERE c.item_id = ? AND c.address <> ?)`,
		itemID, itemID, address); err != nil {
		return err
	}
	if address == "" || expires.IsZero() {
		_, err := s.DB.Exec(`DELETE FROM monitor_certs WHERE item_id = ? AND address <> ?`, itemID, address)
		return err
	}
	_, err := s.DB.Exec(
		`INSERT INTO monitor_certs (item_id, address, expires_at, issued_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT (item_id) DO UPDATE SET address = excluded.address,
		     expires_at = excluded.expires_at, issued_at = excluded.issued_at`,
		itemID, address, expires.Unix(), unixOrZero(seen.issued))
	return err
}

// ClaimCertWarning records that the owner is being told of a stage of the
// certificate that ends then, and says whether this call is the one to tell: one
// statement, so it is told once. Each certificate is told of by its own end. A
// renewal is, in its time, also when it ends before the one it replaces; two
// servers behind one address, seen in turn with certificates of their own, are
// told of once each.
func (s *MonitorStore) ClaimCertWarning(itemID, stage int, expires time.Time) (bool, error) {
	res, err := s.DB.Exec(`INSERT INTO monitor_cert_told (item_id, stage, expires_at) VALUES (?, ?, ?)
		ON CONFLICT DO NOTHING`, itemID, stage, expires.Unix())
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// ReleaseCertWarning takes back a claim whose warning reached nobody, for the
// address it was about. If the bookmark has moved since, what was told about
// the old address is gone already, and a row with the same date is the new
// address's own warning: it stays.
func (s *MonitorStore) ReleaseCertWarning(itemID, stage int, expires time.Time, address string) error {
	_, err := s.DB.Exec(`DELETE FROM monitor_cert_told WHERE item_id = ? AND stage = ? AND expires_at = ?
		AND EXISTS (SELECT 1 FROM monitor_certs c WHERE c.item_id = ? AND c.address = ?)`,
		itemID, stage, expires.Unix(), itemID, address)
	return err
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
	if !expires.IsZero() && seen.nearEnd(now) {
		// A kept connection goes on showing the certificate it was opened with.
		// While one is near its end, the next check opens a new one, so a renewal
		// is seen — a short-lived one too, or its old certificate would end up
		// reported as expired. The rest of the time connections are kept.
		healthClient.CloseIdleConnections()
	}
	if expires.IsZero() || len(targets) == 0 {
		return
	}
	stage := seen.stage(now)
	if stage == certFine {
		return
	}
	waiting := holdKeyFor(it, stage, expires)
	if until, held := m.certHold.Load(waiting); held && now.Before(until.(time.Time)) {
		return
	}
	claimed, err := m.store.ClaimCertWarning(it.ID, stage, expires)
	if err != nil {
		failed("marking the warning", err)
		return
	}
	if !claimed {
		return
	}
	name := it.Name
	if name == "" {
		name = it.URL
	}
	delivered := m.send(ctx, it, targets, cfg.certNotice(name, certDaysLeft(expires, now), expires, stage == certExpired))
	go func() {
		if <-delivered {
			return
		}
		// Held before it is given back, so no check can take it in between.
		now := time.Now()
		// What waited and has had its hour is forgotten, so certificates
		// that come and go do not pile up here.
		m.certHold.Range(func(k, until any) bool {
			if !now.Before(until.(time.Time)) {
				m.certHold.Delete(k)
			}
			return true
		})
		m.certHold.Store(waiting, now.Add(certRetryAfter))
		if err := m.store.ReleaseCertWarning(it.ID, stage, expires, address); err != nil {
			failed("taking the warning back", err)
		}
	}()
}
