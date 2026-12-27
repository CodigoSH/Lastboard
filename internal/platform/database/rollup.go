package database

import (
	"database/sql"
	"fmt"
	"strings"
)

// The hourly counts also carry the response times: how many checks of the hour
// answered with one, what they add up to and the slowest. The status page's chart
// of a week or a month is drawn from these; read from the checks, a month of
// fifty services checked each minute took eight seconds.
//
// The two triggers keep their names, so an older binary opening the same database
// finds them made and leaves them be.
var rollupLatency = []string{
	`ALTER TABLE monitor_rollup ADD COLUMN lat_n INTEGER NOT NULL DEFAULT 0`,
	`ALTER TABLE monitor_rollup ADD COLUMN lat_sum INTEGER NOT NULL DEFAULT 0`,
	`ALTER TABLE monitor_rollup ADD COLUMN lat_max INTEGER NOT NULL DEFAULT 0`,
	`DROP TRIGGER IF EXISTS monitor_rollup_ins`,
	`CREATE TRIGGER monitor_rollup_ins AFTER INSERT ON monitor_checks
	BEGIN
		INSERT INTO monitor_rollup (item_id, bucket, total, up, lat_n, lat_sum, lat_max)
		VALUES (NEW.item_id, substr(NEW.checked_at, 1, 13), 1, NEW.up,
		        NEW.up AND NEW.latency_ms IS NOT NULL,
		        CASE WHEN NEW.up THEN COALESCE(NEW.latency_ms, 0) ELSE 0 END,
		        CASE WHEN NEW.up THEN COALESCE(NEW.latency_ms, 0) ELSE 0 END)
		ON CONFLICT (item_id, bucket) DO UPDATE SET
			total = total + 1, up = up + NEW.up,
			lat_n = lat_n + excluded.lat_n,
			lat_sum = lat_sum + excluded.lat_sum,
			lat_max = MAX(lat_max, excluded.lat_max);
	END`,
	`DROP TRIGGER IF EXISTS monitor_rollup_del`,
	// The slowest of an hour is looked for again only when it is the one removed.
	// ';' is the character after ':', so the range is the hour and nothing else.
	`CREATE TRIGGER monitor_rollup_del AFTER DELETE ON monitor_checks
	BEGIN
		UPDATE monitor_rollup SET total = total - 1, up = up - OLD.up,
			lat_n = lat_n - (OLD.up AND OLD.latency_ms IS NOT NULL),
			lat_sum = lat_sum - CASE WHEN OLD.up THEN COALESCE(OLD.latency_ms, 0) ELSE 0 END,
			lat_max = CASE WHEN OLD.up AND OLD.latency_ms >= lat_max THEN COALESCE((
				SELECT MAX(latency_ms) FROM monitor_checks
				 WHERE item_id = OLD.item_id AND up = 1
				   AND checked_at >= substr(OLD.checked_at, 1, 13)
				   AND checked_at < substr(OLD.checked_at, 1, 13) || ';'), 0) ELSE lat_max END
		 WHERE item_id = OLD.item_id AND bucket = substr(OLD.checked_at, 1, 13);
		DELETE FROM monitor_rollup
		 WHERE item_id = OLD.item_id AND bucket = substr(OLD.checked_at, 1, 13) AND total <= 0;
	END`,
	// Counted without the response times: counted again below.
	`DELETE FROM monitor_rollup`,
}

// migrateRollup gives the hourly counts their response times, once, and counts
// the checks of a database that has them and no counts. Both only happen on the
// first start with them; afterwards the triggers keep the counts.
func migrateRollup(db *sql.DB) error {
	tx, err := db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, q := range rollupLatency {
		if _, err := tx.Exec(q); err != nil {
			if strings.Contains(err.Error(), "duplicate column name") {
				break // done on an earlier start, in one piece
			}
			return fmt.Errorf("hourly response times: %w", err)
		}
	}
	if _, err := tx.Exec(`INSERT INTO monitor_rollup (item_id, bucket, total, up, lat_n, lat_sum, lat_max)
		SELECT item_id, substr(checked_at, 1, 13), COUNT(*), SUM(up),
		       COUNT(CASE WHEN up THEN latency_ms END),
		       COALESCE(SUM(CASE WHEN up THEN latency_ms END), 0),
		       COALESCE(MAX(CASE WHEN up THEN latency_ms END), 0)
		  FROM monitor_checks
		 WHERE NOT EXISTS (SELECT 1 FROM monitor_rollup)
		 GROUP BY item_id, substr(checked_at, 1, 13)`); err != nil {
		return fmt.Errorf("hourly counts: %w", err)
	}
	return tx.Commit()
}
