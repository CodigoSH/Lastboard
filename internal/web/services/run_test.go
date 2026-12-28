package services

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// counting is an adapter that says how many times it was read, and fails when
// told to.
type counting struct {
	reads atomic.Int32
	fail  error
}

func (*counting) Schema() Schema { return Schema{ID: "counting"} }
func (a *counting) Read(ctx context.Context, c Config) (View, error) {
	a.reads.Add(1)
	if a.fail != nil {
		return View{}, a.fail
	}
	return View{Note: "ok"}, nil
}
func (*counting) Act(ctx context.Context, c Config, action, value string) error { return nil }

func cfg(url string) Config {
	return Config{URL: url, Secrets: map[string]string{"password": "s3cret"}}
}

func TestACancelledReadIsNotKeptAsTheServicesAnswer(t *testing.T) {
	a := &counting{fail: ErrUnreachable}
	url := "http://192.0.2.10:1/cancelled"
	gone, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Read(gone, a, cfg(url)); !errors.Is(err, ErrUnreachable) {
		t.Fatalf("read: %v", err)
	}
	// The next reader, who did not give up, asks the service itself.
	a.fail = nil
	if v, err := Read(context.Background(), a, cfg(url)); err != nil || v.Note != "ok" {
		t.Fatalf("the next reader was given the failure of a request that was cancelled: %v %v", v, err)
	}
	if a.reads.Load() != 2 {
		t.Errorf("%d reads, want 2", a.reads.Load())
	}
	// A failure of the service itself is kept for the few seconds, as before.
	b := &counting{fail: ErrUnreachable}
	url = "http://192.0.2.10:1/down"
	Read(context.Background(), b, cfg(url))
	Read(context.Background(), b, cfg(url))
	if b.reads.Load() != 1 {
		t.Errorf("a failure of the service was asked again at once: %d reads", b.reads.Load())
	}
}

func TestATriedConfigurationIsNotKept(t *testing.T) {
	a := &counting{}
	url := "http://192.0.2.10:1/tried"
	Try(context.Background(), a, cfg(url))
	if _, err := Read(context.Background(), a, cfg(url)); err != nil {
		t.Fatal(err)
	}
	if a.reads.Load() != 2 {
		t.Errorf("what was tried was kept for the next reader: %d reads", a.reads.Load())
	}
}

func TestTheKeptReadingsKeyDoesNotHoldTheCredential(t *testing.T) {
	k := askFor(context.Background(), "x", "http://h", cfg("http://h"))
	if strings.Contains(k.config, "s3cret") {
		t.Errorf("the key holds the credential: %q", k.config)
	}
	other := cfg("http://h")
	other.Secrets = map[string]string{"password": "different"}
	if askFor(context.Background(), "x", "http://h", other) == k {
		t.Error("another credential is the same reading")
	}
}

func TestAnAddressWithACredentialInItIsRefused(t *testing.T) {
	for _, raw := range []string{"http://admin:pw@192.168.1.2:3000", "https://admin@host/"} {
		if _, err := Base(raw); !errors.Is(err, ErrBadURL) {
			t.Errorf("%s: %v, want invalid_url", raw, err)
		}
	}
	if got, err := Base(" http://192.168.1.2:3000/ "); err != nil || got != "http://192.168.1.2:3000" {
		t.Errorf("a plain address: %q %v", got, err)
	}
}

func TestAReplyLargerThanTheLimitIsSaidNotCut(t *testing.T) {
	big := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/exact" {
			w.Write([]byte(strings.Repeat("a", maxBody)))
			return
		}
		fmt.Fprint(w, `[`+strings.Repeat("0,", maxBody)+`0]`)
	}))
	defer big.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if _, err := Call(ctx, big.URL, Request{Path: "/big"}); !errors.Is(err, ErrUnsupported) {
		t.Errorf("a reply past the limit: %v, want unsupported", err)
	}
	if r, err := Call(ctx, big.URL, Request{Path: "/exact"}); err != nil || len(r.Body) != maxBody {
		t.Errorf("a reply exactly at the limit: %v, %d bytes", err, len(r.Body))
	}
}

// The page never draws what the metadata service of a cloud machine answers: that is where its keys are.
func TestTheMetadataServiceIsNotAnAddressAWidgetReads(t *testing.T) {
	for _, bad := range []string{"http://169.254.169.254", "http://169.254.169.254:80/latest/meta-data", "http://[fd00:ec2::254]/", "http://metadata.google.internal"} {
		if got, err := Base(bad); !errors.Is(err, ErrBadURL) {
			t.Errorf("Base(%q) = %q, %v, want it refused", bad, got, err)
		}
	}
	if _, err := Base("http://192.168.1.10:3000"); err != nil {
		t.Errorf("an address of the local network is refused: %v", err)
	}
}

// Most services at home answer with a certificate they made themselves.
func TestAServiceWithItsOwnCertificateIsRead(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) }))
	defer srv.Close()
	if got, err := Call(context.Background(), srv.URL, Request{Path: "/"}); err != nil || string(got.Body) != "ok" {
		t.Errorf("answered %q, %v", got.Body, err)
	}
}

// whose is an adapter that tells its reader who they are.
type whose struct{ counting }

func (a *whose) Read(ctx context.Context, c Config) (View, error) {
	a.reads.Add(1)
	return View{Note: fmt.Sprint(c.Guest)}, nil
}

func TestAGuestIsNotGivenTheOwnersReading(t *testing.T) {
	a := &whose{}
	owner, guest := cfg("http://192.0.2.10:1/shared"), cfg("http://192.0.2.10:1/shared")
	guest.Guest = true
	for range 2 {
		for c, want := range map[*Config]string{&owner: "false", &guest: "true"} {
			if v, err := Read(context.Background(), a, *c); err != nil || v.Note != want {
				t.Errorf("guest %s was answered with %q, %v", want, v.Note, err)
			}
		}
	}
	if a.reads.Load() != 2 {
		t.Errorf("%d reads, want one of each", a.reads.Load())
	}
}

func TestTogetherDoesThemAllAndGivesTheFirstFailure(t *testing.T) {
	first, second := errors.New("first"), errors.New("second")
	var done atomic.Int32
	do := func(err error) func() error { return func() error { done.Add(1); return err } }
	if err := Together(do(nil), do(first), do(nil), do(second)); err != first || done.Load() != 4 {
		t.Errorf("%v, after %d of 4", err, done.Load())
	}
	if err := Together(); err != nil {
		t.Error(err)
	}
}
