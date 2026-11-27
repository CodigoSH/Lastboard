package api

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"strings"
	"syscall"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// Why a check got no HTTP answer. It is recorded with the check and the page
// puts it into words, so these values are data: one is never renamed once an
// instance may hold it.
const (
	failureDNS         = "dns"         // the name did not resolve
	failureTimeout     = "timeout"     // nothing answered in time
	failureRefused     = "refused"     // nothing is listening on the port
	failureUnreachable = "unreachable" // no route to the address
	failureTLS         = "tls"         // the secure connection could not be set up
	failureBlocked     = "blocked"     // the account may not reach that address
	failureOther       = "other"
)

// probeFailure names the kind of error a request without an answer ended in.
func probeFailure(err error) string {
	var dnsErr *net.DNSError
	var netErr net.Error
	var record tls.RecordHeaderError
	var alert tls.AlertError
	switch {
	case err == nil:
		return ""
	case errors.Is(err, util.ErrLocalAddress):
		return failureBlocked
	// Before the timeout: a lookup that timed out is the name server's doing,
	// and that is where whoever reads this has to look.
	case errors.As(err, &dnsErr):
		return failureDNS
	case errors.Is(err, syscall.ECONNREFUSED):
		return failureRefused
	case errors.Is(err, syscall.ENETUNREACH), errors.Is(err, syscall.EHOSTUNREACH):
		return failureUnreachable
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &netErr) && netErr.Timeout():
		return failureTimeout
	// The last two have no type of their own to ask for.
	case errors.As(err, &record), errors.As(err, &alert),
		strings.Contains(err.Error(), "tls: "),
		strings.Contains(err.Error(), "server gave HTTP response to HTTPS client"):
		return failureTLS
	}
	return failureOther
}
