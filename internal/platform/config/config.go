// Package config checks the environment Lastboard was started with.
//
// The variables themselves are read where they are used. What is missing
// without this is any sign that a value was wrong: every setting here falls
// back to a default when it cannot be understood, so TRUST_PROXY=True — a
// capital letter — silently means false, and everyone behind the proxy shares
// one address, one rate-limit bucket and one lockout. The setting looks set.
// Nothing says otherwise.
//
// So the values are checked once at startup and anything unusable is reported,
// naming the variable, what was found and what will be used instead.
package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
)

// Problem is one setting that will not be used as written.
type Problem struct {
	Variable string
	Value    string
	Reason   string
	Effect   string
}

func (p Problem) String() string {
	return fmt.Sprintf("%s=%q %s; %s", p.Variable, p.Value, p.Reason, p.Effect)
}

// Check reports the settings that are present but unusable. A variable that is
// not set at all is not a problem: that is what defaults are for.
func Check(lookup func(string) (string, bool)) []Problem {
	var problems []Problem

	report := func(variable, value, reason, effect string) {
		problems = append(problems, Problem{variable, value, reason, effect})
	}

	// TRUST_PROXY is compared against the exact string "true" at its call
	// sites, so anything else means off — including "True", "yes" and "1",
	// which is what someone writing them expected to mean on.
	if value, ok := lookup("TRUST_PROXY"); ok && value != "true" && value != "false" && value != "" {
		report("TRUST_PROXY", value, "is not \"true\" or \"false\"", "it will be treated as false")
	}
	if value, ok := lookup("DEMO_ONLY"); ok {
		if _, known := demoValue(value); !known {
			report("DEMO_ONLY", value, "is not \"true\" or \"false\"", "it will be treated as false")
		}
	}

	if value, ok := lookup("PORT"); ok && value != "" {
		if port, err := strconv.Atoi(value); err != nil || port < 1 || port > 65535 {
			report("PORT", value, "is not a port number", "the server will fail to listen")
		}
	}

	for variable, effect := range map[string]string{
		"TRUST_PROXY_HOPS":   "the built-in default will be used",
		"MAX_ITEMS_PER_USER": "the built-in default will be used",
		"PUID":               "the server will not start as root with it",
		"PGID":               "the server will not start as root with it",
	} {
		if value, ok := lookup(variable); ok && value != "" {
			if n, err := strconv.Atoi(value); err != nil || n < 0 {
				report(variable, value, "is not a whole number", effect)
			}
		}
	}

	if value, ok := lookup("LOG_FORMAT"); ok && value != "" && value != "json" && value != "text" {
		report("LOG_FORMAT", value, "is neither \"json\" nor \"text\"", "logs will be plain text")
	}

	// Signing in through a proxy reads three settings together.
	_, proxyProblems := ReadAuthProxy(lookup)
	problems = append(problems, proxyProblems...)
	// And signing in with a provider, its own.
	_, oidcProblems := ReadOIDC(lookup)
	problems = append(problems, oidcProblems...)

	return problems
}

// DemoOnly says whether this server is only the demo. The usual ways of writing
// yes count: a demo started as an ordinary server by a capital letter would have
// its first-run setup open to whoever arrives first.
func DemoOnly() bool {
	on, _ := demoValue(os.Getenv("DEMO_ONLY"))
	return on
}

func demoValue(value string) (on, known bool) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "true", "1", "yes", "on":
		return true, true
	case "false", "0", "no", "off", "":
		return false, true
	}
	return false, false
}

// CheckEnvironment checks the process's own environment.
func CheckEnvironment() []Problem {
	return Check(os.LookupEnv)
}
