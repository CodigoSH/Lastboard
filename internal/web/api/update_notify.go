package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/core/alerttext"
	"git.codigosh.com/CodigoSH/Lastboard/internal/version"
)

/* ---------------------------------------------------------------------------
 * Telling the administrator that a new version is out
 *
 * Only the administrator can update the server, so only their channels are asked, and only those that chose to
 * carry updates (none does until someone says so). It is the rule of every alert: what is kept is what each
 * channel has been told, and only a channel that took a version counts as told of it. One that failed is tried
 * again at the next check, and one that starts listening later, or is pointed somewhere else, is told of the
 * version that is waiting, which is what it asked for.
 *
 * The administrator's own choice of channel decides what is looked for: a pre-release is told only to an
 * account that receives them.
 * ------------------------------------------------------------------------ */

// keyUpdateNotified is the setting that holds, for each channel by its id, the last release it was told about
// and where it was sent. An earlier version held one release for all of them (see migrateUpdateNotice).
const keyUpdateNotified = "update_notified"

// toldRelease is the release a channel was told about, and its destination then (see destOf).
type toldRelease struct {
	Version string `json:"version"`
	Dest    string `json:"dest"`
}

// toldReleases reads what each channel was told. A setting that cannot be read is an error and not "nothing",
// which would tell every channel again.
func toldReleases(store *UserSettings, admin int) (map[string]toldRelease, error) {
	out := map[string]toldRelease{}
	raw, found, err := store.Lookup(admin, keyUpdateNotified)
	if err != nil || !found {
		return out, err
	}
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		return nil, fmt.Errorf("what each channel was told of a release: %w", err)
	}
	return out, nil
}

// migrateUpdateNotice turns the one release an earlier version kept into one for each channel that carries
// updates now: they were told, and a channel that starts carrying them after this is not taken to have been.
// It does nothing once the setting holds what each channel was told.
func migrateUpdateNotice(store *UserSettings, admin int) error {
	raw, found, err := store.Lookup(admin, keyUpdateNotified)
	if err != nil || !found || raw == "" || strings.HasPrefix(raw, "{") {
		return err
	}
	told := map[string]toldRelease{}
	for _, ch := range channelsOf(store, admin) {
		if ch.takesUpdates() {
			told[ch.ID] = toldRelease{Version: raw, Dest: destOf(notifyConfig{Type: ch.Type, URL: ch.URL})}
		}
	}
	blob, err := json.Marshal(told)
	if err != nil {
		return err
	}
	return store.Set(admin, keyUpdateNotified, string(blob))
}

// updateNoticeMu lets one look for a notice run at a time in the process: the hourly check and the one a channel
// switched on asks for would otherwise both find the same release untold and send it twice.
var updateNoticeMu sync.Mutex

// NotifyNow looks for a release the administrator has not been told about and tells them, at once. It is what a
// channel that has just been switched on for updates asks for, so that the version that is waiting is not left to
// the next hourly look.
func (h *UpdateHandler) NotifyNow() {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	h.notifyUpdate(ctx)
}

// notifyUpdateTo sends the notice of a new version to each channel of the administrator that carries updates and
// has not taken it, noting in told those that do. It returns how many took it. cfg is what every channel shares
// (the language, the catalog, the means of telling browsers); each channel adds its own address.
func notifyUpdateTo(ctx context.Context, db *sql.DB, store *UserSettings, admin int, common notifyConfig, latest string,
	told map[string]toldRelease) (sent, tried int) {
	notice := common.updateNotice(latest, version.Current)
	for _, ch := range channelsOf(store, admin) {
		if !ch.takesUpdates() {
			continue
		}
		cfg := common
		cfg.Enabled, cfg.Type, cfg.URL, cfg.Token, cfg.Channel = true, ch.Type, ch.URL, ch.Token, ch.ID
		if !cfg.active() || told[ch.ID] == (toldRelease{Version: latest, Dest: destOf(cfg)}) {
			continue
		}
		tried++
		err := sendNotice(ctx, cfg, notice)
		recordChannelResult(store, admin, ch.ID, err)
		if err != nil {
			slog.Warn("update notice: a channel did not take it", "channel", ch.ID, "type", ch.Type, "reason", failureReason(err))
			continue
		}
		told[ch.ID] = toldRelease{Version: latest, Dest: destOf(cfg)}
		sent++
	}
	return sent, tried
}

// notifyUpdate looks for a new release and tells it to each channel of the administrator that carries updates and
// has not heard of it. It is called by the periodic checks and does nothing when there is nothing new, nobody to
// tell, or every channel already took it.
func (h *UpdateHandler) notifyUpdate(ctx context.Context) {
	updateNoticeMu.Lock()
	defer updateNoticeMu.Unlock()
	var admin int
	var beta bool
	if err := h.DB.QueryRow(`SELECT id, COALESCE(beta_updates, 0) FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1`).Scan(&admin, &beta); err != nil {
		return
	}
	store := NewUserSettings(h.DB)
	hasListener := false
	for _, ch := range channelsOf(store, admin) {
		if ch.takesUpdates() {
			hasListener = true
			break
		}
	}
	if !hasListener {
		return
	}

	fetch := h.fetchLatestRelease
	if h.latest != nil {
		fetch = h.latest
	}
	latest, _, err := fetch(beta)
	if err != nil || latest == "" || !compareVersions(latest, version.Current) {
		return
	}
	told, err := toldReleases(store, admin)
	if err != nil {
		slog.Error("update notice: reading what was told", "error", err)
		return
	}

	common := notifyConfig{
		UserID:  admin,
		Push:    h.Push,
		Lang:    userLanguage(h.DB, admin),
		Catalog: h.Texts,
		Texts:   alerttext.Templates{},
	}
	sent, tried := notifyUpdateTo(ctx, h.DB, store, admin, common, latest, told)
	if sent > 0 {
		blob, err := json.Marshal(told)
		if err == nil {
			err = store.Set(admin, keyUpdateNotified, string(blob))
		}
		if err != nil {
			slog.Warn("update notice: could not note the release as told", "error", err)
		}
		slog.Info("update notice sent", "version", latest, "channels", sent, "tried", tried)
	}
}
