package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// What is kept answers without asking the server, so whatever would have changed
// the request, or refused it, has to keep the answers apart.

func TestAKeptRemoteReadingIsNotHandedAcrossReach(t *testing.T) {
	netdata := func(t *testing.T) remoteConfig {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Write([]byte(`{"system.cpu":{"dimensions":{"user":{"value":5}}},"system.ram":{"dimensions":{"used":{"value":1},"free":{"value":3}}}}`))
		}))
		t.Cleanup(srv.Close)
		return remoteConfig{Source: remoteNetdata, URL: srv.URL}
	}
	home := context.Background()
	outside := util.InternetOnly(context.Background())

	t.Run("read with the local network first", func(t *testing.T) {
		c := netdata(t)
		if _, err := readRemote(home, c, "", remoteWant{}); err != nil {
			t.Fatalf("with the local network: %v", err)
		}
		if got, err := readRemote(outside, c, "", remoteWant{}); err == nil {
			t.Errorf("an account without the local network was given %+v", got)
		}
	})
	t.Run("refused first", func(t *testing.T) {
		c := netdata(t)
		if _, err := readRemote(outside, c, "", remoteWant{}); err == nil {
			t.Fatal("without the local network the server was reached")
		}
		if _, err := readRemote(home, c, "", remoteWant{}); err != nil {
			t.Errorf("another account was handed the refusal: %v", err)
		}
	})
}

func TestARemoteReadingIsSharedOnlyByTheSameRequest(t *testing.T) {
	asked := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		if r.Header.Get("X-Key") != "right" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Write([]byte(`{"cpu":5}`))
	}))
	t.Cleanup(srv.Close)
	c := remoteConfig{Source: remoteCustom, URL: srv.URL, HeaderName: "X-Key", CPUPath: "cpu"}

	for range 2 {
		if _, err := readRemote(context.Background(), c, "right", remoteWant{}); err != nil {
			t.Fatal(err)
		}
	}
	if asked != 1 {
		t.Errorf("the same request twice asked the server %d times", asked)
	}
	if _, err := readRemote(context.Background(), c, "wrong", remoteWant{}); err == nil {
		t.Error("another secret was given the reading")
	}
}

func TestKeptProxmoxPermissionsAreNotHandedToAnotherAsker(t *testing.T) {
	asked := 0
	pve := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		if r.Header.Get("Authorization") != "PVEAPIToken=u@pve!dash=right" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Write([]byte(`{"data":{"/":{"VM.Audit":1,"Sys.Audit":1,"VM.PowerMgmt":1}}}`))
	}))
	t.Cleanup(pve.Close)
	ForgetProxmoxCapsForTest()
	t.Cleanup(ForgetProxmoxCapsForTest)
	good := proxmoxConfig{URL: pve.URL, TokenID: "u@pve!dash", Secret: "right", Insecure: true}

	for range 2 {
		caps, err := cachedCaps(context.Background(), good)
		if err != nil || !caps.PowerMgmt {
			t.Fatalf("%+v %v", caps, err)
		}
	}
	if asked != 1 {
		t.Errorf("the same request twice asked the host %d times", asked)
	}

	wrong, strict := good, good
	wrong.Secret = "made-up"
	strict.Insecure = false
	for name, ask := range map[string]struct {
		ctx context.Context
		cfg proxmoxConfig
	}{
		"a made-up secret":                     {context.Background(), wrong},
		"an account without the local network": {util.InternetOnly(context.Background()), good},
		"one that wants a valid certificate":   {context.Background(), strict},
	} {
		if caps, err := cachedCaps(ask.ctx, ask.cfg); err == nil {
			t.Errorf("%s was given %+v", name, caps)
		}
	}
}
