package main

import (
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

func TestIntFromEnv(t *testing.T) {
	const key = "TEST_LASTBOARD_PUID"
	os.Unsetenv(key)

	if n, err := intFromEnv(key, 0); err != nil || n != 0 {
		t.Fatalf("unset: got %d, %v; want 0, nil", n, err)
	}

	os.Setenv(key, "1000")
	if n, err := intFromEnv(key, 0); err != nil || n != 1000 {
		t.Fatalf("valid: got %d, %v; want 1000, nil", n, err)
	}

	os.Setenv(key, "abc")
	if _, err := intFromEnv(key, 0); err == nil {
		t.Fatal("invalid value: expected error, got nil")
	}

	os.Setenv(key, "-5")
	if _, err := intFromEnv(key, 0); err == nil {
		t.Fatal("negative value: expected error, got nil")
	}

	os.Unsetenv(key)
}

// TestDropPrivileges_DefaultIsNoop verifies the historical default (target root)
// returns immediately without touching the filesystem or syscalls. We never test
// the PUID!=0 path here: it would call setuid and irreversibly drop the test
// process's privileges if the suite runs as root.
func TestDropPrivileges_DefaultIsNoop(t *testing.T) {
	os.Unsetenv("PUID")
	os.Unsetenv("PGID")
	if err := dropPrivileges("/nonexistent/lastboard.db"); err != nil {
		t.Fatalf("default (root target) must be a no-op, got %v", err)
	}
}

// A link inside the data folder is changed itself and never followed: whoever
// can write there could point it at a file of the machine and be given it. A
// chown to our own id says which was touched without needing to be root.
func TestALinkInTheDataFolderIsNotFollowed(t *testing.T) {
	outside := filepath.Join(t.TempDir(), "outside")
	data := t.TempDir()
	for _, f := range []string{outside, filepath.Join(data, "lastboard.db")} {
		if err := os.WriteFile(f, nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	link := filepath.Join(data, "link")
	if err := os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	changed := func(path string) syscall.Timespec {
		var st syscall.Stat_t
		if err := syscall.Lstat(path, &st); err != nil {
			t.Fatal(err)
		}
		return st.Ctim
	}
	before := map[string]syscall.Timespec{}
	for _, p := range []string{outside, link, filepath.Join(data, "lastboard.db")} {
		before[p] = changed(p)
	}
	time.Sleep(20 * time.Millisecond)
	if err := chownRecursive(data, os.Getuid(), os.Getgid()); err != nil {
		t.Fatal(err)
	}
	if changed(outside) != before[outside] {
		t.Error("the file outside the folder was changed through the link")
	}
	for _, p := range []string{link, filepath.Join(data, "lastboard.db")} {
		if changed(p) == before[p] {
			t.Errorf("%s was not changed, so this test proves nothing", filepath.Base(p))
		}
	}
}
