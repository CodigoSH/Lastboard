package myspeed

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

func TestABusyServiceIsNotAnUnsupportedOne(t *testing.T) {
	for _, status := range []int{http.StatusServiceUnavailable, http.StatusTooManyRequests} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(status) }))
		_, err := conn{base: srv.URL}.call(context.Background(), http.MethodGet, "/api/speedtests", nil, nil)
		srv.Close()
		if !errors.Is(err, services.ErrUnreachable) {
			t.Errorf("%d: %v, want unreachable", status, err)
		}
	}
}
