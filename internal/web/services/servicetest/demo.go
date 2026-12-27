package servicetest

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// The demo has no server, so what its service widgets show is made here, by
// the adapters themselves reading a made-up service, and kept beside the page
// in web/src/services/demoServices/. Each adapter's test writes its file with
// LASTBOARD_UPDATE_DEMO=1 and otherwise fails when the file is no longer what
// the adapter makes, so the demo cannot drift from the real widget.

// DemoDir is where the demo's files are, from an adapter's package directory.
var DemoDir = filepath.Join("..", "..", "..", "..", "web", "src", "services", "demoServices")

// timeKeys are the fields that hold a moment: they change with every run, and
// the demo moves them to the visit's own time anyway.
var timeKeys = map[string]bool{"times": true, "until": true, "at": true, "anchor": true}

// Demo writes data as the demo file name, or checks that the file holds it.
func Demo(t *testing.T, name string, data any) {
	t.Helper()
	b, err := json.Marshal(data)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := json.Indent(&out, b, "", " "); err != nil {
		t.Fatal(err)
	}
	out.WriteByte('\n')
	path := filepath.Join(DemoDir, name)
	if os.Getenv("LASTBOARD_UPDATE_DEMO") != "" {
		if err := os.WriteFile(path, out.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	saved, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v: write it with LASTBOARD_UPDATE_DEMO=1", err)
	}
	if !reflect.DeepEqual(timeless(t, saved), timeless(t, out.Bytes())) {
		t.Fatalf("%s is not what the adapter shows now: write it again with LASTBOARD_UPDATE_DEMO=1", path)
	}
}

func timeless(t *testing.T, b []byte) any {
	t.Helper()
	var v any
	if err := json.Unmarshal(b, &v); err != nil {
		t.Fatal(err)
	}
	var walk func(any)
	walk = func(x any) {
		switch x := x.(type) {
		case map[string]any:
			if x["kind"] == "since" || x["kind"] == "until" {
				x["value"] = nil
			}
			for k, v := range x {
				if timeKeys[k] {
					x[k] = nil
					continue
				}
				walk(v)
			}
		case []any:
			for _, v := range x {
				walk(v)
			}
		}
	}
	walk(v)
	return v
}
