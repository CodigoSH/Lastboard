package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// The three ways a Server Health widget can read another server.
const (
	remoteGlances = "glances"
	remoteNetdata = "netdata"
	remoteCustom  = "custom"
)

// remoteConfig is the part of a Server Health widget's content that says where
// its numbers come from. The credentials are not in it: they live in the
// widget's secret store, under "password" (Glances) and "header_value"
// (custom).
type remoteConfig struct {
	Source   string `json:"source"`
	URL      string `json:"url"`
	Username string `json:"username"`

	// Custom source: where each number sits in the JSON the server returns.
	HeaderName string `json:"header_name"`
	CPUPath    string `json:"cpu_path"`
	RAMPath    string `json:"ram_path"`
	RAMUsed    string `json:"ram_used_path"`
	RAMTotal   string `json:"ram_total_path"`
	TempPath   string `json:"temp_path"`
}

// remote says whether the configuration is another server's.
func (c remoteConfig) remote() bool {
	return c.Source == remoteGlances || c.Source == remoteNetdata || c.Source == remoteCustom
}

// Why a read failed, in terms the widget can explain.
var (
	errRemoteUnreachable  = errors.New("unreachable")
	errRemoteAuthRequired = errors.New("auth_required")
	errRemoteAuthRejected = errors.New("auth_rejected")
	errRemoteUnsupported  = errors.New("unsupported")
	errRemoteBadURL       = errors.New("invalid_url")
)

const remoteMaxBody = 2 * 1024 * 1024

// A reading is kept for a few seconds, so a board open in three tabs, or two
// widgets on one server, ask it once.
const remoteCacheTTL = 3 * time.Second

// remoteAsk is all that makes one reading another's. What is kept answers
// without asking the server, so it holds everything that goes into the request,
// and the reach it is made with: an account that may only reach the internet is
// answered neither with a reading of the local network nor, the other way
// round, is anybody else answered with its refusal.
type remoteAsk struct {
	config       remoteConfig
	secret       string
	internetOnly bool
	want         remoteWant
}

// askOf is the question a configuration asks, made with the reach ctx has.
func askOf(ctx context.Context, c remoteConfig, secret string, want remoteWant) remoteAsk {
	return remoteAsk{c, secret, util.IsInternetOnly(ctx), want}
}

var remoteCache = util.NewTTLCache[remoteAsk, RemoteStats](remoteCacheTTL, 256)

// readRemote returns the numbers for one configured server. secret is the
// widget's stored password (Glances) or header value (custom).
func readRemote(ctx context.Context, c remoteConfig, secret string, want remoteWant) (RemoteStats, error) {
	base, err := remoteBase(c.URL)
	if err != nil {
		return RemoteStats{}, err
	}
	key := askOf(ctx, c, secret, want)
	if stats, err, ok := remoteCache.Get(key); ok {
		return stats, err
	}

	var stats RemoteStats
	switch c.Source {
	case remoteGlances:
		stats, err = readGlances(ctx, base, c.Username, secret, want)
	case remoteNetdata:
		stats, err = readNetdata(ctx, base, want)
	case remoteCustom:
		stats, err = readCustom(ctx, base, c, secret)
	default:
		err = errRemoteUnsupported
	}

	// A page closed in the middle of the reading says nothing of the server:
	// kept, the next page was told it could not be reached.
	if ctx.Err() == nil {
		remoteCache.Put(key, stats, err)
	}
	return stats, err
}

// remoteBase validates the address. Pointing at your own network is the
// product; the instance metadata service is not — see util.IsCloudMetadataHost.
func remoteBase(raw string) (string, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return "", errRemoteBadURL
	}
	if util.IsCloudMetadataHost(u.Hostname()) {
		return "", errRemoteBadURL
	}
	u.RawQuery, u.Fragment = "", ""
	return strings.TrimRight(u.String(), "/"), nil
}

type remoteReply struct {
	status int
	body   []byte
}

func remoteGet(ctx context.Context, target string, setup func(*http.Request)) (remoteReply, error) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return remoteReply{}, errRemoteBadURL
	}
	req.Header.Set("Accept", "application/json")
	if setup != nil {
		setup(req)
	}
	resp, err := apiWidgetClient.Do(req)
	if err != nil {
		return remoteReply{}, errRemoteUnreachable
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, remoteMaxBody))
	if err != nil {
		return remoteReply{}, errRemoteUnreachable
	}
	return remoteReply{status: resp.StatusCode, body: body}, nil
}

// readGlances tries the current API (4) and falls back to the previous one (3),
// which a server still on Glances 3 answers with a 404 for /api/4. The
// credentials are sent with Basic auth when a password is stored; the user name
// defaults to "glances", which is what Glances itself uses.
func readGlances(ctx context.Context, base, user, password string, want remoteWant) (RemoteStats, error) {
	if user == "" {
		user = "glances"
	}
	setup := func(r *http.Request) {
		if password != "" {
			r.SetBasicAuth(user, password)
		}
	}
	for _, version := range []string{"4", "3"} {
		root := fmt.Sprintf("%s/api/%s", base, version)
		quick, err := remoteGet(ctx, root+"/quicklook", setup)
		if err != nil {
			return RemoteStats{}, err
		}
		switch {
		case quick.status == http.StatusNotFound && version == "4":
			continue
		case quick.status == http.StatusUnauthorized && password == "":
			return RemoteStats{}, errRemoteAuthRequired
		case quick.status == http.StatusUnauthorized, quick.status == http.StatusForbidden:
			return RemoteStats{}, errRemoteAuthRejected
		case quick.status != http.StatusOK:
			return RemoteStats{}, errRemoteUnsupported
		}
		cpu, mem, ok := parseGlancesQuicklook(quick.body)
		if !ok {
			return RemoteStats{}, errRemoteUnsupported
		}
		out := RemoteStats{CPU: cpu, RAM: mem, Source: remoteGlances, Version: version}
		// The rest is optional: a server may not run the plugin, or have nothing
		// to say. Asked all at once, each for a field of its own.
		var wg sync.WaitGroup
		also := func(wanted bool, plugin string, take func(body []byte)) {
			if !wanted {
				return
			}
			wg.Go(func() {
				if r, err := remoteGet(ctx, root+"/"+plugin, setup); err == nil && r.status == http.StatusOK {
					take(r.body)
				}
			})
		}
		also(true, "sensors", func(b []byte) { out.Temp = parseGlancesSensors(b) })
		also(want.disk, "fs", func(b []byte) { out.Disk = parseGlancesDisk(b) })
		also(want.load || want.cores, "load", func(b []byte) {
			load, loads := parseGlancesLoad(b)
			if want.load {
				out.Load = load
			}
			if want.cores {
				out.Loads = loads
			}
		})
		also(want.disks, "fs", func(b []byte) { out.Disks = parseGlancesDisks(b) })
		also(want.net, "network", func(b []byte) { out.NetRx, out.NetTx = parseGlancesNetwork(b) })
		also(want.uptime, "uptime", func(b []byte) { out.Uptime = parseGlancesUptime(b) })
		// Version 3 only gives every process there is, command lines and all.
		also(want.processes && version == "4", "processlist/top/30", func(b []byte) {
			out.Processes = parseGlancesProcesses(b, glancesCores(quick.body))
		})
		wg.Wait()
		if want.cores {
			out.Cores = glancesCoreUse(quick.body)
		}
		return out, nil
	}
	return RemoteStats{}, errRemoteUnsupported
}

func readNetdata(ctx context.Context, base string, want remoteWant) (RemoteStats, error) {
	r, err := remoteGet(ctx, base+"/api/v1/allmetrics?format=json", nil)
	if err != nil {
		return RemoteStats{}, err
	}
	switch {
	case r.status == http.StatusUnauthorized, r.status == http.StatusForbidden:
		return RemoteStats{}, errRemoteAuthRejected
	case r.status != http.StatusOK:
		return RemoteStats{}, errRemoteUnsupported
	}
	stats, ok := parseNetdataAllmetrics(r.body, want)
	if !ok {
		return RemoteStats{}, errRemoteUnsupported
	}
	stats.Source = remoteNetdata
	return stats, nil
}

// readCustom reads any JSON endpoint: the user says where each number is. RAM
// is either one percentage, or used and total (in whatever unit, as long as it
// is the same for both).
func readCustom(ctx context.Context, base string, c remoteConfig, secret string) (RemoteStats, error) {
	r, err := remoteGet(ctx, base, func(req *http.Request) {
		if c.HeaderName != "" && secret != "" && !util.IsForbiddenOutboundHeader(c.HeaderName) {
			req.Header.Set(c.HeaderName, secret)
		}
	})
	if err != nil {
		return RemoteStats{}, err
	}
	switch {
	case r.status == http.StatusUnauthorized, r.status == http.StatusForbidden:
		return RemoteStats{}, errRemoteAuthRejected
	case r.status != http.StatusOK:
		return RemoteStats{}, errRemoteUnsupported
	}
	var data any
	if json.Unmarshal(r.body, &data) != nil {
		return RemoteStats{}, errRemoteUnsupported
	}
	num := func(path string) (float64, bool) {
		if strings.TrimSpace(path) == "" {
			return 0, false
		}
		switch v := extractPath(data, strings.TrimSpace(path)).(type) {
		case float64:
			return v, true
		case string:
			var f float64
			if _, err := fmt.Sscanf(strings.TrimSpace(strings.TrimSuffix(v, "%")), "%g", &f); err == nil {
				return f, true
			}
		}
		return 0, false
	}
	out := RemoteStats{Source: remoteCustom}
	if v, ok := num(c.CPUPath); ok {
		out.CPU = pct(v)
	}
	if v, ok := num(c.RAMPath); ok {
		out.RAM = pct(v)
	} else if used, ok := num(c.RAMUsed); ok {
		if total, ok := num(c.RAMTotal); ok && total > 0 {
			out.RAM = pct(used / total * 100)
		}
	}
	if v, ok := num(c.TempPath); ok && v > 0 {
		out.Temp = round1(v)
	}
	if out.CPU == nil && out.RAM == nil && out.Temp == nil {
		return RemoteStats{}, errRemoteUnsupported
	}
	return out, nil
}
