package services

import (
	"context"
	"crypto/sha256"
	"errors"
	"sync"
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
	mu   sync.Mutex
	open map[[sha256.Size]byte]*session
}

type session struct {
	mu   sync.Mutex // held while one is being opened, so that it is opened once
	id   string     // some give none, when nobody has to sign in
	turn int        // which one it is, counting from 1; 0 is none
	last int
	used time.Time

	refused time.Time // when its credential was last turned down
}

// sessionIdle is how long a session is remembered without being used. The
// service has let it go by then; it is only not to keep them all forever.
const sessionIdle = time.Hour

// refusedFor is how long a credential that was turned down is not tried again:
// a board full of widgets with a wrong one would otherwise try it many times at
// once, and a service that sees that stops listening for a while.
const refusedFor = 5 * time.Second

// With calls do with the session of a credential, opening one with login when
// there is none, and once more when do says that the service forgot it.
func (s *Sessions) With(ctx context.Context, base, credential string, login func(context.Context) (string, error), do func(id string) error) error {
	e := s.entry(base, credential)
	id, turn, err := e.get(ctx, 0, login)
	if err != nil {
		return err
	}
	if err = do(id); !errors.Is(err, ErrSession) {
		return err
	}
	if id, _, err = e.get(ctx, turn, login); err != nil {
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
		if now.Sub(e.used) > sessionIdle {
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
func (e *session) get(ctx context.Context, over int, login func(context.Context) (string, error)) (string, int, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.turn != 0 && e.turn != over {
		return e.id, e.turn, nil
	}
	if time.Since(e.refused) < refusedFor {
		return "", 0, ErrAuthRejected
	}
	id, err := login(ctx)
	if err != nil {
		e.turn = 0
		if errors.Is(err, ErrAuthRejected) {
			e.refused = time.Now()
		}
		return "", 0, err
	}
	e.last++
	e.id, e.turn = id, e.last
	return e.id, e.turn, nil
}
