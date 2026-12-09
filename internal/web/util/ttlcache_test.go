package util

import (
	"errors"
	"testing"
	"time"
)

func TestTTLCacheKeepsReadingsAndFailuresForItsTime(t *testing.T) {
	c := NewTTLCache[string, int](50*time.Millisecond, 10)
	if _, _, ok := c.Get("a"); ok {
		t.Fatal("an empty cache had something")
	}
	c.Put("a", 7, nil)
	down := errors.New("unreachable")
	c.Put("b", 0, down)
	if v, err, ok := c.Get("a"); !ok || v != 7 || err != nil {
		t.Errorf("a: %v %v %v", v, err, ok)
	}
	if _, err, ok := c.Get("b"); !ok || err != down {
		t.Errorf("a failure must be kept as well: %v %v", err, ok)
	}
	time.Sleep(60 * time.Millisecond)
	if _, _, ok := c.Get("a"); ok {
		t.Error("an entry older than the cache keeps things was returned")
	}
}

func TestTTLCacheStartsEmptyPastItsSize(t *testing.T) {
	c := NewTTLCache[int, int](time.Minute, 2)
	for i := range 4 {
		c.Put(i, i, nil)
	}
	if _, _, ok := c.Get(0); ok {
		t.Error("the cache grew past its size")
	}
	if v, _, ok := c.Get(3); !ok || v != 3 {
		t.Error("the entry that was just put is gone")
	}
}

func TestTTLCacheForgetsWhatAChangeMadeStale(t *testing.T) {
	c := NewTTLCache[string, int](time.Minute, 10)
	c.Put("widget 1", 1, nil)
	c.Put("widget 2", 2, nil)
	c.Forget(func(k string) bool { return k == "widget 1" })
	if _, _, ok := c.Get("widget 1"); ok {
		t.Error("a forgotten entry was returned")
	}
	if _, _, ok := c.Get("widget 2"); !ok {
		t.Error("an entry nobody asked to forget is gone")
	}
}

// What is older than the cache keeps things is dropped as it is found or as
// the next thing is put, not left in the map until it is emptied some day.
func TestTTLCacheDropsWhatHasExpired(t *testing.T) {
	c := NewTTLCache[string, int](20*time.Millisecond, 100)
	c.Put("a", 1, nil)
	c.Put("b", 2, nil)
	time.Sleep(30 * time.Millisecond)
	c.Get("a") // found out of date: gone
	c.mu.Lock()
	_, kept := c.m["a"]
	c.mu.Unlock()
	if kept {
		t.Error("an entry found out of date was kept")
	}
	c.Put("c", 3, nil) // b is out of date too: the put sweeps it
	c.mu.Lock()
	n := len(c.m)
	c.mu.Unlock()
	if n != 1 {
		t.Errorf("%d entries kept, want only the one just put", n)
	}
}
