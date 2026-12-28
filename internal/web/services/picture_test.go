package services

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

func TestAPictureIsOnlyForWhoWasGivenItsCode(t *testing.T) {
	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		if len(r.Header["Authorization"])+len(r.Header["Cookie"]) > 0 {
			t.Error("a credential went with the picture")
		}
		switch r.URL.Path {
		case "/cover":
			// What it says it is does not count, and the query arrives as it was given.
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write([]byte("\x89PNG\r\n\x1a\n" + r.URL.Query().Get("tag")))
		case "/drawing":
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`))
		case "/page":
			w.Header().Set("Content-Type", "image/png")
			_, _ = w.Write([]byte("<html><script>alert(1)</script></html>"))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()
	ctx := context.Background()
	fetch := func(address string) (string, string, bool) {
		b, mime, ok := FetchPicture(ctx, strings.TrimPrefix(address, PicturePath))
		return string(b), mime, ok
	}
	cover := Picture(ctx, srv.URL, "/cover", url.Values{"tag": {"a&b"}})
	if b, mime, ok := fetch(cover); !ok || mime != "image/png" || !strings.HasSuffix(b, "a&b") {
		t.Errorf("the cover: %v %s %q", ok, mime, b)
	}
	if again := Picture(ctx, srv.URL, "/cover", url.Values{"tag": {"a&b"}}); again != cover {
		t.Error("the same picture has another address at the next reading, and the browser would ask for it again")
	}
	if strings.Contains(cover, "cover") || len(cover) != len(PicturePath)+64 {
		t.Errorf("the address says where it is, or can be guessed: %s", cover)
	}
	for _, path := range []string{"/drawing", "/page", "/gone"} {
		if _, mime, ok := fetch(Picture(ctx, srv.URL, path, nil)); ok {
			t.Errorf("%s was given as %s", path, mime)
		}
	}
	was := asked.Load()
	for _, code := range []string{"", "nothing", strings.Repeat("0", 64)} {
		if _, _, ok := FetchPicture(ctx, code); ok || asked.Load() != was {
			t.Errorf("code %q: %v", code, ok)
		}
	}
	// A service that asks for its key before it shows one: this server sends it, and
	// what one key sees has another address than what another does.
	var sent atomic.Value
	keyed := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent.Store(r.Header.Get("X-Api-Key"))
		_, _ = w.Write([]byte("\x89PNG\r\n\x1a\n"))
	}))
	defer keyed.Close()
	with := func(key string) string {
		return PictureWith(ctx, keyed.URL, "/photo", nil, http.Header{"X-Api-Key": {key}})
	}
	mine, theirs := with("mine"), with("theirs")
	if mine == theirs || mine == Picture(ctx, keyed.URL, "/photo", nil) || mine != with("mine") {
		t.Error("a picture's address does not depend on the key it is asked with")
	}
	for _, x := range []struct{ address, key string }{{mine, "mine"}, {theirs, "theirs"}} {
		if _, _, ok := fetch(x.address); !ok || sent.Load() != x.key || strings.Contains(x.address, x.key) {
			t.Errorf("asked with %v, and not with %s: %v", sent.Load(), x.key, ok)
		}
	}
	// The reach is the reading's: an account kept to the internet does not see
	// what is on the network, whoever holds the code, and has a code of its own.
	kept := Picture(util.InternetOnly(ctx), srv.URL, "/cover", url.Values{"tag": {"a&b"}})
	if _, _, ok := fetch(kept); ok || kept == cover || asked.Load() != was {
		t.Error("a picture on the local network reached an account kept to the internet")
	}
}
