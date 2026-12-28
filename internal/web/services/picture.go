package services

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// The pictures a service has of its things, a film's cover, are fetched by this
// server and not by the page: a service on http cannot be drawn on a page on
// https, and its address is not for everybody a board is shared with.
//
// A reading names each picture by a code nobody can guess, made here from where
// it is. Holding the code is being allowed to see the picture: it is only given
// in a reading, to who may have that reading.

// PicturePath is where the page asks for a picture; its code follows.
const PicturePath = "/api/service/picture/"

// pictureTTL is longer than the longest time between two readings, each of which
// names its pictures again.
const pictureTTL = time.Hour

type picture struct {
	base, path   string
	header       http.Header
	internetOnly bool
}

var (
	pictures   = util.NewTTLCache[string, picture](pictureTTL, 8192)
	pictureKey = func() []byte {
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		return b
	}()
)

// Picture is the address the page draws a service's picture from. No credential
// goes with the request, so it is for what the service shows without one. It is
// fetched with the reach of the account this reading is for.
func Picture(ctx context.Context, base, path string, q url.Values) string {
	return PictureWith(ctx, base, path, q, nil)
}

// PictureWith is Picture for a service that asks for its credential before it
// shows one: this server sends it, and the page has only the code.
func PictureWith(ctx context.Context, base, path string, q url.Values, header http.Header) string {
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	p := picture{base, path, header, util.IsInternetOnly(ctx)}
	mac := hmac.New(sha256.New, pictureKey)
	mac.Write([]byte(strconv.FormatBool(p.internetOnly) + "\n" + base + path))
	// What one credential may see another may not: each has codes of its own.
	if len(header) > 0 {
		b, _ := json.Marshal(header)
		mac.Write(append([]byte("\n"), b...))
	}
	code := hex.EncodeToString(mac.Sum(nil))
	pictures.Put(code, p, nil)
	return PicturePath + code
}

// pictureTypes are the ones a page is given. The bytes say what a picture is, not
// the service; a drawing that can hold a script (SVG) is not among them.
var pictureTypes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true, "image/gif": true}

// FetchPicture brings the picture of a code, and what it is. ok is false for a
// code no reading gave, or not lately, and for what turns out not to be a picture.
func FetchPicture(ctx context.Context, code string) (data []byte, mime string, ok bool) {
	p, _, known := pictures.Get(code)
	if !known {
		return nil, "", false
	}
	if p.internetOnly {
		ctx = util.InternetOnly(ctx)
	} else {
		ctx = util.AnyNetwork(ctx)
	}
	ctx, cancel := context.WithTimeout(ctx, ReadTimeout)
	defer cancel()
	r, err := Call(ctx, p.base, Request{Path: p.path, Header: p.header})
	if err != nil || r.Status != http.StatusOK {
		return nil, "", false
	}
	mime = http.DetectContentType(r.Body)
	return r.Body, mime, pictureTypes[mime]
}
