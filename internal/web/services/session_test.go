package services

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// door opens sessions s1, s2… and knows only the last one it opened.
type door struct {
	opened atomic.Int64
	fail   error
}

func (d *door) login(context.Context) (string, error) {
	if d.fail != nil {
		return "", d.fail
	}
	time.Sleep(5 * time.Millisecond)
	return fmt.Sprint("s", d.opened.Add(1)), nil
}

func (d *door) use(id string) error {
	if id != fmt.Sprint("s", d.opened.Load()) {
		return ErrSession
	}
	return nil
}

func TestASessionIsShared(t *testing.T) {
	var s Sessions
	var d door
	ctx := context.Background()
	all := func(want int64, when string) {
		t.Helper()
		var wg sync.WaitGroup
		for range 20 {
			wg.Go(func() {
				if err := s.With(ctx, "http://a", "secret", d.login, d.use); err != nil {
					t.Error(when, err)
				}
			})
		}
		wg.Wait()
		if n := d.opened.Load(); n != want {
			t.Errorf("%s: %d sessions opened, want %d", when, n, want)
		}
	}
	all(1, "twenty at once")
	all(1, "and twenty more")
	d.opened.Add(1) // the service forgot it: it knows s2, which nobody has
	all(3, "forgotten by the service")

	for _, other := range [][2]string{{"http://b", "secret"}, {"http://a", "another"}, {"http://as", "ecret"}} {
		n := d.opened.Load()
		if err := s.With(ctx, other[0], other[1], d.login, d.use); err != nil || d.opened.Load() != n+1 {
			t.Errorf("%v was given the session of another: %v", other, err)
		}
	}
}

func TestASessionThatDoesNotOpen(t *testing.T) {
	var s Sessions
	ctx := context.Background()
	d := door{fail: ErrAuthRejected}
	if err := s.With(ctx, "u", "p", d.login, d.use); !errors.Is(err, ErrAuthRejected) {
		t.Error("a password that is not good:", err)
	}
	// It is not kept for long: with the password put right, it opens.
	d.fail = nil
	for _, e := range s.open {
		e.refused = time.Now().Add(-refusedFor)
	}
	if err := s.With(ctx, "u", "p", d.login, d.use); err != nil {
		t.Error("once it is good:", err)
	}

	// One that is refused again just after opening it is not opened for ever.
	n := d.opened.Load()
	if err := s.With(ctx, "u", "p", d.login, func(string) error { return ErrSession }); !errors.Is(err, ErrAuthRejected) || d.opened.Load() != n+1 {
		t.Error("never good:", err, d.opened.Load()-n)
	}
	// Any other failure is not a matter of sessions.
	n = d.opened.Load()
	if err := s.With(ctx, "u", "p", d.login, func(string) error { return ErrUnreachable }); !errors.Is(err, ErrUnreachable) || d.opened.Load() != n {
		t.Error("another failure:", err)
	}
}

// Without a password there is no session either: asking for one says so, and it
// is asked again when a password has been set since.
func TestNoSessionIsNeeded(t *testing.T) {
	var s Sessions
	asked := 0
	login := func(context.Context) (string, error) { asked++; return []string{"", "s"}[min(asked, 2)-1], nil }
	for range 2 {
		if err := s.With(context.Background(), "u", "", login, func(string) error { return nil }); err != nil || asked != 1 {
			t.Fatal(asked, err)
		}
	}
	err := s.With(context.Background(), "u", "", login, func(id string) error {
		if id == "" {
			return ErrSession
		}
		return nil
	})
	if err != nil || asked != 2 {
		t.Error("a password set since:", asked, err)
	}
}

func TestSessionsAreNotKeptForEver(t *testing.T) {
	var s Sessions
	var d door
	for i := range 5 {
		_ = s.With(context.Background(), fmt.Sprint(i), "p", d.login, d.use)
	}
	for _, e := range s.open {
		e.used = time.Now().Add(-2 * sessionIdle)
	}
	_ = s.With(context.Background(), "new", "p", d.login, d.use)
	if len(s.open) != 1 {
		t.Errorf("%d are kept", len(s.open))
	}
}

// Twenty widgets with a wrong password are one try, not twenty; what failed for
// another reason is tried again at once.
func TestAWrongCredentialIsTriedOnce(t *testing.T) {
	for _, x := range []struct {
		fail error
		want int64
	}{{ErrAuthRejected, 1}, {ErrUnreachable, 20}} {
		var s Sessions
		var tries atomic.Int64
		login := func(context.Context) (string, error) {
			tries.Add(1)
			return "", x.fail
		}
		var wg sync.WaitGroup
		for range 20 {
			wg.Go(func() {
				if err := s.With(context.Background(), "http://a", "wrong", login, nil); !errors.Is(err, x.fail) {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		if n := tries.Load(); n != x.want {
			t.Errorf("%v: %d tries, want %d", x.fail, n, x.want)
		}
	}
}

// Where a few wrong passwords shut the door, one is tried less and less often, and
// how many times it was is not forgotten with the session.
func TestAWrongPasswordIsTriedLessAndLess(t *testing.T) {
	s := Sessions{Patience: 5 * time.Minute}
	ctx := context.Background()
	tried, fail := 0, ErrAuthRejected
	login := func(context.Context) (string, error) { tried++; return "s", fail }
	use := func(string) error { return nil }
	try := func(password string) { _ = s.With(ctx, "u", password, login, use) }
	after := func(ago time.Duration) {
		for _, e := range s.open {
			e.refused, e.used = time.Now().Add(-ago), time.Now().Add(-ago)
		}
	}
	for n, wait := range []time.Duration{5 * time.Minute, time.Hour, 12 * time.Hour, 144 * time.Hour} {
		try("wrong")
		if tried != n+1 {
			t.Fatalf("time %d: tried %d", n+1, tried)
		}
		after(wait - time.Minute)
		try("wrong")
		if tried != n+1 {
			t.Fatalf("tried again before %v", wait)
		}
		after(wait + time.Minute)
	}
	// Another password is another matter, and so is this one once it is good.
	try("another")
	if tried != 5 {
		t.Error("the one put right had to wait", tried)
	}
	fail = nil
	try("wrong")
	if err := s.With(ctx, "u", "wrong", login, use); err != nil || tried != 6 {
		t.Error("once it is good", err, tried)
	}
	for _, e := range s.open {
		e.used = time.Now().Add(-2 * sessionIdle)
	}
	try("new")
	if len(s.open) != 2 { // the new one and the one that is wrong
		t.Errorf("%d are kept", len(s.open))
	}
	if d := wait(time.Minute, 1000); d < wrongKept || d > 12*wrongKept {
		t.Error("after a thousand", d)
	}
	if wait(0, 3) != refusedFor {
		t.Error("where the times are not counted")
	}
}
