package oidc

import (
	"context"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"slices"
	"strings"
)

var b64 = base64.RawURLEncoding

// publicKey is one of the provider's signing keys: *rsa.PublicKey or
// *ecdsa.PublicKey.
type publicKey any

type claims struct {
	Issuer   string   `json:"iss"`
	Subject  string   `json:"sub"`
	Audience audience `json:"aud"`
	Party    string   `json:"azp"`
	Expires  int64    `json:"exp"`
	IssuedAt int64    `json:"iat"`
	Nonce    string   `json:"nonce"`
	Email    string   `json:"email"`
}

// audience is a name or a list of names.
type audience []string

func (a *audience) UnmarshalJSON(data []byte) error {
	var one string
	if json.Unmarshal(data, &one) == nil {
		*a = audience{one}
		return nil
	}
	return json.Unmarshal(data, (*[]string)(a))
}

// verify checks an ID token: signed by the provider, for us, in date, and the
// answer to the sign-in we started.
func (c *Client) verify(ctx context.Context, m metadata, token, nonce string) (Identity, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return Identity{}, errors.New("ID token: not a signed token")
	}
	var header struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	if err := decodePart(parts[0], &header); err != nil {
		return Identity{}, fmt.Errorf("ID token header: %w", err)
	}
	if header.Alg != "RS256" && header.Alg != "ES256" {
		return Identity{}, fmt.Errorf("ID token: signed with %q; only RS256 and ES256 are accepted (give the provider a signing key)", header.Alg)
	}
	signature, err := b64.DecodeString(parts[2])
	if err != nil {
		return Identity{}, fmt.Errorf("ID token signature: %w", err)
	}
	key, err := c.key(ctx, m, header.Kid)
	if err != nil {
		return Identity{}, err
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if err := checkSignature(header.Alg, key, digest[:], signature); err != nil {
		return Identity{}, err
	}

	var cl claims
	if err := decodePart(parts[1], &cl); err != nil {
		return Identity{}, fmt.Errorf("ID token claims: %w", err)
	}
	now := c.now()
	switch {
	case cl.Issuer != m.Issuer:
		return Identity{}, fmt.Errorf("ID token: issued by %q", cl.Issuer)
	case !slices.Contains(cl.Audience, c.ClientID):
		return Identity{}, errors.New("ID token: meant for another application")
	case (len(cl.Audience) > 1 || cl.Party != "") && cl.Party != c.ClientID:
		return Identity{}, errors.New("ID token: authorised for another application")
	case cl.Expires == 0 || now.Unix() > cl.Expires+int64(leeway.Seconds()):
		return Identity{}, errors.New("ID token: expired (check the clocks of both servers)")
	case cl.IssuedAt > now.Unix()+int64(leeway.Seconds()):
		return Identity{}, errors.New("ID token: issued in the future (check the clocks of both servers)")
	case nonce == "" || cl.Nonce != nonce:
		return Identity{}, errors.New("ID token: it does not answer this sign-in")
	case cl.Subject == "":
		return Identity{}, errors.New("ID token: names nobody")
	}
	return Identity{Issuer: cl.Issuer, Subject: cl.Subject, Email: cl.Email}, nil
}

func decodePart(part string, into any) error {
	raw, err := b64.DecodeString(part)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, into)
}

func checkSignature(alg string, key publicKey, digest, signature []byte) error {
	bad := errors.New("ID token: the signature does not match")
	switch k := key.(type) {
	case *rsa.PublicKey:
		if alg != "RS256" || rsa.VerifyPKCS1v15(k, crypto.SHA256, digest, signature) != nil {
			return bad
		}
	case *ecdsa.PublicKey:
		if alg != "ES256" || len(signature) != 64 ||
			!ecdsa.Verify(k, digest, new(big.Int).SetBytes(signature[:32]), new(big.Int).SetBytes(signature[32:])) {
			return bad
		}
	default:
		return bad
	}
	return nil
}

// key is the provider's key named kid. An unknown name makes the keys be read
// again, since providers change them.
func (c *Client) key(ctx context.Context, m metadata, kid string) (publicKey, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if k, ok := pick(c.keys, kid); ok {
		return k, nil
	}
	if c.keys != nil && c.now().Sub(c.keysAt) < keyRetry {
		return nil, fmt.Errorf("ID token: signed with a key the provider does not list (%q)", kid)
	}
	var set struct {
		Keys []jwk `json:"keys"`
	}
	if err := c.getJSON(ctx, m.Keys, &set); err != nil {
		return nil, fmt.Errorf("keys: %w", err)
	}
	keys := map[string]publicKey{}
	for _, j := range set.Keys {
		if k, ok := j.public(); ok {
			keys[j.Kid] = k
		}
	}
	c.keys, c.keysAt = keys, c.now()
	if k, ok := pick(keys, kid); ok {
		return k, nil
	}
	return nil, fmt.Errorf("ID token: signed with a key the provider does not list (%q)", kid)
}

// pick is the key with that name, or the only one when the token names none.
func pick(keys map[string]publicKey, kid string) (publicKey, bool) {
	if k, ok := keys[kid]; ok {
		return k, true
	}
	if kid == "" && len(keys) == 1 {
		for _, k := range keys {
			return k, true
		}
	}
	return nil, false
}

type jwk struct {
	Kty string `json:"kty"`
	Kid string `json:"kid"`
	Use string `json:"use"`
	N   string `json:"n"`
	E   string `json:"e"`
	Crv string `json:"crv"`
	X   string `json:"x"`
	Y   string `json:"y"`
}

func (j jwk) public() (publicKey, bool) {
	if j.Use != "" && j.Use != "sig" {
		return nil, false
	}
	switch j.Kty {
	case "RSA":
		n, err1 := b64.DecodeString(j.N)
		e, err2 := b64.DecodeString(j.E)
		exp := new(big.Int).SetBytes(e)
		if err1 != nil || err2 != nil || len(n) < 256 || !exp.IsInt64() || exp.Int64() < 3 || exp.Int64() > 1<<31-1 {
			return nil, false
		}
		return &rsa.PublicKey{N: new(big.Int).SetBytes(n), E: int(exp.Int64())}, true
	case "EC":
		x, err1 := b64.DecodeString(j.X)
		y, err2 := b64.DecodeString(j.Y)
		if err1 != nil || err2 != nil || j.Crv != "P-256" || len(x) != 32 || len(y) != 32 {
			return nil, false
		}
		k, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), append(append([]byte{4}, x...), y...))
		if err != nil {
			return nil, false
		}
		return k, true
	}
	return nil, false
}
