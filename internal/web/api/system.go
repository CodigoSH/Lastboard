package api

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/access"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/totp"
	"git.codigosh.com/CodigoSH/Lastboard/internal/core/webauthn"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/database"
	"git.codigosh.com/CodigoSH/Lastboard/internal/platform/password"
	"git.codigosh.com/CodigoSH/Lastboard/internal/version"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

// POST /api/system/reset
func (h *SystemHandler) FactoryReset(w http.ResponseWriter, r *http.Request) {
	userID := middleware.GetUserIDFromContext(r)
	if userID == 0 {
		http.Error(w, "auth.unauthorized", http.StatusUnauthorized)
		return
	}

	if !isFirstAdmin(h.DB, userID) {
		http.Error(w, "auth.admin_only", http.StatusForbidden)
		return
	}

	// Verify Password
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var input struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}

	if !confirmOwnPassword(w, r, h.DB, input.Password, "error.current_password_incorrect") {
		return
	}

	// 1. Respond first, before any destructive operation
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"message": "notifier.system_restarting"})

	// 2. Perform reset and restart asynchronously after response is sent
	go func() {
		time.Sleep(500 * time.Millisecond)

		// Close DB
		if err := h.DB.Close(); err != nil {
			slog.Warn("Error closing DB during reset", "error", err)
		}

		// Delete DB File
		dbPath := DBFile()
		if err := eraseDatabase(dbPath); err != nil {
			slog.Error("Failed to delete database file", "error", err)
			os.Exit(1)
		}

		// Self-Restart (Re-Exec)
		binary, err := os.Executable()
		if err != nil {
			slog.Warn("Failed to get executable path, falling back to exit", "error", err)
			os.Exit(1)
		}

		if err := syscall.Exec(binary, os.Args, os.Environ()); err != nil {
			slog.Warn("Failed to re-exec, falling back to exit", "error", err)
			os.Exit(1)
		}
	}()
}

// eraseDatabase deletes the database, what SQLite keeps beside it and the copies
// taken before updates: each of those holds everything the database does.
func eraseDatabase(dbPath string) error {
	if err := os.Remove(dbPath); err != nil && !os.IsNotExist(err) {
		return err
	}
	os.Remove(dbPath + "-wal")
	os.Remove(dbPath + "-shm")
	pruneDatabaseCopies(dbPath, 0)
	return nil
}

type SystemHandler struct {
	DB *sql.DB
}

func NewSystemHandler(db *sql.DB) *SystemHandler {
	return &SystemHandler{DB: db}
}

// Data Structures for Backup
type BackupData struct {
	Version    string            `json:"version"`
	Timestamp  time.Time         `json:"timestamp"`
	Users      []BackupUser      `json:"users"`
	Dashboards []BackupDashboard `json:"dashboards"`
	Items      []BackupItem      `json:"items"`
	// Stored icons, so a backup restores into a machine with no internet and
	// still looks like the board you left. Omitted from older backups, which
	// restore fine without them — the items keep whatever URL they had.
	Icons []BackupIcon `json:"icons,omitempty"`
	// What widgets keep secret (a password, a key header), against the id the
	// item had when the backup was made: restore gives items new ids and maps
	// these across. Omitted from older backups, whose widgets carry whatever
	// they carried in their content.
	WidgetSecrets []BackupWidgetSecret `json:"widget_secrets,omitempty"`
	// The services whose alerts are muted, by the id the item had. Omitted from
	// older backups, whose services all come back with their alerts on.
	Mutes []BackupMute `json:"mutes,omitempty"`
	// Who each board is shared with, what was decided for them about its items,
	// and what the shared widgets had when it was. Omitted from older backups,
	// which had no board shared with anybody.
	Shares       []BackupShare       `json:"shares,omitempty"`
	ShareChoices []BackupShareChoice `json:"share_choices,omitempty"`
	ShareKnown   []BackupShareKnown  `json:"share_known,omitempty"`
	// Settings that are configuration the operator typed in and would have to
	// type again: the Proxmox hosts with their tokens, the icons chosen for
	// their machines, and how monitoring runs and where it sends alerts. Only the keys in backupSettingKeys travel — the session
	// secret and the like stay behind. Omitted from older backups, which
	// restore fine without them and leave whatever is configured alone.
	Settings map[string]string `json:"settings,omitempty"`
	// What belongs to one account: how its monitoring runs and where its alerts
	// go, its Proxmox connections. By user name, like the dashboards and items,
	// because restore gives accounts new ids. Older backups keep these in
	// Settings, and a restore moves them to the first administrator.
	UserSettings []BackupUserSetting `json:"user_settings,omitempty"`
	// What each member may do and the label it wears, by user name. Without it a
	// restore would hand back to a restricted member everything it had before
	// permissions existed. Omitted from older backups, whose members come back
	// with what they could do then.
	Access []BackupAccess `json:"access,omitempty"`
	// Each account's second step of signing in, by user name. Without it a
	// restore would quietly bring an account back without the code it asked
	// for. Omitted from older backups, which had no second step to carry.
	TwoFactor []BackupTwoFactor `json:"two_factor,omitempty"`
	// Each account's passkeys — public keys only — and the id its devices hold
	// for it, which must come back unchanged or the passkeys stop signing in.
	Passkeys       []BackupPasskey       `json:"passkeys,omitempty"`
	PasskeyHandles []BackupPasskeyHandle `json:"passkey_handles,omitempty"`
	// Each account's link to the sign-in provider.
	Identities []BackupIdentity `json:"identities,omitempty"`
}

// BackupIdentity is the account at the provider that an account has joined.
type BackupIdentity struct {
	Owner      string `json:"owner"`
	Issuer     string `json:"issuer"`
	Subject    string `json:"subject"`
	Email      string `json:"email"`
	LinkedAt   int64  `json:"linked_at"`
	LastUsedAt *int64 `json:"last_used_at,omitempty"`
}

// BackupPasskey is one passkey: its public key and what is known of its use.
type BackupPasskey struct {
	Owner        string `json:"owner"`
	CredentialID string `json:"credential_id"`
	PublicKey    []byte `json:"public_key"`
	Alg          int64  `json:"alg"`
	SignCount    int64  `json:"sign_count"`
	Name         string `json:"name"`
	CreatedAt    int64  `json:"created_at"`
	LastUsedAt   *int64 `json:"last_used_at,omitempty"`
}

// BackupPasskeyHandle is the id an account's devices hold for it.
type BackupPasskeyHandle struct {
	Owner  string `json:"owner"`
	Handle []byte `json:"handle"`
}

// BackupTwoFactor is one account's authenticator secret and recovery codes —
// the codes as hashes, as they are stored, with when each one was used.
type BackupTwoFactor struct {
	Owner    string               `json:"owner"`
	Secret   string               `json:"secret"`
	LastStep int64                `json:"last_step"`
	Recovery []BackupRecoveryCode `json:"recovery"`
}

// BackupRecoveryCode is one recovery code, as its hash.
type BackupRecoveryCode struct {
	Hash   string `json:"hash"`
	UsedAt *int64 `json:"used_at,omitempty"`
}

// BackupAccess is one account's permissions and label.
type BackupAccess struct {
	Owner  string `json:"owner"`
	Grants string `json:"grants"`
	Label  string `json:"label"`
}

// BackupUserSetting is one row of one account's settings.
type BackupUserSetting struct {
	Owner string `json:"owner"`
	Key   string `json:"key"`
	Value string `json:"value"`
}

// userSettingKeys is every user_settings key a backup carries and a restore
// accepts, and whether its value is JSON.
var userSettingKeys = map[string]bool{
	proxmoxHostsKey:    true,
	proxmoxIconsKey:    true,
	dockerHostsKey:     true,
	dockerIconsKey:     true,
	detectDismissedKey: true,
	lookStylesKey:      true,

	keyMonMode:      false,
	keyMonInterval:  false,
	keyMonThreshold: false,
	keyMonCertDays:  false,
	keyMonCertOn:    false,
	keyMonAlerts:    false,
	keyMonType:      false,
	keyMonURL:       false,
	keyMonToken:     false,

	// The list of channels alerts go to (JSON, with each channel's token). A backup from before the list carries
	// the keys above instead, and a restore turns them into the first channel.
	keyMonChannels: true,

	keyMonTextDownTitle: false,
	keyMonTextDownBody:  false,
	keyMonTextUpTitle:   false,
	keyMonTextUpBody:    false,
}

// backupSettingKeys is the whole list of server-wide settings rows a backup carries
// and a restore accepts. Since each account has its own settings these now only
// matter for backups taken before that: a restore hands them to the first
// administrator. A restore writes only these, whatever the file says.
// The value says whether the row holds JSON, which a restore checks before
// writing; the monitoring rows are plain values.
var backupSettingKeys = map[string]bool{
	proxmoxHostsKey: true,
	proxmoxIconsKey: true,
	oidcProviderKey: true,

	"monitoring_mode":           false,
	"monitoring_interval_sec":   false,
	"monitoring_fail_threshold": false,
	"monitoring_alerts_enabled": false,
	"monitoring_notify_type":    false,
	"monitoring_notify_url":     false,
	"monitoring_notify_token":   false,
}

// BackupIcon carries an icon's bytes base64-encoded, since a backup is JSON.
type BackupIcon struct {
	Hash string `json:"hash"`
	Mime string `json:"mime"`
	Data string `json:"data"`
}

type BackupUser struct {
	Username            string  `json:"username"`
	Password            string  `json:"password"`
	Role                string  `json:"role"`
	Theme               *string `json:"theme"`
	AccentColor         *string `json:"accent_color"`
	Language            *string `json:"language"`
	GridColumnsPC       *int    `json:"grid_columns_pc"`
	GridColumnsTablet   *int    `json:"grid_columns_tablet"`
	GridColumnsMobile   *int    `json:"grid_columns_mobile"`
	AvatarUrl           *string `json:"avatar_url"`
	ProjectName         *string `json:"project_name"`
	ProjectLogo         *string `json:"project_logo"`
	BetaUpdates         *bool   `json:"beta_updates"`
	UnitSystem          *string `json:"unit_system"`
	DashboardBackground *string `json:"dashboard_background"`
	WidgetMinWidth      *int    `json:"widget_min_width"`
}

// BackupShare is a board, by the id it had, shared with an account, by its name.
type BackupShare struct {
	DashboardID int    `json:"dashboard_id"`
	User        string `json:"user"`
	Active      bool   `json:"active"`
	Position    int    `json:"position"`
	Start       bool   `json:"start,omitempty"`
}

// BackupShareChoice is whether an account sees an item, by the id the item had.
type BackupShareChoice struct {
	ItemID  int    `json:"item_id"`
	User    string `json:"user"`
	Visible bool   `json:"visible"`
}

// BackupShareKnown is what each host of a shared widget had when its owner last looked.
type BackupShareKnown struct {
	ItemID int                 `json:"item_id"`
	Known  map[string][]string `json:"known"`
}

// BackupMute is a service whose alerts are held back: until a moment (Unix
// seconds), or until turned back on when it is 0.
type BackupMute struct {
	ItemID int   `json:"item_id"`
	Until  int64 `json:"until"`
}

type BackupWidgetSecret struct {
	ItemID int    `json:"item_id"`
	Name   string `json:"name"`
	Value  string `json:"value"`
	// The server it was typed for. Absent from older backups, whose secrets
	// are given their widget's once restored.
	Origin *string `json:"origin,omitempty"`
}

type BackupDashboard struct {
	ID        int    `json:"id"`
	Owner     string `json:"owner"`
	Name      string `json:"name"`
	Position  int    `json:"position"`
	IsDefault bool   `json:"is_default"`
}

type BackupItem struct {
	ID          int     `json:"id"`
	Owner       string  `json:"owner"`
	DashboardID *int    `json:"dashboard_id,omitempty"`
	ParentID    *int    `json:"parent_id,omitempty"`
	Type        string  `json:"type"`
	X           int     `json:"x"`
	Y           int     `json:"y"`
	W           int     `json:"w"`
	H           int     `json:"h"`
	Content     *string `json:"content"`
	// The order a phone shows it in, chosen by hand. Absent in backups made
	// before it travelled, and for bookmarks never reordered.
	MobileOrder *int `json:"mobile_order,omitempty"`
}

// POST /api/system/backup — with an optional password to protect the file, and
// the administrator's own password, always: an open session alone must not be
// enough to carry every secret on the server away. Both travel in the body: a
// URL would put them in the access log.
func (h *SystemHandler) DownloadProtectedBackup(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 4*1024)
	var input struct {
		Password        string `json:"password"`
		CurrentPassword string `json:"current_password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if input.CurrentPassword == "" {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if !confirmOwnPassword(w, r, h.DB, input.CurrentPassword, wrongCurrentPassword) {
		return
	}
	// A backup carries every secret on the server, so the password that closes it is
	// held to the least an account's own is. Opening an older backup made with a
	// shorter one is not affected: this only judges a password being chosen now.
	if input.Password != "" && utf8.RuneCountInString(input.Password) < minBackupPasswordChars {
		http.Error(w, "error.password_min_length", http.StatusBadRequest)
		return
	}
	h.serveBackup(w, r, input.Password)
}

// minBackupPasswordChars is the shortest password a new protected backup accepts,
// the same as for an account.
const minBackupPasswordChars = 8

// queryAll runs a query and scans every row. A row that cannot be read is an
// error, never a row left out: a backup that quietly lacks a bookmark looks
// complete until the day it is restored.
func queryAll[T any](ctx context.Context, db *sql.DB, query string, scan func(*sql.Rows) (T, error), args ...any) ([]T, error) {
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []T
	for rows.Next() {
		v, err := scan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

// readBackup gathers everything a backup carries.
func (h *SystemHandler) readBackup(ctx context.Context) (BackupData, error) {
	backup := BackupData{Version: version.Current, Timestamp: time.Now()}
	var err error

	// Users.
	if backup.Users, err = queryAll(ctx, h.DB, `SELECT username, password, role, theme, accent_color, language,
		grid_columns_pc, grid_columns_tablet, grid_columns_mobile, avatar_url, project_name,
		COALESCE(project_logo, ''), COALESCE(beta_updates, 0), COALESCE(unit_system, 'metric'),
		COALESCE(dashboard_background, ''), COALESCE(widget_min_width, 140) FROM users`,
		func(rows *sql.Rows) (u BackupUser, err error) {
			err = rows.Scan(&u.Username, &u.Password, &u.Role, &u.Theme, &u.AccentColor, &u.Language,
				&u.GridColumnsPC, &u.GridColumnsTablet, &u.GridColumnsMobile, &u.AvatarUrl, &u.ProjectName,
				&u.ProjectLogo, &u.BetaUpdates, &u.UnitSystem, &u.DashboardBackground, &u.WidgetMinWidth)
			return
		}); err != nil {
		return backup, fmt.Errorf("users: %w", err)
	}
	if backup.Users == nil {
		backup.Users = []BackupUser{}
	}

	// Dashboards, joined to their owner's username for portability.
	if backup.Dashboards, err = queryAll(ctx, h.DB, `SELECT d.id, COALESCE(u.username, ''), d.name, d.position, d.is_default
		FROM dashboards d LEFT JOIN users u ON d.user_id = u.id ORDER BY d.id ASC`,
		func(rows *sql.Rows) (d BackupDashboard, err error) {
			err = rows.Scan(&d.ID, &d.Owner, &d.Name, &d.Position, &d.IsDefault)
			return
		}); err != nil {
		return backup, fmt.Errorf("dashboards: %w", err)
	}

	// Items, joined to their owner's username: numeric ids differ after a restore.
	if backup.Items, err = queryAll(ctx, h.DB, `SELECT i.id, COALESCE(u.username, ''), i.dashboard_id, i.parent_id, i.type, i.x, i.y, i.w, i.h, i.content, i.mobile_order
		FROM items i LEFT JOIN users u ON i.user_id = u.id ORDER BY i.id`,
		func(rows *sql.Rows) (i BackupItem, err error) {
			err = rows.Scan(&i.ID, &i.Owner, &i.DashboardID, &i.ParentID, &i.Type, &i.X, &i.Y, &i.W, &i.H, &i.Content, &i.MobileOrder)
			return
		}); err != nil {
		return backup, fmt.Errorf("items: %w", err)
	}
	if backup.Items == nil {
		backup.Items = []BackupItem{}
	}

	// What widgets keep secret. They belong in the backup for the same reason
	// the Proxmox tokens do — the operator typed them in — and the backup's own
	// password is what protects them on their way out.
	if backup.WidgetSecrets, err = queryAll(ctx, h.DB, `SELECT item_id, name, value, origin FROM widget_secrets ORDER BY item_id, name`,
		func(rows *sql.Rows) (sec BackupWidgetSecret, err error) {
			err = rows.Scan(&sec.ItemID, &sec.Name, &sec.Value, &sec.Origin)
			return
		}); err != nil {
		return backup, fmt.Errorf("widget secrets: %w", err)
	}
	if backup.Mutes, err = queryAll(ctx, h.DB, `SELECT item_id, until FROM monitor_mutes ORDER BY item_id`,
		func(rows *sql.Rows) (m BackupMute, err error) {
			err = rows.Scan(&m.ItemID, &m.Until)
			return
		}); err != nil {
		return backup, fmt.Errorf("muted services: %w", err)
	}
	if err := addShares(ctx, h.DB, &backup); err != nil {
		return backup, fmt.Errorf("shared boards: %w", err)
	}

	// Stored icons. A backup without them restores a board whose icons only
	// come back if the machine can reach the internet, which defeats keeping
	// them locally in the first place.
	if backup.Icons, err = queryAll(ctx, h.DB, `SELECT hash, mime, data FROM icons ORDER BY hash`,
		func(rows *sql.Rows) (icon BackupIcon, err error) {
			var data []byte
			if err = rows.Scan(&icon.Hash, &icon.Mime, &data); err == nil {
				icon.Data = base64.StdEncoding.EncodeToString(data)
			}
			return
		}); err != nil {
		return backup, fmt.Errorf("icons: %w", err)
	}

	// Settings the operator would otherwise have to type again.
	type setting struct{ key, value string }
	settings, err := queryAll(ctx, h.DB, `SELECT key, value FROM system_settings`,
		func(rows *sql.Rows) (st setting, err error) {
			err = rows.Scan(&st.key, &st.value)
			return
		})
	if err != nil {
		return backup, fmt.Errorf("settings: %w", err)
	}
	for _, st := range settings {
		if _, wanted := backupSettingKeys[st.key]; !wanted {
			continue
		}
		if backup.Settings == nil {
			backup.Settings = map[string]string{}
		}
		backup.Settings[st.key] = st.value
	}

	// What each account configured for itself.
	userSettings, err := queryAll(ctx, h.DB, `SELECT u.username, s.key, s.value
		FROM user_settings s JOIN users u ON u.id = s.user_id ORDER BY u.id, s.key`,
		func(rows *sql.Rows) (us BackupUserSetting, err error) {
			err = rows.Scan(&us.Owner, &us.Key, &us.Value)
			return
		})
	if err != nil {
		return backup, fmt.Errorf("user settings: %w", err)
	}
	for _, us := range userSettings {
		if _, known := userSettingKeys[us.Key]; known {
			backup.UserSettings = append(backup.UserSettings, us)
		}
	}

	if backup.Access, err = queryAll(ctx, h.DB, `SELECT u.username, a.grants, a.label
		FROM user_access a JOIN users u ON u.id = a.user_id ORDER BY u.id`,
		func(rows *sql.Rows) (ba BackupAccess, err error) {
			err = rows.Scan(&ba.Owner, &ba.Grants, &ba.Label)
			return
		}); err != nil {
		return backup, fmt.Errorf("access: %w", err)
	}

	// Only a second step in force travels; one still being scanned does not.
	if backup.TwoFactor, err = queryAll(ctx, h.DB, `SELECT u.username, t.secret, t.last_step
		FROM user_totp t JOIN users u ON u.id = t.user_id WHERE t.enabled = 1 ORDER BY u.id`,
		func(rows *sql.Rows) (bt BackupTwoFactor, err error) {
			err = rows.Scan(&bt.Owner, &bt.Secret, &bt.LastStep)
			return
		}); err != nil {
		return backup, fmt.Errorf("two-factor: %w", err)
	}
	for i := range backup.TwoFactor {
		bt := &backup.TwoFactor[i]
		if bt.Recovery, err = queryAll(ctx, h.DB, `SELECT c.code_hash, c.used_at
			FROM user_recovery_codes c JOIN users u ON u.id = c.user_id WHERE u.username = ? ORDER BY c.id`,
			func(rows *sql.Rows) (rc BackupRecoveryCode, err error) {
				var used sql.NullInt64
				err = rows.Scan(&rc.Hash, &used)
				if used.Valid {
					rc.UsedAt = &used.Int64
				}
				return
			}, bt.Owner); err != nil {
			return backup, fmt.Errorf("recovery codes: %w", err)
		}
	}

	if backup.Passkeys, err = queryAll(ctx, h.DB, `SELECT u.username, p.credential_id, p.public_key, p.alg, p.sign_count,
			p.name, p.created_at, p.last_used_at
		FROM user_passkeys p JOIN users u ON u.id = p.user_id ORDER BY p.id`,
		func(rows *sql.Rows) (bp BackupPasskey, err error) {
			var used sql.NullInt64
			err = rows.Scan(&bp.Owner, &bp.CredentialID, &bp.PublicKey, &bp.Alg, &bp.SignCount, &bp.Name, &bp.CreatedAt, &used)
			if used.Valid {
				bp.LastUsedAt = &used.Int64
			}
			return
		}); err != nil {
		return backup, fmt.Errorf("passkeys: %w", err)
	}
	if backup.PasskeyHandles, err = queryAll(ctx, h.DB, `SELECT u.username, h.handle
		FROM user_passkey_handles h JOIN users u ON u.id = h.user_id ORDER BY u.id`,
		func(rows *sql.Rows) (bh BackupPasskeyHandle, err error) {
			err = rows.Scan(&bh.Owner, &bh.Handle)
			return
		}); err != nil {
		return backup, fmt.Errorf("passkey handles: %w", err)
	}
	if backup.Identities, err = queryAll(ctx, h.DB, `SELECT u.username, i.issuer, i.subject, i.email, i.linked_at, i.last_used_at
		FROM user_identities i JOIN users u ON u.id = i.user_id ORDER BY u.id`,
		func(rows *sql.Rows) (bi BackupIdentity, err error) {
			var used sql.NullInt64
			err = rows.Scan(&bi.Owner, &bi.Issuer, &bi.Subject, &bi.Email, &bi.LinkedAt, &used)
			if used.Valid {
				bi.LastUsedAt = &used.Int64
			}
			return
		}); err != nil {
		return backup, fmt.Errorf("sign-in links: %w", err)
	}
	return backup, nil
}

func (h *SystemHandler) serveBackup(w http.ResponseWriter, r *http.Request, password string) {
	// Only the first admin (by ID) may download the backup,
	// because it contains password hashes for all users.
	if !isAdminUser(h.DB, r) {
		http.Error(w, "auth.admin_only", http.StatusForbidden)
		return
	}

	backup, err := h.readBackup(r.Context())
	if err != nil {
		slog.Error("Failed to read the data for a backup", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	file, err := json.Marshal(backup)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	if password != "" {
		if file, err = sealBackup(file, password); err != nil {
			slog.Error("Failed to seal backup", "error", err)
			http.Error(w, "general.db_error", http.StatusInternalServerError)
			return
		}
	}
	// A backup that a restore would refuse is not handed out as if it would do.
	if len(file) > maxBackupBytes {
		slog.Error("Backup too large to be restored", "bytes", len(file), "limit", maxBackupBytes)
		http.Error(w, backupTooLarge, http.StatusRequestEntityTooLarge)
		return
	}

	name := fmt.Sprintf("lastboard-backup-%s.json", time.Now().Format("2006-01-02-1504"))
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=\"%s\"", name))
	w.Write(file)
}

// maxBackupBytes is the largest backup downloaded or restored.
var maxBackupBytes = middleware.MaxBackupBytes

const backupTooLarge = "backup.too_large"

// POST /api/system/restore
func (h *SystemHandler) RestoreBackup(w http.ResponseWriter, r *http.Request) {
	if !isAdminUser(h.DB, r) {
		http.Error(w, "error.forbidden", http.StatusForbidden)
		return
	}

	// The upload is held to what a download may be, plus the form around it, and
	// has the time a file that size takes on a slow link.
	middleware.AllowSlowUpload(w)
	r.Body = http.MaxBytesReader(w, r.Body, int64(maxBackupBytes)+1<<20)
	var overLimit *http.MaxBytesError
	if err := r.ParseMultipartForm(32 << 20); errors.As(err, &overLimit) {
		http.Error(w, backupTooLarge, http.StatusRequestEntityTooLarge)
		return
	}

	// A restore puts back every account, password, second step and passkey the
	// file names, so an open session is not enough: a stolen one could write
	// its own way in. The administrator's own password, before anything in the
	// file is read or written. (Reading the form receives the upload, within the
	// limit above. "password", below, is the one that opens a protected file.)
	account := r.FormValue("current_password")
	if account == "" {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if !confirmOwnPassword(w, r, h.DB, account, wrongCurrentPassword) {
		return
	}

	// Parse Upload
	file, _, err := r.FormFile("backup_file")
	if err != nil {
		http.Error(w, "error.invalid_file", http.StatusBadRequest)
		return
	}
	defer file.Close()

	raw, err := io.ReadAll(file)
	if err != nil {
		http.Error(w, "error.invalid_file", http.StatusBadRequest)
		return
	}
	if len(raw) > maxBackupBytes {
		http.Error(w, backupTooLarge, http.StatusRequestEntityTooLarge)
		return
	}
	if isSealedBackup(raw) {
		password := r.FormValue("password")
		if password == "" {
			http.Error(w, "backup.password_required", http.StatusBadRequest)
			return
		}
		plain, err := openBackup(raw, password)
		switch {
		case errors.Is(err, errBackupUnsupported):
			http.Error(w, "error.invalid_backup_format", http.StatusBadRequest)
			return
		case err != nil:
			http.Error(w, "backup.wrong_password", http.StatusUnauthorized)
			return
		}
		raw = plain
	}

	var backup BackupData
	if err := json.Unmarshal(raw, &backup); err != nil {
		http.Error(w, "error.invalid_backup_format", http.StatusBadRequest)
		return
	}

	// A newer Lastboard may have written things this one does not know, and
	// restoring would drop them without a word. It is refused, before anything
	// is touched, with a reason the screen shows: update first.
	if backupIsNewer(backup.Version, version.Current) {
		http.Error(w, "backup.newer_version", http.StatusBadRequest)
		return
	}

	if err := validateBackupUsers(backup); err != nil {
		writeRestoreError(w, err)
		return
	}

	tx, err := h.DB.Begin()
	if err != nil {
		slog.Error("Database error", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback()

	if err := clearExistingData(tx); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreUsers(tx, backup); err != nil {
		writeRestoreError(w, err)
		return
	}
	ownerMap, fallbackOwner, err := buildOwnerMap(tx, backup)
	if err != nil {
		writeRestoreError(w, err)
		return
	}
	dashMap, err := restoreDashboards(tx, backup, ownerMap, fallbackOwner)
	if err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreItems(tx, backup, ownerMap, fallbackOwner, dashMap); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreShares(tx, backup, ownerMap, dashMap); err != nil {
		slog.Error("Restore: failed to share the boards again", "error", err)
		writeRestoreError(w, &restoreError{http.StatusInternalServerError, "general.db_error"})
		return
	}
	if err := restoreIcons(tx, backup); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreSettings(tx, backup); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreUserSettings(tx, backup, ownerMap); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreAccess(tx, backup, ownerMap); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreTwoFactor(tx, backup, ownerMap); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restorePasskeys(tx, backup, ownerMap); err != nil {
		writeRestoreError(w, err)
		return
	}
	if err := restoreIdentities(tx, backup, ownerMap); err != nil {
		writeRestoreError(w, err)
		return
	}

	if err := tx.Commit(); err != nil {
		slog.Error("Commit failed", "error", err)
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}

	// A backup taken by an earlier version carries widget credentials inside the
	// widgets themselves.
	if _, err := MigrateWidgetSecrets(h.DB); err != nil {
		slog.Error("Moving widget credentials after a restore failed", "error", err)
	}
	// And one from before Docker hosts belonged to the account carries them in
	// its widgets.
	if _, err := MigrateDockerHosts(h.DB); err != nil {
		slog.Error("Moving restored Docker hosts to their accounts failed", "error", err)
	}
	// A backup from before 1.9.4 holds Docker, Monitoring and Proxmox widgets that
	// drew their name as a heading when they had no title. The name is a title now,
	// so the ones it brings back are given it, as an upgrade gives it to the ones
	// already here. A newer backup is left exactly as it was written: clearing a
	// title is a choice.
	if backupPredatesBorderTitles(backup.Version) {
		if _, err := database.GiveWidgetsTheirTitles(h.DB); err != nil {
			slog.Error("Giving restored widgets their titles failed", "error", err)
		}
	}
	// And one from before accounts had their own monitoring and Proxmox carries
	// them for the whole server.
	if err := MigrateUserSettings(h.DB); err != nil {
		slog.Error("Moving settings to the first administrator after a restore failed", "error", err)
	}
	// A backup from before the list of channels brings the single channel back in its older keys.
	if err := MigrateNotifyChannels(h.DB); err != nil {
		slog.Error("Writing the alert channels to each account's list after a restore failed", "error", err)
	}
	// One from before permissions has members with none: they come back with
	// what they could do then, as an upgrade gives it to the ones already here.
	if _, err := GiveMembersTheirAccess(h.DB); err != nil {
		slog.Error("Giving restored members their permissions failed", "error", err)
	}

	// Sessions end through the accounts themselves: restoreUsers gives each one
	// a new password generation, and the signing secret is left alone, so a
	// session opened after the restore is still good after a restart.

	// Instruct the browser to wipe all cached data (assets, cookies, localStorage).
	// This ensures the client starts fresh after a restore — without this, stale
	// session cookies and cached API responses cause the app to appear broken
	// until the user manually clears browser storage.
	w.Header().Set("Clear-Site-Data", `"cache", "cookies", "storage"`)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(map[string]string{"message": "notifier.restore_success"})
}

// restoreError carries an HTTP status and message through the restore steps so
// the handler can translate a failure into the exact same response as before.
type restoreError struct {
	status int
	msg    string
}

func (e *restoreError) Error() string { return e.msg }

func writeRestoreError(w http.ResponseWriter, err error) {
	var re *restoreError
	if errors.As(err, &re) {
		http.Error(w, re.msg, re.status)
		return
	}
	http.Error(w, "general.db_error", http.StatusInternalServerError)
}

// validateBackupUsers rejects backups whose users have a password hash this
// version cannot verify, or an unknown role, before any data is written. A
// backup from before the move to Argon2id carries bcrypt hashes and restores.
func validateBackupUsers(backup BackupData) error {
	admins := 0
	for _, u := range backup.Users {
		if !password.Recognised(u.Password) {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		role := strings.ToLower(u.Role)
		if role != "admin" && role != "user" {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if role == "admin" {
			admins++
		}
	}
	// Every backup carries the administrator who took it. A file without one is
	// not a backup this instance could be left running on.
	if admins == 0 {
		return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
	}
	return nil
}

// clearExistingData wipes items, dashboards and users in FK-safe order.
func clearExistingData(tx *sql.Tx) error {
	if _, err := tx.Exec("DELETE FROM items"); err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	if _, err := tx.Exec("DELETE FROM dashboards"); err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	if _, err := tx.Exec("DELETE FROM users"); err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	// The failures counted against an account go with it. The accounts come back
	// with new ids, and a count left behind would land on whoever gets that id.
	// The ones counted against an address stay: they are about who is asking.
	if _, err := tx.Exec(`DELETE FROM login_attempts WHERE ip LIKE ? OR ip LIKE ?`,
		accountKeyPrefix+"%", secondStepKeyPrefix+"%"); err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	if _, err := tx.Exec("DELETE FROM icons"); err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	return nil
}

// restoreSettings puts back the configuration a backup carries.
//
// Only the keys in backupSettingKeys are written, whatever else the file names:
// a restore must not be a way to set the session secret or any other row. A
// backup without settings — one taken before they travelled — leaves what is
// configured here alone.
func restoreUserSettings(tx *sql.Tx, backup BackupData, ownerMap map[string]int) error {
	for _, us := range backup.UserSettings {
		isJSON, known := userSettingKeys[us.Key]
		uid, owned := ownerMap[us.Owner]
		if !known || !owned {
			continue
		}
		if isJSON && !json.Valid([]byte(us.Value)) {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if _, err := tx.Exec(`INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?)
			ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`, uid, us.Key, us.Value); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

// restoreAccess writes back each account's permissions and label. The grants are
// read and written again through access, so a file that was edited by hand
// cannot store a level outside the scale or text the server would not read, and
// one from an older version gains what an upgrade would have given it.
func restoreAccess(tx *sql.Tx, backup BackupData, ownerMap map[string]int) error {
	for _, ba := range backup.Access {
		uid, owned := ownerMap[ba.Owner]
		if !owned {
			continue
		}
		if !json.Valid([]byte(ba.Grants)) {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if _, err := tx.Exec(`INSERT INTO user_access (user_id, grants, label) VALUES (?, ?, ?)
			ON CONFLICT (user_id) DO UPDATE SET grants = excluded.grants, label = excluded.label`,
			uid, access.Restored(ba.Grants), cleanLabel(ba.Label)); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

// restoreTwoFactor puts back each account's second step. A secret that is not
// one makes the file unusable rather than leaving an account that can never
// sign in again.
func restoreTwoFactor(tx *sql.Tx, backup BackupData, ownerMap map[string]int) error {
	now := time.Now().Unix()
	for _, bt := range backup.TwoFactor {
		uid, owned := ownerMap[bt.Owner]
		if !owned {
			continue
		}
		if secret, err := totp.DecodeSecret(bt.Secret); err != nil || len(secret) == 0 {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if _, err := tx.Exec(`INSERT INTO user_totp (user_id, secret, enabled, last_step, created_at) VALUES (?, ?, 1, ?, ?)
			ON CONFLICT (user_id) DO UPDATE SET secret = excluded.secret, enabled = 1, last_step = excluded.last_step`,
			uid, bt.Secret, bt.LastStep, now); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
		if _, err := tx.Exec(`DELETE FROM user_recovery_codes WHERE user_id = ?`, uid); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
		for _, rc := range bt.Recovery {
			if _, err := tx.Exec(`INSERT INTO user_recovery_codes (user_id, code_hash, used_at) VALUES (?, ?, ?)`,
				uid, rc.Hash, rc.UsedAt); err != nil {
				return &restoreError{http.StatusInternalServerError, "general.db_error"}
			}
		}
	}
	return nil
}

// restorePasskeys puts back each account's passkeys and the id its devices
// hold. A key that cannot be read makes the file unusable rather than leaving a
// passkey that would never sign in.
func restorePasskeys(tx *sql.Tx, backup BackupData, ownerMap map[string]int) error {
	for _, bh := range backup.PasskeyHandles {
		uid, owned := ownerMap[bh.Owner]
		if !owned || len(bh.Handle) == 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO user_passkey_handles (user_id, handle) VALUES (?, ?)
			ON CONFLICT (user_id) DO UPDATE SET handle = excluded.handle`, uid, bh.Handle); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	for _, bp := range backup.Passkeys {
		uid, owned := ownerMap[bp.Owner]
		if !owned {
			continue
		}
		if _, err := webauthn.ParsePublicKey(bp.PublicKey); err != nil || bp.CredentialID == "" {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if _, err := tx.Exec(`INSERT INTO user_passkeys
			(user_id, credential_id, public_key, alg, sign_count, name, created_at, last_used_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (credential_id) DO NOTHING`,
			uid, bp.CredentialID, bp.PublicKey, bp.Alg, bp.SignCount, bp.Name, bp.CreatedAt, bp.LastUsedAt); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

// restoreIdentities joins each account to the provider again.
func restoreIdentities(tx *sql.Tx, backup BackupData, ownerMap map[string]int) error {
	for _, bi := range backup.Identities {
		uid, owned := ownerMap[bi.Owner]
		if !owned {
			continue
		}
		if bi.Issuer == "" || bi.Subject == "" {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if _, err := tx.Exec(`INSERT OR IGNORE INTO user_identities (user_id, issuer, subject, email, linked_at, last_used_at)
			VALUES (?, ?, ?, ?, ?, ?)`, uid, bi.Issuer, bi.Subject, bi.Email, bi.LinkedAt, bi.LastUsedAt); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

func restoreSettings(tx *sql.Tx, backup BackupData) error {
	for key, isJSON := range backupSettingKeys {
		value, ok := backup.Settings[key]
		if !ok {
			continue
		}
		if isJSON && !json.Valid([]byte(value)) {
			return &restoreError{http.StatusBadRequest, "error.invalid_backup_format"}
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)`, key, value); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

// restoreIcons puts the stored images back under their own hashes.
//
// A backup taken before icons existed simply has none, and the restore is a
// no-op: its items carry whatever URL they had at the time.
func restoreIcons(tx *sql.Tx, backup BackupData) error {
	if len(backup.Icons) == 0 {
		return nil
	}

	stmt, err := tx.Prepare(`INSERT OR IGNORE INTO icons (hash, mime, data, size) VALUES (?, ?, ?, ?)`)
	if err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	defer stmt.Close()

	for _, ic := range backup.Icons {
		data, err := base64.StdEncoding.DecodeString(ic.Data)
		if err != nil {
			// One unreadable icon is a missing picture, not a failed restore.
			slog.Warn("Skipping unreadable icon in backup", "hash", ic.Hash)
			continue
		}
		if _, err := stmt.Exec(ic.Hash, ic.Mime, data, len(data)); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

// restoreUsers inserts all users from the backup with their preference columns.
func restoreUsers(tx *sql.Tx, backup BackupData) error {
	userStmt, err := tx.Prepare(`INSERT INTO users (username, password, role, theme, accent_color, language,
		grid_columns_pc, grid_columns_tablet, grid_columns_mobile, avatar_url, project_name, project_logo,
		beta_updates, unit_system, dashboard_background, widget_min_width, password_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	defer userStmt.Close()

	// Every restored account starts a new password generation. A session carries
	// the generation it was opened under, so none opened before the restore can
	// match an account that now has this one — which is what ends them all, the
	// ones minted before sessions carried an account id included.
	generation := time.Now().Unix()

	for _, u := range backup.Users {
		betaUpdates := false
		if u.BetaUpdates != nil {
			betaUpdates = *u.BetaUpdates
		}
		unitSystem := "metric"
		if u.UnitSystem != nil {
			unitSystem = *u.UnitSystem
		}
		dashBg := ""
		if u.DashboardBackground != nil && validBackground(*u.DashboardBackground) {
			dashBg = *u.DashboardBackground
		}
		widgetMinWidth := 140
		if u.WidgetMinWidth != nil {
			widgetMinWidth = *u.WidgetMinWidth
		}
		projectLogo := ""
		if u.ProjectLogo != nil {
			projectLogo = *u.ProjectLogo
		}

		// validateBackupUsers compares the role in lower case, so it is stored in
		// lower case: "Admin" passed the check and then matched no query for
		// role = 'admin', leaving nobody able to administer the instance.
		_, err := userStmt.Exec(u.Username, u.Password, strings.ToLower(u.Role), u.Theme, u.AccentColor, u.Language,
			u.GridColumnsPC, u.GridColumnsTablet, u.GridColumnsMobile, u.AvatarUrl, u.ProjectName, projectLogo,
			betaUpdates, unitSystem, dashBg, widgetMinWidth, generation)
		if err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	return nil
}

// buildOwnerMap maps each restored username to its new id, plus a fallback admin
// id for items/dashboards from old backups that have no owner field.
func buildOwnerMap(tx *sql.Tx, backup BackupData) (map[string]int, int, error) {
	ownerMap := make(map[string]int)
	for _, u := range backup.Users {
		var uid int
		if err := tx.QueryRow("SELECT id FROM users WHERE username = ?", u.Username).Scan(&uid); err == nil {
			ownerMap[u.Username] = uid
		}
	}
	var fallbackOwner int
	if err := tx.QueryRow("SELECT id FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").Scan(&fallbackOwner); err != nil {
		return nil, 0, &restoreError{http.StatusInternalServerError, "error.invalid_backup_format"}
	}
	return ownerMap, fallbackOwner, nil
}

// restoreDashboards inserts dashboards and returns an old to new dashboard id map.
func restoreDashboards(tx *sql.Tx, backup BackupData, ownerMap map[string]int, fallbackOwner int) (map[int]int64, error) {
	oldToNewDashID := make(map[int]int64)
	if len(backup.Dashboards) == 0 {
		return oldToNewDashID, nil
	}

	dashStmt, err := tx.Prepare(`INSERT INTO dashboards (user_id, name, position, is_default) VALUES (?, ?, ?, ?)`)
	if err != nil {
		return nil, &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	defer dashStmt.Close()

	for _, d := range backup.Dashboards {
		uid := ownerMap[d.Owner]
		if uid == 0 {
			uid = fallbackOwner
		}
		res, err := dashStmt.Exec(uid, d.Name, d.Position, d.IsDefault)
		if err != nil {
			return nil, &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
		if d.ID > 0 {
			newID, _ := res.LastInsertId()
			oldToNewDashID[d.ID] = newID
		}
	}
	return oldToNewDashID, nil
}

// restoreItems inserts items in two passes: first the items themselves (building
// an old to new id map), then the parent_id relationships using that map.
func restoreItems(tx *sql.Tx, backup BackupData, ownerMap map[string]int, fallbackOwner int, oldToNewDashID map[int]int64) error {
	itemStmt, err := tx.Prepare(`INSERT INTO items (user_id, dashboard_id, type, x, y, w, h, content, mobile_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	defer itemStmt.Close()

	// Pass 1: Insert all items without parent_id, build old_id to new_id map
	oldToNewID := make(map[int]int64)
	for _, i := range backup.Items {
		uid := ownerMap[i.Owner]
		if uid == 0 {
			uid = fallbackOwner
		}
		var newDashID interface{}
		if i.DashboardID != nil {
			if mapped, ok := oldToNewDashID[*i.DashboardID]; ok {
				newDashID = mapped
			}
		}
		res, err := itemStmt.Exec(uid, newDashID, i.Type, i.X, i.Y, i.W, i.H, i.Content, i.MobileOrder)
		if err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
		if i.ID > 0 {
			newID, _ := res.LastInsertId()
			oldToNewID[i.ID] = newID
		}
	}

	// Pass 2: Restore parent_id relationships using the old to new ID map
	for _, i := range backup.Items {
		if i.ParentID == nil || i.ID == 0 {
			continue
		}
		newParent, ok := oldToNewID[*i.ParentID]
		if !ok {
			continue
		}
		newID, ok := oldToNewID[i.ID]
		if !ok {
			continue
		}
		if _, err := tx.Exec("UPDATE items SET parent_id = ? WHERE id = ?", newParent, newID); err != nil {
			// A board with an item outside its section is not the one that was
			// backed up: the restore fails whole rather than half done.
			slog.Error("Restore: failed to put an item in its section", "item_id", newID, "error", err)
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}

	if err := restoreWidgetReferences(tx, backup, oldToNewID); err != nil {
		slog.Error("Restore: failed to point widgets at the restored items", "error", err)
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}

	// Pass 3: what widgets keep secret, onto the new ids. One whose widget is
	// not in the file has nowhere to go and is left out.
	for _, sec := range backup.WidgetSecrets {
		newID, ok := oldToNewID[sec.ItemID]
		if !ok || !secretName.MatchString(sec.Name) || sec.Value == "" || len(sec.Value) > maxSecretLen {
			continue
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO widget_secrets (item_id, name, value, origin) VALUES (?, ?, ?, ?)`,
			newID, sec.Name, sec.Value, sec.Origin); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	for _, m := range backup.Mutes {
		newID, ok := oldToNewID[m.ItemID]
		if !ok || m.Until < 0 {
			continue
		}
		if _, err := tx.Exec(`INSERT OR REPLACE INTO monitor_mutes (item_id, until) VALUES (?, ?)`, newID, m.Until); err != nil {
			return &restoreError{http.StatusInternalServerError, "general.db_error"}
		}
	}
	if err := restoreShareItems(tx, backup, ownerMap, oldToNewID); err != nil {
		slog.Error("Restore: failed to put back what is seen of the shared boards", "error", err)
		return &restoreError{http.StatusInternalServerError, "general.db_error"}
	}
	return nil
}

// restoreWidgetReferences points what widgets name by id at the restored items:
// the services a monitoring widget shows, and their order. One naming a service
// that is not in the file keeps naming none (as a negative number), since an
// empty selection means every service.
func restoreWidgetReferences(tx *sql.Tx, backup BackupData, oldToNewID map[int]int64) error {
	for _, i := range backup.Items {
		newID, ok := oldToNewID[i.ID]
		if !ok || i.Type != "widget" || i.Content == nil {
			continue
		}
		var content map[string]json.RawMessage
		var kind string
		if json.Unmarshal([]byte(*i.Content), &content) != nil ||
			json.Unmarshal(content["widgetId"], &kind) != nil || kind != "monitor" {
			continue
		}
		changed := false
		for _, key := range []string{"items", "itemOrder"} {
			var ids []int
			if json.Unmarshal(content[key], &ids) != nil || len(ids) == 0 {
				continue
			}
			for n, old := range ids {
				if to, found := oldToNewID[old]; found {
					ids[n] = int(to)
				} else {
					ids[n] = -abs(old)
				}
			}
			raw, err := json.Marshal(ids)
			if err != nil {
				return err
			}
			content[key], changed = raw, true
		}
		if !changed {
			continue
		}
		raw, err := json.Marshal(content)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE items SET content = ? WHERE id = ?`, string(raw), newID); err != nil {
			return err
		}
	}
	return nil
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// Helpers

type MemInfo struct {
	Total uint64
	Free  uint64
	Avail uint64
	Used  uint64
}

// readMemInfo reports HOST memory, by design: the telemetry widget is a
// host/server monitor for a self-hosted box, so it reads /proc directly rather
// than the container's cgroup limits. Inside Docker with a MemoryMax set, the
// numbers therefore reflect the host, not the container's cap — this is
// intentional, not a bug.
func readMemInfo() (MemInfo, error) {
	// Parse /proc/meminfo
	// MemTotal:       32768400 kB
	// MemAvailable:   22341200 kB
	// ...
	content, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return MemInfo{}, err
	}

	var m MemInfo
	lines := strings.Split(string(content), "\n")
	for _, line := range lines {
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		val := parseKB(fields[1])
		switch fields[0] {
		case "MemTotal:":
			m.Total = val
		case "MemFree:":
			m.Free = val
		case "MemAvailable:":
			m.Avail = val
		}
	}

	// Used = Total - Available (if available exists, else Free)
	if m.Avail > 0 {
		m.Used = m.Total - m.Avail
	} else {
		m.Used = m.Total - m.Free
	}
	return m, nil
}

// cpuTimes is how long the processor has been idle and how long it has run in
// all, in the kernel's ticks since the machine started.
func cpuTimes() (idle, total uint64, err error) {
	content, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, 0, err
	}
	lines := strings.Split(string(content), "\n")
	if len(lines) == 0 {
		return 0, 0, fmt.Errorf("empty stat")
	}
	fields := strings.Fields(lines[0])
	if len(fields) < 5 || fields[0] != "cpu" {
		return 0, 0, fmt.Errorf("bad stat format")
	}

	// user + nice + system + idle + iowait + irq + softirq + steal
	var sum uint64
	for _, v := range fields[1:] {
		n, _ := strconv.ParseUint(v, 10, 64)
		sum += n
	}
	idleVal, _ := strconv.ParseUint(fields[4], 10, 64)
	return idleVal, sum, nil
}

func calculateCPUUsage(interval time.Duration) (float64, error) {
	idle1, total1, err := cpuTimes()
	if err != nil {
		return 0, err
	}

	time.Sleep(interval)

	idle2, total2, err := cpuTimes()
	if err != nil {
		return 0, err
	}

	idleDelta := float64(idle2 - idle1)
	totalDelta := float64(total2 - total1)

	if totalDelta == 0 {
		return 0, nil
	}

	return 100.0 * (1.0 - idleDelta/totalDelta), nil
}

func readTemp() (float64, error) {
	// Scan /sys/class/thermal/ for all zones
	entries, err := os.ReadDir("/sys/class/thermal")
	if err != nil {
		return 0, err
	}

	var bestTemp float64 = 0
	found := false

	for _, entry := range entries {
		if !strings.HasPrefix(entry.Name(), "thermal_zone") {
			continue
		}

		path := "/sys/class/thermal/" + entry.Name()

		// 1. Read Type
		typeBytes, err := os.ReadFile(path + "/type")
		if err != nil {
			continue
		}
		sensorType := strings.TrimSpace(string(typeBytes))

		// 2. Read Temp
		tempBytes, err := os.ReadFile(path + "/temp")
		if err != nil {
			continue
		}
		tempRaw, err := strconv.ParseFloat(strings.TrimSpace(string(tempBytes)), 64)
		if err != nil {
			continue
		}

		tempC := tempRaw / 1000.0

		// Priority 1: Explicit CPU match (Return immediately)
		if sensorType == "x86_pkg_temp" || sensorType == "cpu-thermal" || sensorType == "k10temp" {
			return tempC, nil
		}

		// Priority 2: Highest non-excluded temp
		// Exclude: wifi, battery, wireless
		s := strings.ToLower(sensorType)
		if !strings.Contains(s, "wifi") &&
			!strings.Contains(s, "battery") &&
			!strings.Contains(s, "wireless") {
			found = true
			if tempC > bestTemp {
				bestTemp = tempC
			}
		}
	}

	// No sensor at all — a virtual machine has none, a container usually sees
	// none — is not a reading of zero degrees: the widget would draw "0 °C".
	if !found {
		return 0, errNoSensor
	}
	return bestTemp, nil
}

// errNoSensor is a machine with no temperature sensor to read.
var errNoSensor = errors.New("no temperature sensor")

func parseKB(s string) uint64 {
	s = strings.TrimSuffix(s, " kB")
	v, _ := strconv.ParseUint(s, 10, 64)
	return v * 1024
}

// backupIsNewer says whether a backup was taken by a later release than this
// one. Only major.minor.patch is read: a pre-release, or a development build
// stamped by git describe (v1.9.4-50-g0eaa05f), is the version it leads to or
// follows, not a newer one. A version that cannot be read is not newer — old
// backups are restored as they always were.
func backupIsNewer(backup, current string) bool {
	core := func(v string) ([3]int, bool) {
		var n [3]int
		c := strings.SplitN(strings.TrimPrefix(strings.TrimSpace(v), "v"), "-", 2)[0]
		if _, err := fmt.Sscanf(c, "%d.%d.%d", &n[0], &n[1], &n[2]); err != nil {
			return n, false
		}
		return n, true
	}
	b, okB := core(backup)
	c, okC := core(current)
	if !okB || !okC {
		return false
	}
	for i := range b {
		if b[i] != c[i] {
			return b[i] > c[i]
		}
	}
	return false
}

// backupPredatesBorderTitles says whether a backup was taken before widgets wore
// their name as a pill on the border (1.9.4). A version that cannot be read counts as
// older: the pass only fills in titles that are empty, so too much costs a widget
// the heading it always had, and too little costs it for good. A pre-release of
// 1.9.4 already has the pills, so it counts as new.
func backupPredatesBorderTitles(version string) bool {
	var major, minor, patch int
	core := strings.SplitN(strings.TrimPrefix(version, "v"), "-", 2)[0]
	if _, err := fmt.Sscanf(core, "%d.%d.%d", &major, &minor, &patch); err != nil {
		return true
	}
	if major != 1 {
		return major < 1
	}
	return minor < 9 || (minor == 9 && patch < 4)
}
