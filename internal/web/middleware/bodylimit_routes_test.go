package middleware

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// The whole-file routes read past the general ceiling, and only they do.
func TestOnlyTheWholeFileRoutesReadPastTheGeneralLimit(t *testing.T) {
	read := LimitBody(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.Copy(io.Discard, r.Body); err != nil {
			w.WriteHeader(http.StatusRequestEntityTooLarge)
		}
	}))
	body := strings.Repeat("x", 20<<20)
	for path, want := range map[string]int{
		"/api/system/restore": http.StatusOK,
		"/api/import/parse":   http.StatusOK,
		"/api/user":           http.StatusRequestEntityTooLarge,
	} {
		w := httptest.NewRecorder()
		read.ServeHTTP(w, httptest.NewRequest(http.MethodPost, path, strings.NewReader(body)))
		if w.Code != want {
			t.Errorf("%s with 20 MiB: %d, want %d", path, w.Code, want)
		}
	}
}
