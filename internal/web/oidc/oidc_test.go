package oidc_test

import (
	"context"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/oidc"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/oidc/oidctest"
)

const redirect = "http://panel.test/api/login/oidc/callback"

// signIn goes through the whole flow and returns who the client learnt of.
func signIn(t *testing.T, p *oidctest.Provider, c *oidc.Client, verifierAtExchange string) (oidc.Identity, error) {
	t.Helper()
	ctx := context.Background()
	address, err := c.AuthorizationURL(ctx, redirect, "state-1", "nonce-1", "verifier-1")
	if err != nil {
		return oidc.Identity{}, err
	}
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := browser.Get(address)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	back, err := url.Parse(res.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	if back.Query().Get("state") != "state-1" {
		t.Fatalf("state came back as %q", back.Query().Get("state"))
	}
	return c.Exchange(ctx, back.Query().Get("code"), redirect, verifierAtExchange, "nonce-1")
}

func client(p *oidctest.Provider) *oidc.Client {
	return oidc.New(p.URL, oidctest.ClientID, oidctest.ClientSecret)
}

func TestSignInWithEitherAlgorithm(t *testing.T) {
	for _, alg := range []string{"RS256", "ES256"} {
		p := oidctest.New(t)
		p.Alg = alg
		who, err := signIn(t, p, client(p), "verifier-1")
		if err != nil {
			t.Fatalf("%s: %v", alg, err)
		}
		if who.Issuer != p.URL || who.Subject != "subject-1" || who.Email != "ana@casa.example" {
			t.Errorf("%s: learnt %+v", alg, who)
		}
	}
}

// An issuer typed with a slash the provider does not use, or without one it
// does, is the same provider.
func TestATrailingSlashIsTheSameIssuer(t *testing.T) {
	p := oidctest.New(t)
	c := oidc.New(p.URL+"/", oidctest.ClientID, oidctest.ClientSecret)
	if _, err := signIn(t, p, c, "verifier-1"); err != nil {
		t.Fatal(err)
	}
}

func TestAnAnswerThatIsNotOursIsRefused(t *testing.T) {
	past := time.Now().Add(-time.Hour).Unix()
	future := time.Now().Add(time.Hour).Unix()
	cases := []struct {
		name     string
		claims   map[string]any
		alg      string
		verifier string
		want     string
	}{
		{name: "another application", claims: map[string]any{"aud": "other"}, want: "another application"},
		{name: "one of two audiences without azp", claims: map[string]any{"aud": []string{oidctest.ClientID, "other"}}, want: "authorised for another"},
		{name: "authorised party is another", claims: map[string]any{"azp": "other"}, want: "authorised for another"},
		{name: "another issuer", claims: map[string]any{"iss": "https://elsewhere.test"}, want: "issued by"},
		{name: "expired", claims: map[string]any{"exp": past}, want: "expired"},
		{name: "no expiry", claims: map[string]any{"exp": nil}, want: "expired"},
		{name: "from the future", claims: map[string]any{"iat": future}, want: "future"},
		{name: "another sign-in", claims: map[string]any{"nonce": "nonce-2"}, want: "does not answer"},
		{name: "nobody", claims: map[string]any{"sub": ""}, want: "names nobody"},
		{name: "unsigned", alg: "none", want: "only RS256 and ES256"},
		{name: "shared secret", alg: "HS256", want: "only RS256 and ES256"},
		{name: "wrong verifier", verifier: "verifier-2", want: "invalid_grant"},
	}
	for _, tc := range cases {
		p := oidctest.New(t)
		p.Claims = tc.claims
		if tc.alg != "" {
			p.Alg = tc.alg
		}
		verifier := tc.verifier
		if verifier == "" {
			verifier = "verifier-1"
		}
		_, err := signIn(t, p, client(p), verifier)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: err = %v, want one about %q", tc.name, err, tc.want)
		}
	}
}

// A token signed by someone else, with the name of a key the provider lists.
func TestAForgedSignatureIsRefused(t *testing.T) {
	real, other := oidctest.New(t), oidctest.New(t)
	other.Claims = map[string]any{"iss": real.URL}
	proxy := oidc.New(real.URL, oidctest.ClientID, oidctest.ClientSecret)
	proxy.HTTP = &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Path == "/token" {
			u, _ := url.Parse(other.URL)
			r.URL.Host = u.Host
		}
		return http.DefaultTransport.RoundTrip(r)
	})}
	// The other provider knows no such code, so it is given one of its own.
	ctx := context.Background()
	address, err := proxy.AuthorizationURL(ctx, redirect, "s", "n", "v")
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(address)
	o, _ := url.Parse(other.URL)
	u.Host = o.Host
	browser := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := browser.Get(u.String())
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	back, _ := url.Parse(res.Header.Get("Location"))
	_, err = proxy.Exchange(ctx, back.Query().Get("code"), redirect, "v", "n")
	if err == nil || !strings.Contains(err.Error(), "signature does not match") {
		t.Errorf("err = %v, want the signature refused", err)
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestADiscoveryThatNamesAnotherIssuerIsRefused(t *testing.T) {
	p := oidctest.New(t)
	c := oidc.New(strings.Replace(p.URL, "127.0.0.1", "localhost", 1), oidctest.ClientID, oidctest.ClientSecret)
	_, err := c.AuthorizationURL(context.Background(), redirect, "s", "n", "v")
	if err == nil || !strings.Contains(err.Error(), "calls itself") {
		t.Errorf("err = %v", err)
	}
}
