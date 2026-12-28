package services

import (
	"bytes"
	"cmp"
	"context"
	"crypto/tls"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// The one place a service widget opens a connection.
//
// The address is the one the widget's owner typed: their AdGuard Home, their
// MySpeed. Skipping certificate checks and reaching the local network is the
// product on a self-hosted box (see the threat model), the reach of each
// request is the asking account's (util.ByReach), and a redirect may not carry
// the credential to another server (util.KeepToOrigin).
var client = &http.Client{
	// No overall timeout: each call carries its own deadline. A read is short;
	// some actions (a speed test) answer only when they are done.
	CheckRedirect: util.KeepToOrigin,
	Transport: util.ByReach(func() *http.Transport {
		return &http.Transport{
			TLSClientConfig:     &tls.Config{InsecureSkipVerify: true},
			MaxIdleConns:        50,
			MaxIdleConnsPerHost: 5,
			IdleConnTimeout:     60 * time.Second,
			DialContext:         util.NewDialer(4*time.Second, 30*time.Second).DialContext,
		}
	}),
}

// maxBody caps what a service may answer, so a huge or hostile reply cannot
// exhaust memory.
const maxBody = 2 * 1024 * 1024

// MaxPoints is the most readings one chart or list may bring. A real service
// brings tens or hundreds; a reply made of nothing but readings would otherwise
// become a heap allocation each, kept for as long as the reading is.
const MaxPoints = 2000

// Request is one call to a service, relative to the widget's address.
type Request struct {
	Method string
	Path   string // "/control/stats"
	Query  url.Values
	Header http.Header
	// Body is sent as JSON when set, unless Header says it is something else. A call
	// without a body sends no Content-Type: some services refuse an empty JSON body.
	Body []byte
	// User and Password, for Basic authentication.
	User, Password string
	// Max is how much this call may answer, where maxBody is known to fall short.
	Max int
}

// Reply is what the service answered.
type Reply struct {
	Status int
	Header http.Header
	Body   []byte
}

// Base is the address a service is reached at, cleaned: http or https, a host,
// no query or fragment, no trailing slash. The instance metadata service is not
// an address anybody's widget reads (see util.IsCloudMetadataHost).
func Base(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return "", ErrBadURL
	}
	if util.IsCloudMetadataHost(u.Hostname()) {
		return "", ErrBadURL
	}
	// A credential in the address would be kept in the widget, exported with the
	// board and shown in its link: credentials have a field of their own.
	if u.User != nil {
		return "", ErrBadURL
	}
	u.RawQuery, u.Fragment = "", ""
	return strings.TrimRight(u.String(), "/"), nil
}

// Call makes one request to the service at base. A connection that fails, or a
// reply that cannot be read, is ErrUnreachable; any status is returned as it
// came, for the adapter to read.
func Call(ctx context.Context, base string, r Request) (Reply, error) {
	target := base + r.Path
	if len(r.Query) > 0 {
		target += "?" + r.Query.Encode()
	}
	var body io.Reader
	if r.Body != nil {
		body = bytes.NewReader(r.Body)
	}
	method := r.Method
	if method == "" {
		method = http.MethodGet
	}
	req, err := http.NewRequestWithContext(ctx, method, target, body)
	if err != nil {
		return Reply{}, ErrBadURL
	}
	for k, vs := range r.Header {
		for _, v := range vs {
			req.Header.Add(k, v)
		}
	}
	req.Header.Set("Accept", "application/json")
	if r.Body != nil && req.Header.Get("Content-Type") == "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if r.User != "" || r.Password != "" {
		req.SetBasicAuth(r.User, r.Password)
	}
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, util.ErrLocalAddress) {
			return Reply{}, ErrLocalNetwork
		}
		return Reply{}, ErrUnreachable
	}
	defer resp.Body.Close()
	limit := cmp.Or(r.Max, maxBody)
	b, err := io.ReadAll(io.LimitReader(resp.Body, int64(limit)+1))
	if err != nil {
		return Reply{}, ErrUnreachable
	}
	// A reply cut at the limit is not a reply: it is said, not left to fail as
	// a document that does not parse.
	if len(b) > limit {
		return Reply{}, ErrUnsupported
	}
	return Reply{Status: resp.StatusCode, Header: resp.Header, Body: b}, nil
}
