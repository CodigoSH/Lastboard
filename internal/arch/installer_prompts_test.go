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
