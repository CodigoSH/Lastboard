package api

import (
	"errors"
	"fmt"
	"runtime/debug"
	"strings"
	"testing"
	"unicode/utf8"
)

// An import is read whole into memory and answered whole, so what a small file
// can be made to stand for has to be bounded: one that unfolds without limit
// takes the server down with it.

// doubling is a Homepage file in which every group holds the one before it
// twice, so n lines of it stand for 2^n bookmarks.
func doubling(n int) string {
	var b strings.Builder
	b.WriteString("- G0: &a0\n    - x: {href: \"http://a.test\"}\n")
	for i := 1; i <= n; i++ {
		fmt.Fprintf(&b, "- G%d: &a%d\n    - a: *a%d\n    - b: *a%d\n", i, i, i-1, i-1)
	}
	return b.String()
}

func TestAnImportThatUnfoldsWithoutLimitIsRefused(t *testing.T) {
	big := strings.Repeat("a", 1<<20)
	again := func(line string) string { return strings.Repeat(line, 40) }
	cases := map[string]struct{ format, doc string }{
		"an alias inside what it names": {"homepage-services", "- G: &a\n    - H: *a\n"},
		"aliases that double":           {"homepage-services", doubling(17)},
		"a long text said again, homepage": {"homepage-services", "- G:\n    - x: {href: \"http://a.test\", description: &big " +
			big + "}\n" + again("    - y: {href: \"http://a.test\", description: *big}\n")},
		"a long text said again, dashy": {"dashy", "sections:\n- name: S\n  items:\n  - {url: \"http://a.test\", description: &big " +
			big + "}\n" + again("  - {url: \"http://a.test\", description: *big}\n")},
		"a long text said again, native": {"native", "dashboards:\n- name: D\n  items:\n  - {url: \"http://a.test\", description: &big " +
			big + "}\n" + again("  - {url: \"http://a.test\", description: *big}\n")},
		"groups nested without end": {"homepage-services", "[" + strings.Repeat("{g: [", 200) +
			"{x: {href: \"http://a.test\"}}" + strings.Repeat("]}", 200) + "]"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			// A walk that follows a cycle again ends here at once, not when the
			// machine is out of memory.
			defer debug.SetMaxStack(debug.SetMaxStack(4 << 20))

			cfg, err := parseAs(c.format, []byte(c.doc))

			if err == nil {
				t.Fatalf("read as %d bookmarks", len(cfg.Dashboards[0].Items))
			}
		})
	}
}

// Anchors are ordinary YAML and people use them to avoid repeating themselves.
func TestAnImportThatUsesAnchorsIsStillRead(t *testing.T) {
	doc := "- G:\n    - one: &d {href: \"http://a.test\", icon: plex}\n    - two: *d\n- Again: &g\n    - three: *d\n- Twice: *g\n"

	cfg, err := parseAs("homepage-services", []byte(doc))

	if err != nil || len(cfg.Dashboards[0].Items) != 4 {
		t.Fatalf("cfg=%+v err=%v", cfg, err)
	}
}

// A group's name is written again beside every bookmark in it, and again inside
// the name of every group under it.
func TestAGroupNameIsCutToWhatATitleCanUse(t *testing.T) {
	long := strings.Repeat("ñ", 500)
	cases := map[string]struct{ format, doc string }{
		"homepage": {"homepage-services", "- " + long + ":\n    - x: {href: \"http://a.test\"}\n    - " + long +
			":\n        - y: {href: \"http://b.test\"}\n"},
		"dashy": {"dashy", "sections:\n- name: " + long + "\n  items:\n  - {url: \"http://a.test\", subItems: [{url: \"http://b.test\"}]}\n"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			cfg, err := parseAs(c.format, []byte(c.doc))
			if err != nil {
				t.Fatal(err)
			}
			items := cfg.Dashboards[0].Items
			if len(items) != 2 {
				t.Fatalf("%d items", len(items))
			}
			for _, it := range items {
				if n := utf8.RuneCountInString(it.Group); n != 200 || !utf8.ValidString(it.Group) {
					t.Errorf("group name is %d characters, valid=%v", n, utf8.ValidString(it.Group))
				}
			}
		})
	}
}

// Reading a file into nodes costs many times its size in memory, before there is
// anything to look at, so a file with too many parts is not read at all. Every
// part of a YAML file needs one of these in front of it.
func TestAFileWithTooManyPartsIsNotRead(t *testing.T) {
	for _, mark := range []string{",", ":", "[", "{", "-", "?", "\n", "\r", "\u0085", "\u2028", "\u2029"} {
		t.Run(fmt.Sprintf("%q", mark), func(t *testing.T) {
			// Not YAML at all: read first, it would fail on its syntax instead.
			_, err := yamlDocument([]byte("]" + strings.Repeat(mark, maxYAMLMarks+1)))

			if !errors.Is(err, errImportTooLarge) {
				t.Fatalf("err = %v", err)
			}
		})
	}
	// The format is guessed by reading the file too.
	dense := "sections: [" + strings.Repeat("a,", maxYAMLMarks) + "a]"
	if got := detectFormat([]byte(dense)); got != "" {
		t.Errorf("a file with too many parts was read to guess its format: %q", got)
	}
}

// An export with its icons inside is large and has few parts.
func TestALargeExportIsStillRead(t *testing.T) {
	var b strings.Builder
	b.WriteString("version: 1\ndashboards:\n  - name: D\n    items:\n")
	for i := range 20_000 {
		fmt.Fprintf(&b, "      - type: bookmark\n        title: Item %d\n        url: https://some-host.example.test:8443/a-path?q=%d\n"+
			"        icon: /api/icons/%064d\n        group: A group\n", i, i, i%100)
	}
	b.WriteString("icons:\n")
	picture := strings.Repeat("QUJD", 60_000)
	for i := range 100 {
		fmt.Fprintf(&b, "  /api/icons/%064d: data:image/png;base64,%s\n", i, picture)
	}
	if b.Len() < 24<<20 {
		t.Fatalf("only %d bytes: this proves nothing", b.Len())
	}

	cfg, err := parseAs("auto", []byte(b.String()))

	if err != nil || len(cfg.Dashboards[0].Items) != 20_000 || len(cfg.Icons) != 100 {
		t.Fatalf("err=%v", err)
	}
}
