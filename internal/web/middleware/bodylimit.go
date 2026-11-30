package middleware

import "net/http"

// maxRequestBody is the ceiling for any request body, applied to every route.
//
// It sits above every legitimate upload but the two whole-file ones, which have
// ceilings of their own (see routeLimits), so it never interferes with a
// handler that declares its own, much tighter, limit. It exists for the ones that forget: without it a handler that
// decodes a body with no cap will read whatever the caller sends, for as long
// as they care to keep sending it.
//
// A handler needing something different still says so itself with
// http.MaxBytesReader; the smaller of the two applies, which is the useful way
// round. Raising a route above this ceiling means giving it one in routeLimits.
const maxRequestBody = 16 << 20 // 16 MiB

// MaxBackupBytes is the largest backup there is: one is not handed out larger
// than a restore takes. A few accounts with large pictures, and the stored
// icons, run to tens of megabytes, and a protected file is a third larger.
const MaxBackupBytes = 64 << 20

// MaxImportBytes bounds the file an import reads. The ceiling is for a native
// export, which carries its icons inside it as data: URIs.
const MaxImportBytes = 32 << 20

// formOverhead is what a multipart form adds around the file it carries.
const formOverhead = 1 << 20

// routeLimits are the routes that receive a whole file, with their ceilings.
var routeLimits = map[string]int64{
	"/api/system/restore": MaxBackupBytes + formOverhead,
	"/api/import/parse":   MaxImportBytes + formOverhead,
}

// LimitBody caps the request body of every route. It is a backstop, not a
// substitute for a handler stating what it is willing to accept.
func LimitBody(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Body != nil && r.Body != http.NoBody {
			limit := int64(maxRequestBody)
			if own, ok := routeLimits[r.URL.Path]; ok {
				limit = own
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		next.ServeHTTP(w, r)
	})
}
