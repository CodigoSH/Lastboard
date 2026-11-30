package arch

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"
)

// The install script copies the database before it swaps the binary, and that
// copy is what somebody goes back to. These run its copy_database function with
// bash, against stand-ins for systemctl and chown: nothing here touches a
// service or a file outside the test's own directory.

type installerRun struct {
	t    *testing.T
	data string
	bin  string
	env  []string
}

func newInstallerRun(t *testing.T) *installerRun {
	t.Helper()
	r := &installerRun{t: t, data: t.TempDir(), bin: t.TempDir()}
	r.script("systemctl", `echo "$@" >> "$CALLS"
case "$1" in
  is-active) [ "${SERVICE_ACTIVE:-no}" = yes ] ;;
  stop) [ "${STOP_FAILS:-no}" != yes ] ;;
  *) true ;;
esac`)
	r.script("chown", `true`)
	r.script("cp", `case "$1" in *-wal) [ "${WAL_COPY_FAILS:-no}" != yes ] || exit 1 ;; esac
exec /bin/cp "$@"`)
	return r
}

func (r *installerRun) script(name, body string) {
	r.t.Helper()
	if err := os.WriteFile(filepath.Join(r.bin, name), []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		r.t.Fatal(err)
	}
}

func (r *installerRun) write(name, content string, age time.Duration) {
	r.t.Helper()
	p := filepath.Join(r.data, name)
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		r.t.Fatal(err)
	}
	at := time.Now().Add(-age)
	if err := os.Chtimes(p, at, at); err != nil {
		r.t.Fatal(err)
	}
}

// copyDatabase runs the function as the script does, with the service installed
// unless a test says otherwise.
func (r *installerRun) copyDatabase(installed bool) (ok bool, output string) {
	r.t.Helper()
	function := regexp.MustCompile(`(?ms)^copy_database\(\) \{.*?^\}`).FindString(readRepo(r.t, "install.sh"))
	if function == "" {
		r.t.Fatal("install.sh has no copy_database function, so this test is reading nothing")
	}
	service := filepath.Join(r.bin, "lastboard.service")
	if installed {
		if err := os.WriteFile(service, nil, 0o644); err != nil {
			r.t.Fatal(err)
		}
	}
	cmd := exec.Command("bash", "-c", "set -e\nsuccess_msg() { echo \"$1\"; }\n"+function+"\ncopy_database")
	cmd.Env = append([]string{
		"PATH=" + r.bin + ":/usr/bin:/bin",
		"CALLS=" + filepath.Join(r.bin, "calls"),
		"DATA_DIR=" + r.data,
		"SERVICE_FILE=" + service,
		"BINARY_NAME=lastboard",
	}, r.env...)
	out, err := cmd.CombinedOutput()
	return err == nil, string(out)
}

// copies is what the data directory holds besides the database and its log, with
// the new copy's date written as NEW.
func (r *installerRun) copies() map[string]string {
	r.t.Helper()
	entries, err := os.ReadDir(r.data)
	if err != nil {
		r.t.Fatal(err)
	}
	today := regexp.MustCompile(`backup-` + time.Now().Format("2006") + `\d{4}-\d{6}`)
	found := map[string]string{}
	for _, e := range entries {
		if e.Name() == "lastboard.db" || e.Name() == "lastboard.db-wal" {
			continue
		}
		b, err := os.ReadFile(filepath.Join(r.data, e.Name()))
		if err != nil {
			r.t.Fatal(err)
		}
		found[today.ReplaceAllString(e.Name(), "backup-NEW")] = string(b)
	}
	return found
}

func (r *installerRun) calls() string {
	b, _ := os.ReadFile(filepath.Join(r.bin, "calls"))
	return string(b)
}

func wantCopies(t *testing.T, got, want map[string]string, output string) {
	t.Helper()
	same := len(got) == len(want)
	for name, content := range want {
		if c, ok := got[name]; !ok || c != content {
			same = false
		}
	}
	if !same {
		t.Errorf("copies: %v\nwant: %v\n%s", got, want, output)
	}
}

// After a stop that was not clean, what was written last is only in the log
// beside the database; measured, the file alone did not even have the tables.
func TestTheInstallersCopyKeepsWhatIsStillInTheLog(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)
	r.write("lastboard.db-wal", "last writes", 0)

	ok, out := r.copyDatabase(true)

	if !ok {
		t.Fatalf("the copy failed:\n%s", out)
	}
	wantCopies(t, r.copies(), map[string]string{
		"lastboard.db.backup-NEW":     "main",
		"lastboard.db.backup-NEW-wal": "last writes",
	}, out)
}

func TestTheInstallerDoesNotCopyADatabaseItCouldNotStop(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)
	r.env = []string{"SERVICE_ACTIVE=yes", "STOP_FAILS=yes"}

	ok, out := r.copyDatabase(true)

	if ok {
		t.Errorf("it went on with the service still running:\n%s", out)
	}
	wantCopies(t, r.copies(), map[string]string{}, out)
	if !strings.Contains(r.calls(), "start lastboard") {
		t.Errorf("a service that was running was not started again:\n%s", r.calls())
	}
}

// A service waiting to be restarted is not "active", and would start half way
// through the copy unless it is stopped too.
func TestTheInstallerStopsAServiceThatIsNotActiveYet(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)

	ok, out := r.copyDatabase(true)

	if !ok || !strings.Contains(r.calls(), "stop lastboard") {
		t.Errorf("ok=%v, calls:\n%s%s", ok, r.calls(), out)
	}
}

// Uninstalled without --purge, the data stays and there is no service to stop.
func TestTheInstallerCopiesADatabaseLeftWithoutAService(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)
	r.env = []string{"STOP_FAILS=yes"}

	ok, out := r.copyDatabase(false)

	if !ok {
		t.Fatalf("the copy failed:\n%s", out)
	}
	wantCopies(t, r.copies(), map[string]string{"lastboard.db.backup-NEW": "main"}, out)
}

func TestACopyTheInstallerCouldNotFinishIsNotLeftBehind(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)
	r.write("lastboard.db-wal", "last writes", 0)
	r.env = []string{"SERVICE_ACTIVE=yes", "WAL_COPY_FAILS=yes"}

	ok, out := r.copyDatabase(true)

	if ok {
		t.Errorf("it went on with half a copy:\n%s", out)
	}
	wantCopies(t, r.copies(), map[string]string{}, out)
	if !strings.Contains(r.calls(), "start lastboard") {
		t.Errorf("a service that was running was not started again:\n%s", r.calls())
	}
}

// Three copies are three databases, each with its log: a log is not a copy of its own.
func TestTheInstallerKeepsThreeCopiesEachWithItsLog(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)
	for i, name := range []string{"c", "b", "a"} { // c is the newest of the old ones
		age := time.Duration(i+1) * time.Hour
		r.write("lastboard.db.backup-"+name, name, age)
		r.write("lastboard.db.backup-"+name+"-wal", name+" log", age)
	}

	ok, out := r.copyDatabase(true)

	if !ok {
		t.Fatalf("the copy failed:\n%s", out)
	}
	wantCopies(t, r.copies(), map[string]string{
		"lastboard.db.backup-NEW":   "main",
		"lastboard.db.backup-c":     "c",
		"lastboard.db.backup-c-wal": "c log",
		"lastboard.db.backup-b":     "b",
		"lastboard.db.backup-b-wal": "b log",
	}, out)
}
