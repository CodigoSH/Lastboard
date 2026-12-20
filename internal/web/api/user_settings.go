package api

import (
	"database/sql"
	"errors"
	"log/slog"
	"strings"
)

// UserSettings is one account's own configuration: how its monitoring runs and
// where its alerts go, its Proxmox connections. It lives in user_settings, one
// row per key, and an account that never saved a key simply has none.
type UserSettings struct{ DB *sql.DB }

func NewUserSettings(db *sql.DB) *UserSettings { return &UserSettings{DB: db} }

// Get is a setting, and whether the account has it. A setting that could not
// be read is logged and reads as absent; whoever must not mistake the one for
// the other asks Lookup.
func (s *UserSettings) Get(userID int, key string) (string, bool) {
	v, found, err := s.Lookup(userID, key)
	if err != nil {
		slog.Error("settings: could not read a setting", "user", userID, "key", key, "error", err)
	}
	return v, found
}

// Lookup is Get that tells a setting the account does not have apart from one
// that could not be read: the first is an answer, the second is not.
func (s *UserSettings) Lookup(userID int, key string) (value string, found bool, err error) {
	err = s.DB.QueryRow(`SELECT value FROM user_settings WHERE user_id = ? AND key = ?`, userID, key).Scan(&value)
	switch {
	case err == nil:
		return value, true, nil
	case errors.Is(err, sql.ErrNoRows):
		return "", false, nil
	}
	return "", false, err
}

// SetMany stores several settings as one change: either every one is written or
// none is.
func (s *UserSettings) SetMany(userID int, values map[string]string) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for key, value := range values {
		if _, err := tx.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
			ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`, userID, key, value); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *UserSettings) Set(userID int, key, value string) error {
	_, err := s.DB.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
		ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`, userID, key, value)
	return err
}

// The monitoring keys, as they have always been named. The mode, the interval
// and the failure threshold are how the app behaves, so an account that has not
// chosen its own starts from what the server was set to; the alert channel is
// somebody's credentials and has no such default.
const (
	keyMonMode      = "monitoring_mode"
	keyMonInterval  = "monitoring_interval_sec"
	keyMonThreshold = "monitoring_fail_threshold"
	// How many days before a certificate expires the account is warned.
	keyMonCertDays = "monitoring_cert_warn_days"
	// "1" when the account wants to be warned of certificates; anything else, or nothing, is off: it is a personal choice.
	keyMonCertOn = "monitoring_cert_warn_on"
	keyMonAlerts = "monitoring_alerts_enabled"
	keyMonType   = "monitoring_notify_type"
	keyMonURL    = "monitoring_notify_url"
	keyMonToken  = "monitoring_notify_token"

	// The wording an account chose for its alerts; empty means the translated default.
	keyMonTextDownTitle = "monitoring_text_down_title"
	keyMonTextDownBody  = "monitoring_text_down_body"
	keyMonTextUpTitle   = "monitoring_text_up_title"
	keyMonTextUpBody    = "monitoring_text_up_body"
)

var monitoringChannelKeys = []string{keyMonAlerts, keyMonType, keyMonURL, keyMonToken}

// MigrateUserSettings moves what an earlier version kept for the whole server
// into the account that configured it: the first administrator. It is safe to
// run at every start and after a restore — an account that already has its own
// value is never touched, and nothing is left behind to be moved twice.
//
//   - the alert channel (where alerts go, with what token) goes to the first
//     administrator, and the server-wide copy is removed: a credential should
//     not be kept twice;
//   - the Proxmox connections and the icons chosen for their machines go the
//     same way;
//   - the mode, the interval and the failure threshold stay where they are as
//     the starting point of every account that has not chosen its own.
func MigrateUserSettings(db *sql.DB) error {
	var admin int
	if err := db.QueryRow(`SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1`).Scan(&admin); err != nil {
		return nil // no administrator yet: nothing was configured by one
	}
	us := NewUserSettings(db)
	legacy := func(key string) string {
		var v sql.NullString
		_ = db.QueryRow(`SELECT value FROM system_settings WHERE key = ?`, key).Scan(&v)
		return v.String
	}

	move := func(keys []string, guard string) error {
		if _, has := us.Get(admin, guard); has {
			return nil
		}
		// Read before the transaction begins: what is read through the pool
		// while it holds a connection would wait for another one.
		values := map[string]string{}
		for _, k := range keys {
			if v := legacy(k); v != "" {
				values[k] = v
			}
		}
		if len(values) == 0 {
			return nil
		}
		tx, err := db.Begin()
		if err != nil {
			return err
		}
		for _, k := range keys {
			if v, has := values[k]; has {
				if _, err := tx.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
					ON CONFLICT (user_id, key) DO NOTHING`, admin, k, v); err != nil {
					tx.Rollback()
					return err
				}
			}
			if _, err := tx.Exec(`DELETE FROM system_settings WHERE key = ?`, k); err != nil {
				tx.Rollback()
				return err
			}
		}
		slog.Info("Settings moved to the first administrator", "keys", strings.Join(keys, ","))
		return tx.Commit()
	}
	if err := move(monitoringChannelKeys, keyMonType); err != nil {
		return err
	}
	if err := move([]string{proxmoxHostsKey, proxmoxIconsKey}, proxmoxHostsKey); err != nil {
		return err
	}
	return migrateUpdateNotice(us, admin)
}
