package api

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/version"
)

/* ---------------------------------------------------------------------------
 * Installing a verified binary in place of the running one
 *
 * Nothing the running server depends on is touched until the very last step,
 * so every failure before it leaves the installation exactly as it was:
 *
 *  1. The new binary is staged beside the running one. Same directory, so the
 *     final rename is atomic; and not in /tmp, which may forbid running files.
 *  2. It is made executable and run with -version. A binary that cannot start
 *     on this machine (another architecture, a damaged file) stops the update
 *     here, instead of being installed and failing at every restart after; so
 *     does one that is not newer than the version running.
 *  3. The database is copied beside itself with VACUUM INTO and the copy is
 *     opened and checked. A version that changes the schema leaves the old one
 *     able to come back. Named as the install script names its copies, so the
 *     two share one set: the newest three, however the updates were made.
 *  4. The running binary is kept as .old by a hard link, so it never leaves its
 *     place (a copy where links are not possible).
 *  5. The staged binary is renamed over it: atomic, there is no moment without
 *     a binary at that path.
 * ------------------------------------------------------------------------ */

// Shown when the update stopped before replacing anything.
const updateUnchanged = "notifier.update_unchanged"

// dbBackupsKept is how many copies taken before updates stay beside the database: the newest. Each one is as
// large as the database, and an instance that follows the betas would otherwise keep one per release.
const dbBackupsKept = 3

// installFailure is why the install step failed: the key the screen shows, and a detail.
type installFailure struct{ key, detail string }

// installBinary puts an extracted, verified binary in place of the running one (see above).
func (h *UpdateHandler) installBinary(extracted, currentExe string) *installFailure {
	staged := currentExe + ".new"
	_ = os.Remove(staged)
	if err := h.moveFile(extracted, staged); err != nil {
		slog.Error("Update failed: could not stage the new binary", "staged", staged, "error", err)
		return &installFailure{"notifier.update_install_failed", updateUnchanged}
	}
	discard := func() { _ = os.Remove(staged) }

	// Executable before anything else: a binary installed without the right to run would leave a service that
	// cannot start at its next restart.
	if err := os.Chmod(staged, 0o700); err != nil {
		discard()
		slog.Error("Update failed: could not make the new binary executable", "staged", staged, "error", err)
		return &installFailure{"notifier.update_install_failed", updateUnchanged}
	}
	offered, err := runsHere(staged)
	if err != nil {
		discard()
		slog.Error("Update failed: the new binary does not run on this machine", "error", err)
		return &installFailure{"notifier.update_binary_unusable", updateUnchanged}
	}
	// An older release is signed too, and installing it would bring back what has been fixed since. The binary says
	// which version it is, whatever the address it came from is called.
	if !compareVersions(offered, version.Current) {
		discard()
		slog.Warn("Update refused: not newer than the installed version", "offered", clip(offered, 80), "installed", version.Current)
		return &installFailure{"notifier.update_not_newer", updateUnchanged}
	}
	if h.DB != nil {
		if err := backupDatabase(h.DB); err != nil {
			discard()
			slog.Error("Update failed: could not copy the database before updating", "error", err)
			return &installFailure{"notifier.update_backup_failed", updateUnchanged}
		}
	}

	oldExe := currentExe + ".old"
	_ = os.Remove(oldExe)
	if err := os.Link(currentExe, oldExe); err != nil {
		if err := copyFile(currentExe, oldExe); err != nil {
			discard()
			slog.Error("Update failed: could not keep the current binary", "old_exe", oldExe, "error", err)
			return &installFailure{"notifier.update_install_failed", updateUnchanged}
		}
	}
	if err := os.Rename(staged, currentExe); err != nil {
		discard()
		slog.Error("Update failed: could not put the new binary in place", "current_exe", currentExe, "error", err)
		return &installFailure{"notifier.update_install_failed", updateUnchanged}
	}
	return nil
}

// runsHere runs a binary with -version, which prints the product's name and version and exits before it opens
// anything, and returns that version. Bounded, so a binary that hangs cannot hold the update.
func runsHere(binary string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, binary, "-version").Output()
	if err != nil {
		return "", fmt.Errorf("running it with -version: %w", err)
	}
	answer := strings.TrimSpace(string(out))
	named, ok := strings.CutPrefix(answer, "Lastboard ")
	if !ok {
		return "", fmt.Errorf("it answered %q to -version", clip(answer, 80))
	}
	return named, nil
}

// dbBackupPrefix names a copy of the database taken before an update, followed by the local date and time: the
// same name the install script gives its copies.
const dbBackupPrefix = ".backup-"

// backupDatabase copies the database beside itself and checks the copy opens whole. VACUUM INTO and not a copy of the file: the database is in WAL mode and in use, and the file alone does
// not hold what is still in the log.
func backupDatabase(db *sql.DB) error {
	var file string
	if err := db.QueryRow(`SELECT file FROM pragma_database_list WHERE name = 'main'`).Scan(&file); err != nil {
		return fmt.Errorf("finding the database file: %w", err)
	}
	if file == "" {
		return fmt.Errorf("the database has no file to copy beside")
	}
	started := time.Now()
	target := file + dbBackupPrefix + started.Format("20060102-150405")
	// Two updates within the same second share a name, and VACUUM INTO refuses a file that exists.
	_ = os.Remove(target)
	if _, err := db.Exec(`VACUUM INTO ?`, target); err != nil {
		_ = os.Remove(target)
		return fmt.Errorf("VACUUM INTO: %w", err)
	}
	copied := time.Now()
	if err := checkDatabaseCopy(target); err != nil {
		_ = os.Remove(target)
		return err
	}
	checked := time.Now()
	_ = os.Chmod(target, 0o600)
	pruneDatabaseCopies(file, dbBackupsKept)
	// How long each part took: on a large database on a slow disk this is the step that makes the window wait, and
	// which part weighs more decides whether the check can be made lighter.
	slog.Info("Update: database copied before updating", "copy", target,
		"copying", copied.Sub(started).Round(time.Millisecond), "checking", checked.Sub(copied).Round(time.Millisecond))
	return nil
}

// checkDatabaseCopy opens the copy on its own and asks SQLite whether it is whole.
//
// quick_check and not integrity_check. The copy was written a moment ago by VACUUM INTO, which builds it new from
// a consistent read, so what can damage it is a disk that failed while it was written, and that is damage to pages:
// quick_check reads every page and every record of every table and index and finds it (a page of zeros, a broken
// header, a value gone wrong, a file cut short; each tried against a copy). What it does not do is compare each
// index entry with its table row, and that comparison is most of the time integrity_check takes: measured on a
// database of 141 MB it was 15 of the 21 seconds the update window waited, and about four times what quick_check
// asks for. An index that disagrees with its table is repaired with REINDEX and loses no data, so it is not worth
// holding an update for.
func checkDatabaseCopy(path string) error {
	copyDB, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return fmt.Errorf("opening the copy: %w", err)
	}
	defer copyDB.Close()
	var result string
	if err := copyDB.QueryRow(`PRAGMA quick_check`).Scan(&result); err != nil {
		return fmt.Errorf("checking the copy: %w", err)
	}
	if result != "ok" {
		return fmt.Errorf("the copy is not whole: %s", clip(result, 120))
	}
	return nil
}

// pruneDatabaseCopies keeps the newest `keep` copies taken before updates, by this code or by the install script,
// and removes the rest (all of them on a reset). Only files named as copies are looked at.
func pruneDatabaseCopies(dbFile string, keep int) {
	matches, err := filepath.Glob(dbFile + dbBackupPrefix + "*")
	if err != nil {
		return
	}
	type dbCopy struct {
		path string
		at   time.Time
	}
	var found []dbCopy
	for _, m := range matches {
		// A log kept beside a copy is part of that copy.
		if base, ok := logOf(m); ok && slices.Contains(matches, base) {
			continue
		}
		if info, err := os.Lstat(m); err == nil && info.Mode().IsRegular() {
			found = append(found, dbCopy{m, info.ModTime()})
		}
	}
	sort.Slice(found, func(i, j int) bool { return found[i].at.After(found[j].at) })
	for _, f := range found[min(keep, len(found)):] {
		for _, path := range []string{f.path, f.path + "-wal", f.path + "-shm"} {
			if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
				slog.Warn("Could not remove a copy of the database", "copy", path, "error", err)
			}
		}
	}
}

// logOf says which database a file SQLite keeps beside one belongs to.
func logOf(path string) (string, bool) {
	if base, ok := strings.CutSuffix(path, "-wal"); ok {
		return base, true
	}
	return strings.CutSuffix(path, "-shm")
}

// copyFile copies src to dst with its permissions, and makes sure the bytes are on disk.
func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, info.Mode().Perm())
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		_ = os.Remove(dst)
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		_ = os.Remove(dst)
		return err
	}
	return out.Close()
}
