package api

import (
	"strconv"
	"strings"
)

// The kinds of check a bookmark may ask for. The empty one is the automatic
// check, which is what every bookmark made before there was a choice has.
const (
	checkAuto = ""
	checkHTTP = "http" // only an HTTP answer counts
	checkTCP  = "tcp"  // only the port is looked at
)

// maxCodeEntries bounds the list of accepted codes of one bookmark.
const maxCodeEntries = 20

type codeRange struct{ from, to int }

// checkOptions is how one service is checked. The zero value is the default.
type checkOptions struct {
	kind string
	// accept is the HTTP codes that count as up. Empty means anything below 500.
	accept []codeRange
	// noRedirect judges the answer the address itself gives, not the one a redirect leads to.
	noRedirect bool
}

func (o checkOptions) accepts(code int) bool {
	if len(o.accept) == 0 {
		return code < 500
	}
	return o.lists(code)
}

// lists says whether the owner wrote this code among the accepted ones.
func (o checkOptions) lists(code int) bool {
	for _, r := range o.accept {
		if code >= r.from && code <= r.to {
			return true
		}
	}
	return false
}

func (o checkOptions) isDefault() bool {
	return o.kind == checkAuto && len(o.accept) == 0 && !o.noRedirect
}

// parseCodes reads "200-299, 401": codes and ranges from 100 to 599, separated by
// commas. An empty text is no list.
func parseCodes(s string) ([]codeRange, bool) {
	if strings.TrimSpace(s) == "" {
		return nil, true
	}
	parts := strings.Split(s, ",")
	if len(parts) > maxCodeEntries {
		return nil, false
	}
	code := func(t string) (int, bool) {
		n, err := strconv.Atoi(strings.TrimSpace(t))
		return n, err == nil && n >= 100 && n <= 599
	}
	out := make([]codeRange, 0, len(parts))
	for _, p := range parts {
		low, high, isRange := strings.Cut(p, "-")
		from, ok := code(low)
		to := from
		if ok && isRange {
			to, ok = code(high)
		}
		if !ok || to < from {
			return nil, false
		}
		out = append(out, codeRange{from, to})
	}
	return out, true
}

// keepRedirect turns off following redirects where an HTTP answer is asked for.
func (o checkOptions) keepRedirect(no bool) checkOptions {
	o.noRedirect = no && o.kind != checkTCP
	return o
}

// checkOptionsOf reads the two fields a bookmark keeps. What cannot be read is
// reported, and the options returned are then the default.
func checkOptionsOf(kind, codes string) (checkOptions, bool) {
	if kind != checkAuto && kind != checkHTTP && kind != checkTCP {
		return checkOptions{}, false
	}
	accept, ok := parseCodes(codes)
	if !ok {
		return checkOptions{}, false
	}
	if kind == checkTCP {
		accept = nil // no HTTP answer is asked for
	}
	return checkOptions{kind: kind, accept: accept}, true
}
