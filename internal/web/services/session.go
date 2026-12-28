package services

import (
	"context"
	"crypto/sha256"
	"errors"
	"sync"
	"sync/atomic"
	"time"
)

// ErrSession is what an adapter answers with inside Sessions.With when the
// service no longer knows the session it was given.
var ErrSession = errors.New("the session is over")

// Sessions keeps the sessions opened at services that give one for a password,
// and that have room for only so many: opening one for each reading would leave
// their owner outside. There is one for each address and credential, whichever
// widget, account or board it is for.
type Sessions struct {
	// Patience is how long a credential that was turned down is not tried again, for
	// a service that shuts the door after a few wrong ones; each time after that waits
	// twelve times as long. Without it, it is refusedFor every time.
	Patience time.Duration

	mu   sync.Mutex
	open map[[sha256.Size]byte]*session
}

type session struct {
	mu   sync.Mutex // held while one is being opened, so that it is opened once
	id   string     // some give none, when nobody has to sign in
	turn int        // which one it is, counting from 1; 0 is none
	last int
	used time.Time

	refused time.Time    // when its credential was last turned down
	wrong   atomic.Int32 // how many times it has been, where that is counted
}

// sessionIdle is how long a session is remembered without being used. The
// service has let it go by then; it is only not to keep them all forever.
const sessionIdle = time.Hour

// wrongKept is the same for one that a service counts the times of: forgetting
// them would be starting again.
const wrongKept = 30 * 24 * time.Hour

// refusedFor is how long a credential that was turned down is not tried again:
// a board full of widgets with a wrong one would otherwise try it many times at
// once, and a service that sees that stops listening for a while.
const refusedFor = 5 * time.Second

// With calls do with the session of a credential, opening one with login when
// there is none, and once more when do says that the service forgot it.
func (s *Sessions) With(ctx context.Context, base, credential string, login func(context.Context) (string, error), do func(id string) error) error {
	e := s.entry(base, credential)
	id, turn, err := e.get(ctx, 0, s.Patience, login)
	if err != nil {
		return err
	}
	if err = do(id); !errors.Is(err, ErrSession) {
		return err
	}
	if id, _, err = e.get(ctx, turn, s.Patience, login); err != nil {
		return err
	}
	if err = do(id); errors.Is(err, ErrSession) {
		// A new one that is not good either: it is what the credential may do.
		return ErrAuthRejected
	}
	return err
}

func (s *Sessions) entry(base, credential string) *session {
	// Hashed: a map that is dumped or printed would show the credentials.
	key := sha256.Sum256([]byte(base + "\x00" + credential))
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, e := range s.open {
		if idle := now.Sub(e.used); idle > wrongKept || idle > sessionIdle && e.wrong.Load() == 0 {
			delete(s.open, k)
		}
	}
	e := s.open[key]
	if e == nil {
		if s.open == nil {
			s.open = map[[sha256.Size]byte]*session{}
		}
		e = &session{}
		s.open[key] = e
	}
	e.used = now
	return e
}

// get is the session there is, unless it is the one that is over.
func (e *session) get(ctx context.Context, over int, patience time.Duration, login func(context.Context) (string, error)) (string, int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.turn != 0 && e.turn != over {
		return e.id, e.turn, nil
	}
	if time.Since(e.refused) < wait(patience, e.wrong.Load()) {
		return "", 0, ErrAuthRejected
	}
	id, err := login(ctx)
	if err != nil {
		e.turn = 0
		if errors.Is(err, ErrAuthRejected) {
			e.refused = time.Now()
			if patience > 0 {
				e.wrong.Add(1)
			}
		}
		return "", 0, err
	}
	e.wrong.Store(0)
	e.last++
	e.id, e.turn = id, e.last
	return e.id, e.turn, nil
}

// wait is how long a credential turned down so many times is left alone.
func wait(patience time.Duration, wrong int32) time.Duration {
	if patience == 0 || wrong == 0 {
		return refusedFor
	}
	for ; wrong > 1 && patience < wrongKept; wrong-- {
		patience *= 12
	}
	return patience
}
