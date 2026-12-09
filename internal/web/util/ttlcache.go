package util

import (
	"sync"
	"time"
)

// TTLCache keeps a reading of another server, or the reason there was none, for
// a few seconds: a board open in three tabs, or two widgets on one server, ask it
// once. A failure is kept as well as a success, so a server that is down is not
// asked again by every tab while it stays down.
//
// It is bounded the simplest way: past max entries it starts empty. Entries are
// a few seconds old at most, so nothing worth keeping is lost.
type TTLCache[K comparable, V any] struct {
	ttl time.Duration
	max int

	mu sync.Mutex
	m  map[K]ttlEntry[V]
}

type ttlEntry[V any] struct {
	at  time.Time
	v   V
	err error
}

// NewTTLCache keeps each entry for ttl, and at most max of them.
func NewTTLCache[K comparable, V any](ttl time.Duration, max int) *TTLCache[K, V] {
	return &TTLCache[K, V]{ttl: ttl, max: max, m: map[K]ttlEntry[V]{}}
}

// Get returns what was kept for k, and false when there is nothing or it is
// older than the cache keeps things.
func (c *TTLCache[K, V]) Get(k K) (V, error, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.m[k]
	if !ok || time.Since(e.at) >= c.ttl {
		// What is older than the cache keeps things is dropped, not left for the
		// map to be emptied some day.
		delete(c.m, k)
		var zero V
		return zero, nil, false
	}
	return e.v, e.err, true
}

// Put keeps v and err for k.
func (c *TTLCache[K, V]) Put(k K, v V, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	for old, e := range c.m {
		if now.Sub(e.at) >= c.ttl {
			delete(c.m, old)
		}
	}
	if len(c.m) > c.max {
		c.m = map[K]ttlEntry[V]{}
	}
	c.m[k] = ttlEntry[V]{at: now, v: v, err: err}
}

// Forget drops every entry match says yes to: what a change made stale.
func (c *TTLCache[K, V]) Forget(match func(K) bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for k := range c.m {
		if match(k) {
			delete(c.m, k)
		}
	}
}
