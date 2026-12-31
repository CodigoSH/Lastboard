// Package oidc is the client side of OpenID Connect: enough of the
// authorization code flow, with PKCE, to learn from a provider who has just
// signed in to it. It uses nothing outside the standard library.
package oidc

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

const (
	// discoveryTTL is how long what the provider says about itself is trusted.
	discoveryTTL = time.Hour
	// keyRetry keeps a token naming an unknown key from making us fetch the
	// keys over and over.
	keyRetry = 30 * time.Second
	// leeway is how far apart the two clocks may be.
	leeway = time.Minute
	// maxAnswer bounds what is read from the provider.
	maxAnswer = 1 << 20
)

// Client talks to one provider.
type Client struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	HTTP         *http.Client

	mu      sync.Mutex
	meta    *metadata
	metaAt  time.Time
	keys    map[string]publicKey
	keysAt  time.Time
	nowFunc func() time.Time
}

type metadata struct {
	Issuer        string   `json:"issuer"`
	Authorization string   `json:"authorization_endpoint"`
	Token         string   `json:"token_endpoint"`
	Keys          string   `json:"jwks_uri"`
	AuthMethods   []string `json:"token_endpoint_auth_methods_supported"`
}

// Identity is who the provider says signed in. Issuer and Subject together
// name the person; the email is only for showing.
type Identity struct {
	Issuer  string
	Subject string
	Email   string
}

// StatusError is a provider answering with something other than what was asked.
type StatusError struct {
	Address string
	Code    int
}

func (e *StatusError) Error() string {
	return fmt.Sprintf("%s answered %d %s", e.Address, e.Code, http.StatusText(e.Code))
}

// Check says whether there is a provider at the issuer's address.
func (c *Client) Check(ctx context.Context) error {
	_, err := c.discover(ctx)
	return err
}

// New returns a client for the provider at issuer.
func New(issuer, clientID, clientSecret string) *Client {
	return &Client{
		Issuer:       issuer,
		ClientID:     clientID,
		ClientSecret: clientSecret,
		HTTP: &http.Client{
			Timeout: 10 * time.Second,
			// The secret and the code are not carried to another server.
			CheckRedirect: util.KeepToOrigin,
			// Certificates are verified, unlike a status check's: this answer
			// says who somebody is.
			Transport: &http.Transport{DialContext: util.NewDialer(5*time.Second, 30*time.Second).DialContext},
		},
	}
}

func (c *Client) now() time.Time {
	if c.nowFunc != nil {
		return c.nowFunc()
	}
	return time.Now()
}

// anyNetwork lets the provider be reached whatever the account asking may
// reach: the operator chose its address, not the account.
func anyNetwork(ctx context.Context) context.Context { return util.AnyNetwork(ctx) }

func (c *Client) getJSON(ctx context.Context, address string, into any) error {
	req, err := http.NewRequestWithContext(anyNetwork(ctx), http.MethodGet, address, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	res, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return &StatusError{Address: address, Code: res.StatusCode}
	}
	return json.NewDecoder(io.LimitReader(res.Body, maxAnswer)).Decode(into)
}

// discover reads, and keeps for a while, what the provider says about itself.
func (c *Client) discover(ctx context.Context) (metadata, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.meta != nil && c.now().Sub(c.metaAt) < discoveryTTL {
		return *c.meta, nil
	}
	var m metadata
	if err := c.getJSON(ctx, strings.TrimSuffix(c.Issuer, "/")+"/.well-known/openid-configuration", &m); err != nil {
		return metadata{}, fmt.Errorf("discovery: %w", err)
	}
	// Some providers end their issuer with a slash and some do not, and whoever
	// copies the address may or may not keep it. Nothing else may differ.
	if strings.TrimSuffix(m.Issuer, "/") != strings.TrimSuffix(c.Issuer, "/") {
		return metadata{}, fmt.Errorf("discovery: the provider calls itself %q, not %q", m.Issuer, c.Issuer)
	}
	for _, endpoint := range []string{m.Authorization, m.Token, m.Keys} {
		u, err := url.Parse(endpoint)
		if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
			return metadata{}, fmt.Errorf("discovery: %q is not an address", endpoint)
		}
	}
	c.meta, c.metaAt = &m, c.now()
	return m, nil
}

// Challenge is the PKCE challenge of a verifier.
func Challenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

// AuthorizationURL is where the browser goes to sign in at the provider.
func (c *Client) AuthorizationURL(ctx context.Context, redirectURI, state, nonce, verifier string) (string, error) {
	m, err := c.discover(ctx)
	if err != nil {
		return "", err
	}
	u, err := url.Parse(m.Authorization)
	if err != nil {
		return "", err
	}
	q := u.Query()
	q.Set("response_type", "code")
	q.Set("client_id", c.ClientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	q.Set("nonce", nonce)
	q.Set("code_challenge", Challenge(verifier))
	q.Set("code_challenge_method", "S256")
	u.RawQuery = q.Encode()
	return u.String(), nil
}

// Exchange trades the code the browser came back with for an ID token, and
// checks it.
func (c *Client) Exchange(ctx context.Context, code, redirectURI, verifier, nonce string) (Identity, error) {
	m, err := c.discover(ctx)
	if err != nil {
		return Identity{}, err
	}
	form := url.Values{
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {redirectURI},
		"code_verifier": {verifier},
	}
	// client_secret_basic is what a provider that says nothing expects.
	inBody := len(m.AuthMethods) > 0 && !slices.Contains(m.AuthMethods, "client_secret_basic") &&
		slices.Contains(m.AuthMethods, "client_secret_post")
	if inBody {
		form.Set("client_id", c.ClientID)
		form.Set("client_secret", c.ClientSecret)
	}
	req, err := http.NewRequestWithContext(anyNetwork(ctx), http.MethodPost, m.Token, strings.NewReader(form.Encode()))
	if err != nil {
		return Identity{}, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Accept", "application/json")
	if !inBody {
		req.SetBasicAuth(url.QueryEscape(c.ClientID), url.QueryEscape(c.ClientSecret))
	}
	res, err := c.HTTP.Do(req)
	if err != nil {
		return Identity{}, fmt.Errorf("token: %w", err)
	}
	defer res.Body.Close()
	var answer struct {
		IDToken string `json:"id_token"`
		Error   string `json:"error"`
	}
	decodeErr := json.NewDecoder(io.LimitReader(res.Body, maxAnswer)).Decode(&answer)
	if res.StatusCode != http.StatusOK {
		// The error code only: the rest of the answer may echo what was sent.
		return Identity{}, fmt.Errorf("token: the provider answered %s %q", res.Status, answer.Error)
	}
	if decodeErr != nil {
		return Identity{}, fmt.Errorf("token: %w", decodeErr)
	}
	if answer.IDToken == "" {
		return Identity{}, errors.New("token: the answer carries no ID token")
	}
	return c.verify(ctx, m, answer.IDToken, nonce)
}
