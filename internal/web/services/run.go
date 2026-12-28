package services

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// How long a read and an action may take. A read that takes longer than a
// refresh is not worth waiting for; an action can be a whole speed test.
const (
	ReadTimeout = 8 * time.Second
	ActTimeout  = 90 * time.Second
)

// A reading is kept for a few seconds, so a board open in three tabs, or two
// widgets on one service, ask it once.
const readCacheTTL = 3 * time.Second

// ask is everything that makes one reading another's: the service, where it
// is, how it is configured, with which credential, and the reach it is made
// with — an account that may only reach the internet is not answered with a
// reading of the local network, and nobody else is answered with its refusal —
// and whether it is for a guest, who may be told less than the owner.
type ask struct {
	service      string
	base         string
	config       string
	internetOnly bool
	guest        bool
}

var readCache = util.NewTTLCache[ask, View](readCacheTTL, 256)

func askFor(ctx context.Context, service, base string, c Config) ask {
	// Values, choices and secrets, in one comparable string. json.Marshal sorts
	// map keys, so the same configuration always gives the same text.
	b, _ := json.Marshal([]any{c.Values, c.Show, c.Secrets})
	// Hashed: the key holds the credentials, and a map that is dumped or printed
	// would show them.
	sum := sha256.Sum256(b)
	return ask{service, base, hex.EncodeToString(sum[:]), util.IsInternetOnly(ctx), c.Guest}
}

// Read reads a service through the cache.
func Read(ctx context.Context, a Adapter, c Config) (View, error) {
	return read(ctx, a, c, true)
}

// Try reads a service that may not be saved yet, to say whether it answers.
// What it brings is for the one who asked: it is not kept for the next reader.
func Try(ctx context.Context, a Adapter, c Config) (View, error) {
	return read(ctx, a, c, false)
}

func read(ctx context.Context, a Adapter, c Config, cached bool) (View, error) {
	base, err := Base(c.URL)
	if err != nil {
		return View{}, err
	}
	c.URL = base
	key := askFor(ctx, a.Schema().ID, base, c)
	if cached {
		if v, err, ok := readCache.Get(key); ok {
			return v, err
		}
	}
	parent := ctx
	ctx, cancel := context.WithTimeout(ctx, ReadTimeout)
	defer cancel()
	v, err := a.Read(ctx, c)
	// Whoever asked giving up says nothing about the service: a failure that is
	// only that must not be shown to the next reader as the service's own.
	if cached && parent.Err() == nil {
		readCache.Put(key, v, err)
	}
	return v, err
}

// Choices asks a service for the choices of its own fields. It is nil for a
// service whose choices are all in its schema.
func Choices(ctx context.Context, a Adapter, c Config) (map[string][]Choice, error) {
	chooser, ok := a.(Chooser)
	if !ok {
		return nil, nil
	}
	base, err := Base(c.URL)
	if err != nil {
		return nil, err
	}
	c.URL = base
	ctx, cancel := context.WithTimeout(ctx, ReadTimeout)
	defer cancel()
	return chooser.Choices(ctx, c)
}

// Together does several things at once and gives the first failure, in their order.
func Together(fs ...func() error) error {
	errs := make([]error, len(fs))
	var wg sync.WaitGroup
	for i, f := range fs {
		wg.Go(func() { errs[i] = f() })
	}
	wg.Wait()
	return cmp.Or(errs...)
}

// Act does an action and forgets every reading of that service at that
// address, so the widget's next read shows what the action changed.
func Act(ctx context.Context, a Adapter, c Config, action, value string) error {
	return act(ctx, a, c, func(ctx context.Context, c Config) error { return a.Act(ctx, c, action, value) })
}

// ActOn is Act for the thing of one row.
func ActOn(ctx context.Context, a Adapter, c Config, action, on, value string) error {
	rows, ok := a.(RowActor)
	if !ok {
		return ErrUnsupported
	}
	return act(ctx, a, c, func(ctx context.Context, c Config) error { return rows.ActOn(ctx, c, action, on, value) })
}

func act(ctx context.Context, a Adapter, c Config, do func(context.Context, Config) error) error {
	base, err := Base(c.URL)
	if err != nil {
		return err
	}
	c.URL = base
	ctx, cancel := context.WithTimeout(ctx, ActTimeout)
	defer cancel()
	err = do(ctx, c)
	id := a.Schema().ID
	readCache.Forget(func(k ask) bool { return k.service == id && k.base == base })
	return err
}
