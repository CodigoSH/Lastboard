package api

import (
	"errors"
	"fmt"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// A reason the services give reaches the page as it is, and nothing else does.
func TestWhyAServiceFailedIsSaidInOneOfItsWords(t *testing.T) {
	for _, known := range []error{services.ErrRefused, services.ErrNothing, services.ErrAuthRejected} {
		if got := failure(fmt.Errorf("radarr: %w", known)); got != known.Error() {
			t.Errorf("%v is said as %q", known, got)
		}
	}
	if got := failure(errors.New("dial tcp 192.168.1.2: a secret")); got != services.ErrUnsupported.Error() {
		t.Errorf("%q", got)
	}
}
