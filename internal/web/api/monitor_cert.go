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

// How far a certificate is from its end, as recorded in monitor_certs.warned:
// the last stage the owner was told of.
const (
	certFine = iota
	certSoon
	certExpired
)

// certWarnWindow is how long before it expires the first warning goes out.
const certWarnWindow = 14 * 24 * time.Hour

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

// certExpiry is when the certificate of the address asked expires: that of the
// first answer, not of wherever it redirected to. Zero when that answer did not
// come over TLS.
func certExpiry(resp *http.Response) time.Time {
	first := resp
	for first.Request != nil && first.Request.Response != nil {
		first = first.Request.Response
	}
	if first.TLS == nil || len(first.TLS.PeerCertificates) == 0 {
		return time.Time{}
	}
	return first.TLS.PeerCertificates[0].NotAfter
}

// monitorCert is the certificate seen at one address.
type monitorCert struct {
	address string
	expires time.Time
}

// certFor is the certificate to show for a monitored bookmark: the one seen at
// the address it has now. A port check reads none.
func certFor(certs map[int]monitorCert, it MonitoredItem) (time.Time, bool) {
	c, ok := certs[it.ID]
	if !ok || c.address != it.URL || it.Check.kind == checkTCP {
		return time.Time{}, false
	}
	return c.expires, true
}

// SaveCert keeps what a check saw. A renewed certificate starts its warnings
// over. A check that saw none leaves what is known of the same address; what was
// known of another, or of one that is no longer https, goes.
func (s *MonitorStore) SaveCert(itemID int, address string, expires time.Time) error {
	if !strings.HasPrefix(strings.ToLower(address), "https://") {
		_, err := s.DB.Exec(`DELETE FROM monitor_certs WHERE item_id = ?`, itemID)
		return err
	}
	if expires.IsZero() {
		_, err := s.DB.Exec(`DELETE FROM monitor_certs WHERE item_id = ? AND address <> ?`, itemID, address)
		return err
	}
	_, err := s.DB.Exec(
		`INSERT INTO monitor_certs (item_id, address, expires_at) VALUES (?, ?, ?)
		 ON CONFLICT (item_id) DO UPDATE SET
		     warned = CASE WHEN expires_at = excluded.expires_at THEN warned ELSE 0 END,
		     address = excluded.address,
		     expires_at = excluded.expires_at`,
		itemID, address, expires.Unix())
	return err
}

// ClaimCertWarning records that the owner is being told of a stage, and says
// whether this call is the one to tell: one statement, so a stage is told once.
func (s *MonitorStore) ClaimCertWarning(itemID, stage int) (bool, error) {
	res, err := s.DB.Exec(`UPDATE monitor_certs SET warned = ? WHERE item_id = ? AND warned < ?`, stage, itemID, stage)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

// Certs is what is known of each of an account's certificates, by item.
func (s *MonitorStore) Certs(userID int) (map[int]monitorCert, error) {
	rows, err := s.DB.Query(
		`SELECT c.item_id, c.address, c.expires_at FROM monitor_certs c JOIN items i ON i.id = c.item_id WHERE i.user_id = ?`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]monitorCert{}
	for rows.Next() {
		var id int
		var address string
		var at int64
		if err := rows.Scan(&id, &address, &at); err != nil {
			return nil, err
		}
		out[id] = monitorCert{address: address, expires: time.Unix(at, 0).UTC()}
	}
	return out, rows.Err()
}

// evalCert saves the certificate a check saw and warns of it when its time has
// come. With no channel to tell, the warning is left for when there is one.
func (m *MonitorScheduler) evalCert(ctx context.Context, it MonitoredItem, expires time.Time, cfg notifyConfig) {
	failed := func(doing string, err error) {
		slog.Error("monitor: certificate", "doing", doing, "item", it.ID, "error", err)
	}
	address := it.URL
	if it.Check.kind == checkTCP {
		address = "" // a port check is shown no certificate: what was known goes
	}
	if err := m.store.SaveCert(it.ID, address, expires); err != nil {
		failed("saving", err)
		return
	}
	targets := cfg.targets()
	now := time.Now()
	if !expires.IsZero() && certStage(expires, now) != certFine {
		// A kept connection goes on showing the certificate it was opened with.
		// While one is near its end, the next check opens a new one, so a renewal
		// is seen. The rest of the time connections are kept as before.
		healthClient.CloseIdleConnections()
	}
	if expires.IsZero() || len(targets) == 0 {
		return
	}
	stage := certStage(expires, now)
	if stage == certFine {
		return
	}
	claimed, err := m.store.ClaimCertWarning(it.ID, stage)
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
	m.send(ctx, it, targets, cfg.certNotice(name, certDaysLeft(expires, now), expires, stage == certExpired))
}
