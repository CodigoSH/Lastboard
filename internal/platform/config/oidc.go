package config

import (
	"net/url"
	"strings"
)

// OIDC is signing in with an OpenID Connect provider — Authentik, Keycloak,
// Authelia and the like. It is off unless the operator names a provider.
type OIDC struct {
	Issuer       string
	ClientID     string
	ClientSecret string
	// Name is what the provider is called on screen.
	Name string
	// RedirectURL is where the provider sends the browser back. Empty means it
	// is worked out from the address each request arrives at.
	RedirectURL string
}

// OIDCCallbackPath is where the provider sends the browser back.
const OIDCCallbackPath = "/api/login/oidc/callback"

// Enabled says whether signing in with a provider is on.
func (o OIDC) Enabled() bool { return o.Issuer != "" }

func webAddress(s string) bool {
	u, err := url.Parse(s)
	return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != "" && u.RawQuery == "" && u.Fragment == ""
}

// OIDCRedirect is OIDC_REDIRECT_URL when it is an address, which also holds for
// a provider saved in the settings.
func OIDCRedirect(lookup func(string) (string, bool)) string {
	v, _ := lookup("OIDC_REDIRECT_URL")
	if v = strings.TrimSpace(v); webAddress(v) {
		return v
	}
	return ""
}

// ReadOIDC reads the settings and reports what cannot be used. A setting that
// cannot be read leaves signing in with a provider off rather than half on.
func ReadOIDC(lookup func(string) (string, bool)) (OIDC, []Problem) {
	read := func(name string) string {
		v, _ := lookup(name)
		return strings.TrimSpace(v)
	}
	o := OIDC{
		Issuer: read("OIDC_ISSUER"), ClientID: read("OIDC_CLIENT_ID"), ClientSecret: read("OIDC_CLIENT_SECRET"),
		Name: read("OIDC_NAME"), RedirectURL: read("OIDC_REDIRECT_URL"),
	}
	if o.Issuer == "" && o.ClientID == "" && o.ClientSecret == "" {
		return OIDC{}, nil
	}
	const off = "signing in with a provider stays off"
	var problems []Problem
	// The values of the client are never repeated in a report: one is a secret.
	switch {
	case o.Issuer == "":
		problems = append(problems, Problem{"OIDC_ISSUER", "", "is missing", off})
	case !webAddress(o.Issuer):
		problems = append(problems, Problem{"OIDC_ISSUER", o.Issuer, "is not an http or https address", off})
	case o.ClientID == "":
		problems = append(problems, Problem{"OIDC_CLIENT_ID", "", "is missing", off})
	case o.ClientSecret == "":
		problems = append(problems, Problem{"OIDC_CLIENT_SECRET", "", "is missing", off})
	}
	if len(problems) > 0 {
		return OIDC{}, problems
	}
	if o.Name == "" {
		o.Name = "OIDC"
	}
	if o.RedirectURL != "" && !webAddress(o.RedirectURL) {
		problems = append(problems, Problem{"OIDC_REDIRECT_URL", o.RedirectURL, "is not an http or https address", "the address of each request is used instead"})
		o.RedirectURL = ""
	}
	return o, problems
}
