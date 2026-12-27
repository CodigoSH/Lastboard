package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The tracked-address map used to have no ceiling. Behind a proxy the address
// is taken from a header, so anyone could mint a new one per request and grow
// the map until the process died — no login required, and nothing in the logs
// but a rising memory graph.
func TestTrackedAddressesStayBounded(t *testing.T) {
	resetLimiterState()
	defer resetLimiterState()

	const attempts = maxClients * 2
	for i := 0; i < attempts; i++ {
		getLimiter(fmt.Sprintf("10.%d.%d.%d", i>>16&0xff, i>>8&0xff, i&0xff))
	}

	mu.Lock()
	tracked, ordered := len(clients), recent.Len()
	mu.Unlock()

	if tracked > maxClients {
		t.Errorf("%d addresses tracked after %d distinct callers; the cap of %d is not holding",
			tracked, attempts, maxClients)
	}
	// The map and the eviction order have to agree, or eviction starts removing
	// entries that are not there and the map grows again.
	if ordered != tracked {
		t.Errorf("map holds %d addresses but the eviction order holds %d", tracked, ordered)
	}
}

// Eviction must not lose the limiter of someone still calling: a returning
// caller keeps the bucket they were already spending.
func TestReturningCallerKeepsItsBucket(t *testing.T) {
	resetLimiterState()
	defer resetLimiterState()

	first := getLimiter("203.0.113.7")
	for i := 0; i < maxClients-1; i++ {
		getLimiter(fmt.Sprintf("10.%d.%d.%d", i>>16&0xff, i>>8&0xff, i&0xff))
		// Keep it in use, so it is never the oldest.
		getLimiter("203.0.113.7")
	}

	if again := getLimiter("203.0.113.7"); again != first {
		t.Error("an address in constant use was evicted and given a fresh bucket")
	}
}

// A board of covers opens whole, and what the rest of the page asks for is not
// refused because of them; they are still limited.
func TestPicturesHaveABudgetOfTheirOwn(t *testing.T) {
	resetLimiterState()
	defer resetLimiterState()

	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	ask := func(h http.Handler) int {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/", nil))
		return w.Code
	}
	pictures, rest := RateLimitPictures(ok), RateLimit(ok)
	// The page itself is asked for first, and gives the address its usual budget.
	if code := ask(rest); code != http.StatusOK {
		t.Fatalf("the page was refused: %d", code)
	}
	for i := range 300 {
		if code := ask(pictures); code != http.StatusOK {
			t.Fatalf("picture %d of a board was refused: %d", i+1, code)
		}
	}
	if code := ask(rest); code != http.StatusOK {
		t.Errorf("the pictures spent the budget of the rest: %d", code)
	}
	refused := false
	for range 1000 {
		refused = refused || ask(pictures) == http.StatusTooManyRequests
	}
	if !refused {
		t.Error("pictures are not limited at all")
	}
}

func resetLimiterState() {
	mu.Lock()
	defer mu.Unlock()
	clients = make(map[string]*client)
	recent.Init()
}

// Past its burst an address is told to wait, and the handler does not see the request; another address is not made to.
func TestAnAddressPastItsBurstIsToldToWait(t *testing.T) {
	resetLimiterState()
	defer resetLimiterState()
	served := 0
	h := RateLimit(http.HandlerFunc(func(http.ResponseWriter, *http.Request) { served++ }))
	ask := func(from string) int {
		r := httptest.NewRequest("GET", "/api/health", nil)
		r.RemoteAddr = from + ":40000"
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w.Code
	}
	refused := 0
	for range 500 {
		if ask("203.0.113.7") == http.StatusTooManyRequests {
			refused++
		}
	}
	if served < 50 || refused == 0 || served+refused != 500 {
		t.Errorf("of 500 requests at once %d were served and %d refused", served, refused)
	}
	if got := ask("203.0.113.8"); got != http.StatusOK {
		t.Errorf("another address got %d", got)
	}
}
