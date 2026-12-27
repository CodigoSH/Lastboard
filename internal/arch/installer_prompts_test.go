package arch

import (
	"os/exec"
	"strings"
	"testing"
)

// With no terminal to answer on, the installer keeps its defaults and goes on.
// /dev/tty can exist as a file and still not open: a container run without a
// terminal, a job started by cron or CI. The questions used to be asked on the
// strength of the file alone, and the first read ended the whole install.
func TestTheInstallerKeepsItsDefaultsWhenThereIsNoTerminalToAskOn(t *testing.T) {
	script := readRepo(t, "install.sh")
	start := strings.Index(script, "RELEASE_CHANNEL=\"stable\"\n")
	end := strings.Index(script, "echo \"\" # Spacer")
	if start < 0 || end < start {
		t.Fatal("install.sh no longer has the section that asks its questions, so this test reads nothing")
	}
	section := script[start:end]
	if !strings.Contains(section, "/dev/tty") {
		t.Fatal("the section asks nothing on the terminal, so this test reads nothing")
	}
	// setsid leaves the process with no controlling terminal, as a container
	// without one does; set -e is on, as in the script.
	source := "set -e\nIS_UPDATE=false\nPORT=8080\nTRUST_PROXY=false\nTRUST_PROXY_HOPS=1\n" + section +
		"\necho \"channel=$RELEASE_CHANNEL port=$PORT proxy=$TRUST_PROXY\""
	cmd := exec.Command("setsid", "-w", "bash", "-c", source)
	cmd.Stdin = strings.NewReader("")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("the installer stopped with no terminal: %v\n%s", err, out)
	}
	if !strings.Contains(string(out), "channel=stable port=8080 proxy=false") {
		t.Errorf("defaults were not kept:\n%s", out)
	}
}

// questions runs the section that asks, with nobody to answer, and says what it
// settled on.
func questions(t *testing.T, installed string) string {
	t.Helper()
	script := readRepo(t, "install.sh")
	start, end := strings.Index(script, "RELEASE_CHANNEL=\"stable\"\n"), strings.Index(script, "echo \"\" # Spacer")
	if start < 0 || end < start {
		t.Fatal("install.sh no longer has the section that asks its questions, so this test reads nothing")
	}
	source := "set -e\nIS_UPDATE=true\nPORT=8080\nTRUST_PROXY=false\nTRUST_PROXY_HOPS=1\nINSTALLED_VERSION=" + installed + "\n" +
		script[start:end] + "\necho \"$RELEASE_CHANNEL $CHANNEL_CHOSEN\""
	cmd := exec.Command("setsid", "-w", "bash", "-c", source)
	cmd.Stdin = strings.NewReader("")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("%v\n%s", err, out)
	}
	return strings.TrimSpace(string(out))
}

// An update with nobody to answer goes on with the channel already followed: a
// beta was replaced by the stable before it, with a database of the newer one.
func TestAnUpdateKeepsTheChannelItFollows(t *testing.T) {
	for installed, want := range map[string]string{
		"v2.0.0-Beta.04": "beta no",
		"v1.12.2":        "stable no",
		"":               "stable no",
	} {
		if got := questions(t, installed); got != want {
			t.Errorf("with %q installed: %q, want %q", installed, got, want)
		}
	}
}

func TestTheNewestVersionIsNotTheLastPublished(t *testing.T) {
	for list, want := range map[string]string{
		"v1.12.3 v2.0.0-Beta.04 v1.12.2":       "v2.0.0-Beta.04",
		"v2.0.0-Beta.09 v2.0.0-Beta.10":        "v2.0.0-Beta.10",
		"v2.0.0 v2.0.0-Beta.10 v2.0.0-RC.01":   "v2.0.0",
		"v2.0.0-Beta.10 v2.0.0-RC.01 v1.9.9":   "v2.0.0-RC.01",
		"v1.9.9 v1.12.0":                       "v1.12.0",
		"v2.0.1-Beta.01 v2.0.0 v2.0.0-Beta.01": "v2.0.1-Beta.01",
	} {
		cmd := exec.Command("bash", "-c", function(t, "newest_version")+"\nnewest_version")
		cmd.Stdin = strings.NewReader(strings.ReplaceAll(list, " ", "\n") + "\n")
		out, err := cmd.CombinedOutput()
		if got := strings.TrimSpace(string(out)); err != nil || got != want {
			t.Errorf("newest of %s = %q (%v), want %s", list, got, err, want)
		}
	}
}

// bash runs a script piped into it as it arrives. One cut short anywhere has to
// do nothing at all, and before its last line it has only defined a function.
func TestAnInstallerCutShortDoesNothing(t *testing.T) {
	script := readRepo(t, "install.sh")
	if !strings.HasSuffix(script, "\n}\n\nmain \"$@\"\n") {
		t.Fatal("the last line of install.sh is no longer what runs it")
	}
	head, _, found := strings.Cut(script, "main() {\n")
	if !found {
		t.Fatal("install.sh is no longer inside a function")
	}
	for _, line := range strings.Split(head, "\n") {
		if line != "" && !strings.HasPrefix(line, "#") && line != "set -e" {
			t.Errorf("run before the script has arrived whole: %s", line)
		}
	}
	for _, at := range []int{len(head) + 200, len(script) / 2, len(script) - 40} {
		cmd := exec.Command("setsid", "-w", "bash", "-s", "--", "--help")
		cmd.Stdin = strings.NewReader(script[:at])
		out, _ := cmd.Output()
		if len(out) > 0 {
			t.Errorf("cut at %d of %d it ran and said:\n%s", at, len(script), out)
		}
	}
	// The probe itself: whole, it answers.
	cmd := exec.Command("bash", "-s", "--", "--help")
	cmd.Stdin = strings.NewReader(script)
	if out, err := cmd.Output(); err != nil || !strings.Contains(string(out), "Usage:") {
		t.Fatalf("whole, it should have answered --help: %v\n%s", err, out)
	}
}

// The port is asked about before the service is stopped, and only who listens
// on it counts.
func TestThePortIsLookedAtBeforeAnythingIsTouched(t *testing.T) {
	script := readRepo(t, "install.sh")
	ask, first := strings.Index(script, "FOREIGN=$(strangers_on_port)"), strings.Index(script, "status_msg \"Preparing environment...\"")
	if ask < 0 || first < ask {
		t.Error("the port is looked at after the installation has begun to change things")
	}
	bin := t.TempDir()
	r := &installerRun{t: t, bin: bin}
	r.script("lsof", `case " $* " in *" -sTCP:LISTEN "*) ;; *) echo 1 ;; esac
[ "${LISTENS:-no}" = yes ] && echo $PPID || true`)
	for listens, want := range map[string]bool{"no": false, "yes": true} {
		cmd := exec.Command("bash", "-c", function(t, "strangers_on_port")+"\nstrangers_on_port")
		cmd.Env = []string{"PATH=" + bin + ":/usr/bin:/bin", "PORT=8080", "INSTALL_DIR=/opt/lastboard", "BIN_DIR=/usr/local/bin", "BINARY_NAME=lastboard", "LISTENS=" + listens}
		out, err := cmd.CombinedOutput()
		if err != nil || (len(out) > 0) != want {
			t.Errorf("something listens: %s; reported %q (%v)", listens, out, err)
		}
	}
}

// The updater of the first versions takes the first file of the archive, so the
// binary goes before the licences that travel with it.
func TestTheArchiveOfAReleaseCarriesTheLicencesAfterTheBinary(t *testing.T) {
	if !strings.Contains(readRepo(t, ".forgejo/workflows/release.yml"), `-C "build/$arch" lastboard -C "$PWD" LICENSE NOTICE`) {
		t.Error("the release's archive is no longer the binary first and LICENSE and NOTICE after it")
	}
	if !strings.Contains(readRepo(t, "Dockerfile"), "COPY LICENSE NOTICE /app/") {
		t.Error("the image no longer carries LICENSE and NOTICE")
	}
	for _, line := range strings.Split(readRepo(t, ".dockerignore"), "\n") {
		if line == "LICENSE" || line == "NOTICE" {
			t.Errorf(".dockerignore keeps %s out of the image", line)
		}
	}
}
