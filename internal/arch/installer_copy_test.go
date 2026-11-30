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
// copy is what somebody goes back to. These run its functions with bash, against
// stand-ins for systemctl, runuser and chown: nothing here touches a service or
// a file outside the test's own directory.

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
	// runuser marks what it runs, and the programs that change files note any
	// call made on the data directory without that mark.
	r.script("runuser", `[ "$1 $2 $3" = "-u lastboard --" ] || exit 99
shift 3
AS_SERVICE=yes exec "$@"`)
	for name, run := range map[string]string{
		"chown": `true`,
		"cp": `case "$1" in *-wal) [ "${WAL_COPY_FAILS:-no}" != yes ] || exit 1 ;; esac
exec /bin/cp "$@"`,
		"mv": `exec /bin/mv "$@"`,
		"rm": `exec /bin/rm "$@"`,
	} {
		r.script(name, `if [ "${AS_SERVICE:-no}" != yes ]; then
  for a in "$@"; do case "$a" in "$DATA_DIR"/*) echo "`+name+` $*" >> "$AS_ROOT" ;; esac; done
fi
`+run)
	}
	t.Cleanup(func() {
		if b, _ := os.ReadFile(filepath.Join(r.bin, "as-root")); len(b) > 0 {
			t.Errorf("done as root in the service's data directory:\n%s", b)
		}
	})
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

// function is one of the script's, as it is written there.
func function(t *testing.T, name string) string {
	t.Helper()
	f := regexp.MustCompile(`(?ms)^` + name + `\(\) \{.*?^\}`).FindString(readRepo(t, "install.sh"))
	if f == "" {
		t.Fatalf("install.sh has no %s function, so this test is reading nothing", name)
	}
	return f
}

// run calls one of the script's functions as the script does.
func (r *installerRun) run(name, call string) (ok bool, output string) {
	r.t.Helper()
	source := "set -e\nsuccess_msg() { echo \"$1\"; }\nstatus_msg() { echo \"$1\"; }\n" +
		function(r.t, "as_service") + "\n" + function(r.t, name) + "\n" + call
	cmd := exec.Command("bash", "-c", source)
	cmd.Dir = r.bin
	// Piped into bash, as the documented command runs it, the standard input
	// is the script itself.
	cmd.Stdin = strings.NewReader("the rest of the script")
	cmd.Env = append([]string{
		"PATH=" + r.bin + ":/usr/bin:/bin",
		"CALLS=" + filepath.Join(r.bin, "calls"),
		"AS_ROOT=" + filepath.Join(r.bin, "as-root"),
		"DATA_DIR=" + r.data,
		"SERVICE_FILE=" + filepath.Join(r.bin, "lastboard.service"),
		"BINARY_NAME=lastboard",
	}, r.env...)
	out, err := cmd.CombinedOutput()
	return err == nil, string(out)
}

// copyDatabase runs the copy, with the service installed unless a test says
// otherwise.
func (r *installerRun) copyDatabase(installed bool) (ok bool, output string) {
	r.t.Helper()
	if installed {
		if err := os.WriteFile(filepath.Join(r.bin, "lastboard.service"), nil, 0o644); err != nil {
			r.t.Fatal(err)
		}
	}
	return r.run("copy_database", "copy_database")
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

// A file name can hold a line break, so what the listing of old copies yields is
// not only paths in the data directory. Whatever it yields is removed as the
// service account, and one it may not remove does not stop the upgrade.
func TestAnOddNameAmongTheCopiesDoesNotStopTheInstaller(t *testing.T) {
	r := newInstallerRun(t)
	r.write("lastboard.db", "main", 0)
	for i, name := range []string{"c", "b", "a"} {
		r.write("lastboard.db.backup-"+name, name, time.Duration(i+1)*time.Hour)
	}
	r.write("lastboard.db.backup-0\nnot-there", "odd", 100*time.Hour)
	r.script("rm", `echo "${AS_SERVICE:-no} $*" >> "$CALLS"
case "$*" in *"-f not-there"*) exit 1 ;; esac
exec /bin/rm "$@"`)

	ok, out := r.copyDatabase(true)

	if !ok {
		t.Errorf("the installer stopped:\n%s", out)
	}
	if calls := r.calls(); !strings.Contains(calls, "yes -f not-there") || strings.Contains(calls, "no -f") {
		t.Errorf("what the listing yields has to be removed as the service account:\n%s", calls)
	}
}

// The binary already installed is the service account's to rewrite, so asking it
// its version runs a program of that account's choosing: as that account, and
// without the terminal of whoever is installing.
func TestTheInstalledBinaryIsAskedItsVersionAsTheServiceAccount(t *testing.T) {
	r := newInstallerRun(t)
	install := t.TempDir()
	seen := filepath.Join(r.bin, "seen")
	program := "#!/bin/sh\n" + `read -r _ _ _ _ _ session _ < /proc/$$/stat
echo "${AS_SERVICE:-no} $([ "$session" = "$PARENT_SESSION" ] && echo same-session || echo own-session) stdin=$(readlink /proc/$$/fd/0)" > "$SEEN"
echo "Lastboard v1.2.3"
`
	if err := os.WriteFile(filepath.Join(install, "lastboard"), []byte(program), 0o755); err != nil {
		t.Fatal(err)
	}
	r.env = []string{"INSTALL_DIR=" + install, "SEEN=" + seen}

	ok, out := r.run("installed_version",
		`read -r _ _ _ _ _ s _ < /proc/$$/stat; export PARENT_SESSION=$s; echo "[$(installed_version)]"`)

	if !ok || !strings.Contains(out, "[v1.2.3]") {
		t.Fatalf("ok=%v: %q", ok, out)
	}
	if got, _ := os.ReadFile(seen); strings.TrimSpace(string(got)) != "yes own-session stdin=/dev/null" {
		t.Errorf("it ran as %q", got)
	}
}

// Where the binary goes is in a folder the service account writes to: a link
// left there is replaced, never followed, and nothing in that folder is handed
// to anybody after the move.
func TestTheNewBinaryDoesNotFollowALinkLeftInItsPlace(t *testing.T) {
	r := newInstallerRun(t)
	install, elsewhere, links := t.TempDir(), t.TempDir(), t.TempDir()
	target := filepath.Join(install, "lastboard")
	if err := os.Symlink(elsewhere, target); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(r.bin, "downloaded"), []byte("new"), 0o755); err != nil {
		t.Fatal(err)
	}
	r.script("chown", `echo "chown $*" >> "$CALLS"`)
	r.env = []string{"INSTALL_DIR=" + install, "BIN_DIR=" + links}

	ok, out := r.run("install_binary", "install_binary downloaded")

	if !ok {
		t.Fatalf("it failed:\n%s", out)
	}
	if dropped, _ := os.ReadDir(elsewhere); len(dropped) != 0 {
		t.Errorf("written into the folder the link pointed at: %v", dropped)
	}
	info, err := os.Lstat(target)
	if err != nil || !info.Mode().IsRegular() {
		t.Errorf("the installed binary is not the new file: %v %v", info, err)
	}
	if got := strings.TrimSpace(r.calls()); got != "chown -h lastboard:lastboard downloaded" {
		t.Errorf("ownership: %q", got)
	}
	if to, _ := os.Readlink(filepath.Join(links, "lastboard")); to != target {
		t.Errorf("the command points at %q", to)
	}
}

func TestTheLegacyDatabaseIsRenamedAsTheServiceAccount(t *testing.T) {
	r := newInstallerRun(t)
	r.write("dashboard.db", "old", 0)

	if ok, out := r.run("rename_legacy_database", "rename_legacy_database"); !ok {
		t.Fatalf("it failed:\n%s", out)
	}
	wantCopies(t, r.copies(), map[string]string{}, "")
	if b, _ := os.ReadFile(filepath.Join(r.data, "lastboard.db")); string(b) != "old" {
		t.Errorf("lastboard.db = %q", b)
	}

	// With a database already there, the old one is left alone.
	r.write("dashboard.db", "older", 0)
	if ok, out := r.run("rename_legacy_database", "rename_legacy_database"); !ok {
		t.Fatalf("it failed:\n%s", out)
	}
	if b, _ := os.ReadFile(filepath.Join(r.data, "lastboard.db")); string(b) != "old" {
		t.Errorf("lastboard.db was overwritten: %q", b)
	}
}

// What is downloaded is checked and then run as root. In the folder the
// installer was started from, whoever else can write there could change it in
// between, and files with those names would be overwritten. So it works in a
// folder of its own, which only root can write to. Beside the installation and
// not in /tmp, which some servers mount so that nothing on it can be run.
func TestTheInstallerWorksInAFolderOfItsOwn(t *testing.T) {
	for name, then := range map[string]string{"finished": "true", "failed half way": "false"} {
		t.Run(name, func(t *testing.T) {
			r := newInstallerRun(t)
			parent := t.TempDir()
			r.env = []string{"INSTALL_DIR=" + filepath.Join(parent, "lastboard"), "TMPDIR=" + t.TempDir()}

			ok, out := r.run("enter_work_dir", `from=$PWD
enter_work_dir
echo "in=[$PWD] mode=[$(stat -c %a .)] left=[$from]"
printf '#!/bin/sh\necho it runs\n' > downloaded; chmod +x downloaded; ./downloaded
`+then)

			if ok != (then == "true") {
				t.Fatalf("ok=%v: %s", ok, out)
			}
			m := regexp.MustCompile(`in=\[(.*)\] mode=\[(.*)\] left=\[(.*)\]`).FindStringSubmatch(out)
			if m == nil || !strings.Contains(out, "it runs") {
				t.Fatalf("output: %s", out)
			}
			if filepath.Dir(m[1]) != parent || m[1] == m[3] || !strings.HasPrefix(filepath.Base(m[1]), "lastboard.install-") {
				t.Errorf("it works in %q, from %q", m[1], m[3])
			}
			if m[2] != "700" {
				t.Errorf("its mode is %s", m[2])
			}
			if left, _ := os.ReadDir(parent); len(left) != 0 {
				t.Errorf("left behind: %v", left)
			}
		})
	}
}

// If that folder cannot be made, nothing is downloaded where the script stands.
func TestTheInstallerStopsWithoutAFolderOfItsOwn(t *testing.T) {
	r := newInstallerRun(t)
	r.env = []string{"INSTALL_DIR=" + filepath.Join(r.bin, "no-such-folder", "lastboard")}

	ok, out := r.run("enter_work_dir", "enter_work_dir\necho went on")

	if ok || strings.Contains(out, "went on") {
		t.Errorf("ok=%v: %s", ok, out)
	}
}

func TestTheInstallerDownloadsOnlyOnceItIsInThatFolder(t *testing.T) {
	script := readRepo(t, "install.sh")
	enter := strings.Index(script, "\nenter_work_dir\n")
	download := strings.Index(script, "curl -fL -s -o ")
	if enter < 0 || download < enter {
		t.Fatal("install.sh downloads before it is in a folder of its own")
	}
	if regexp.MustCompile(`(?m)^\s*cd `).MatchString(script[enter:]) {
		t.Error("install.sh leaves its own folder after entering it")
	}
}
