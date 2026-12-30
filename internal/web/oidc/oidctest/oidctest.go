// Package oidctest is a provider for tests: discovery, keys, an authorization
// page that signs in at once, and a token endpoint that checks what a real one
// checks. Only tests import it.
package oidctest

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	"time"
)

const (
	ClientID     = "lastboard-test"
	ClientSecret = "a secret with: odd+characters"
)

var b64 = base64.RawURLEncoding

// Provider is the fake. Subject and Email are who signs in next; Claims and Alg
// spoil the token for the tests that need it spoilt.
type Provider struct {
	*httptest.Server
	Subject string
	Email   string
	// Claims replaces or, with a nil value, removes claims.
	Claims map[string]any
	// Alg is RS256 unless it is ES256, or a name the client must refuse.
	Alg string
	// Deny makes the authorization page send the person back with an error.
	Deny bool

	mu    sync.Mutex
	rsa   *rsa.PrivateKey
	ec    *ecdsa.PrivateKey
	codes map[string]grant
}

type grant struct{ nonce, challenge, redirect string }

// New starts a provider that is closed with the test.
func New(t testing.TB) *Provider {
	t.Helper()
	rk, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	ek, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	p := &Provider{Subject: "subject-1", Email: "ana@casa.example", Alg: "RS256", rsa: rk, ec: ek, codes: map[string]grant{}}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /.well-known/openid-configuration", p.discovery)
	mux.HandleFunc("GET /keys", p.keys)
	mux.HandleFunc("GET /authorize", p.authorize)
	mux.HandleFunc("POST /token", p.token)
	p.Server = httptest.NewServer(mux)
	t.Cleanup(p.Close)
	return p
}

func answer(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func (p *Provider) discovery(w http.ResponseWriter, _ *http.Request) {
	answer(w, map[string]any{
		"issuer": p.URL, "authorization_endpoint": p.URL + "/authorize",
		"token_endpoint": p.URL + "/token", "jwks_uri": p.URL + "/keys",
	})
}

func (p *Provider) keys(w http.ResponseWriter, _ *http.Request) {
	point, err := p.ec.PublicKey.Bytes()
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	answer(w, map[string]any{"keys": []map[string]string{
		{"kty": "RSA", "kid": "r1", "use": "sig", "n": b64.EncodeToString(p.rsa.N.Bytes()), "e": b64.EncodeToString(big.NewInt(int64(p.rsa.E)).Bytes())},
		{"kty": "EC", "kid": "e1", "use": "sig", "crv": "P-256", "x": b64.EncodeToString(point[1:33]), "y": b64.EncodeToString(point[33:])},
	}})
}

func (p *Provider) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	back, err := url.Parse(q.Get("redirect_uri"))
	if err != nil || q.Get("client_id") != ClientID || q.Get("response_type") != "code" || q.Get("code_challenge_method") != "S256" {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	out := url.Values{"state": {q.Get("state")}}
	if p.Deny {
		out.Set("error", "access_denied")
	} else {
		raw := make([]byte, 16)
		_, _ = rand.Read(raw)
		code := b64.EncodeToString(raw)
		p.mu.Lock()
		p.codes[code] = grant{q.Get("nonce"), q.Get("code_challenge"), q.Get("redirect_uri")}
		p.mu.Unlock()
		out.Set("code", code)
	}
	back.RawQuery = out.Encode()
	http.Redirect(w, r, back.String(), http.StatusFound)
}

func (p *Provider) token(w http.ResponseWriter, r *http.Request) {
	id, secret, _ := r.BasicAuth()
	id, _ = url.QueryUnescape(id)
	secret, _ = url.QueryUnescape(secret)
	p.mu.Lock()
	g, ok := p.codes[r.PostFormValue("code")]
	delete(p.codes, r.PostFormValue("code"))
	p.mu.Unlock()
	verifier := sha256.Sum256([]byte(r.PostFormValue("code_verifier")))
	if id != ClientID || secret != ClientSecret || !ok || r.PostFormValue("redirect_uri") != g.redirect || b64.EncodeToString(verifier[:]) != g.challenge {
		w.WriteHeader(http.StatusBadRequest)
		answer(w, map[string]string{"error": "invalid_grant"})
		return
	}
	answer(w, map[string]string{"id_token": p.Token(g.nonce), "token_type": "Bearer"})
}

// Token is a signed ID token answering nonce.
func (p *Provider) Token(nonce string) string {
	now := time.Now()
	claims := map[string]any{
		"iss": p.URL, "sub": p.Subject, "aud": ClientID, "email": p.Email,
		"iat": now.Unix(), "exp": now.Add(time.Hour).Unix(), "nonce": nonce,
	}
	for k, v := range p.Claims {
		if v == nil {
			delete(claims, k)
		} else {
			claims[k] = v
		}
	}
	kid := "r1"
	if p.Alg == "ES256" {
		kid = "e1"
	}
	header, _ := json.Marshal(map[string]string{"alg": p.Alg, "kid": kid})
	body, _ := json.Marshal(claims)
	signed := b64.EncodeToString(header) + "." + b64.EncodeToString(body)
	digest := sha256.Sum256([]byte(signed))
	var signature []byte
	if p.Alg == "ES256" {
		r, s, err := ecdsa.Sign(rand.Reader, p.ec, digest[:])
		if err == nil {
			signature = append(r.FillBytes(make([]byte, 32)), s.FillBytes(make([]byte, 32))...)
		}
	} else {
		signature, _ = rsa.SignPKCS1v15(rand.Reader, p.rsa, crypto.SHA256, digest[:])
	}
	return signed + "." + b64.EncodeToString(signature)
}
