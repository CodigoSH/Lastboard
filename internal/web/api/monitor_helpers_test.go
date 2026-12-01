package api

import "context"

// Shorter ways into the monitor, for the tests. The server itself always has
// more to say: a bookmark's own check options, the code a check got back, or an
// alert already written.

// probeTimed is the probe with no options of the bookmark's own.
func probeTimed(ctx context.Context, rawUrl string) (bool, *int, int, string) {
	return probeWithCert(ctx, rawUrl, nil)
}

// probeWithCert is probeTimed noting, in cert when it is given, the
// certificate it was shown.
func probeWithCert(ctx context.Context, rawUrl string, cert *seenCert) (bool, *int, int, string) {
	return probeCheck(ctx, rawUrl, checkOptions{}, cert)
}

// probeURL says "up", "down" or "blocked" for a URL checked with no options.
func probeURL(ctx context.Context, rawUrl string) string {
	return probeURLWith(ctx, rawUrl, checkOptions{})
}

// evalAlert is evalAlertCode for a check that got no code back.
func (m *MonitorScheduler) evalAlert(ctx context.Context, it MonitoredItem, up bool, cfg notifyConfig) {
	m.evalAlertCode(ctx, it, up, 0, cfg)
}

// sendNotification sends an alert whose title is the service's name.
func sendNotification(ctx context.Context, cfg notifyConfig, service, message string, up bool) error {
	return sendNotice(ctx, cfg, Notice{Service: service, Title: service, Body: message, Up: up})
}

// RunCycle probes every monitored bookmark of every account once, without the
// timing of the loop, which runs one account at a time on its own schedule.
func (m *MonitorScheduler) RunCycle() {
	for _, uid := range m.userIDs() {
		m.runCycleFor(uid)
	}
}

// Recent returns up to limit checks for one item, newest first.
func (s *MonitorStore) Recent(itemID, limit int) ([]MonitorCheck, error) {
	rows, err := s.DB.Query(
		`SELECT item_id, checked_at, up, latency_ms, status_code, failure
		 FROM monitor_checks
		 WHERE item_id = ?
		 ORDER BY checked_at DESC, id DESC
		 LIMIT ?`,
		itemID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	return scanChecks(rows)
}
