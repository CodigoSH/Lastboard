package services

import (
	"context"
	"encoding/json"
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
// reading of the local network, and nobody else is answered with its refusal.
type ask struct {
	service      string
	base         string
	config       string
	internetOnly bool
}

var readCache = util.NewTTLCache[ask, View](readCacheTTL, 256)

func askFor(ctx context.Context, service, base string, c Config) ask {
	// Values, choices and secrets, in one comparable string. json.Marshal sorts
	// map keys, so the same configuration always gives the same text.
	b, _ := json.Marshal([]any{c.Values, c.Show, c.Secrets})
	return ask{service, base, string(b), util.IsInternetOnly(ctx)}
}

// Read reads a service through the cache.
func Read(ctx context.Context, a Adapter, c Config) (View, error) {
	base, err := Base(c.URL)
	if err != nil {
		return View{}, err
	}
	c.URL = base
	key := askFor(ctx, a.Schema().ID, base, c)
	if v, err, ok := readCache.Get(key); ok {
		return v, err
	}
	ctx, cancel := context.WithTimeout(ctx, ReadTimeout)
	defer cancel()
	v, err := a.Read(ctx, c)
	readCache.Put(key, v, err)
	return v, err
}

// Act does an action and forgets every reading of that service at that
// address, so the widget's next read shows what the action changed.
func Act(ctx context.Context, a Adapter, c Config, action, value string) error {
	base, err := Base(c.URL)
	if err != nil {
		return err
	}
	c.URL = base
	ctx, cancel := context.WithTimeout(ctx, ActTimeout)
	defer cancel()
	err = a.Act(ctx, c, action, value)
	id := a.Schema().ID
	readCache.Forget(func(k ask) bool { return k.service == id && k.base == base })
	return err
}
