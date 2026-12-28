package servicetest

import (
	"encoding/json"
	"os"
	"path/filepath"
	"regexp"
	"testing"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/services"
)

// Keys are the texts a service shows the reader: every label, hint, heading,
// question and state of its schema and of the views given.
func Keys(s services.Schema, views ...services.View) []string {
	var out []string
	add := func(texts ...string) {
		for _, t := range texts {
			if t != "" {
				out = append(out, t)
			}
		}
	}
	add(s.About, s.TogglesTitle)
	for _, f := range s.Fields {
		add(f.Label, f.Hint, f.Group)
		for _, c := range f.Choices {
			add(c.Label)
		}
	}
	for _, o := range s.Options {
		add(o.Label, o.Group)
	}
	for _, a := range s.Actions {
		add(a.Label, a.Menu, a.Busy, a.Done)
		for _, c := range a.Choices {
			add(c.Label)
		}
		if a.Confirm != nil {
			add(a.Confirm.Title, a.Confirm.Text, a.Confirm.Forever, a.Confirm.Button)
		}
	}
	for _, v := range views {
		add(v.Status.Text)
		for _, f := range v.Status.Facts {
			add(f.Label)
		}
		for _, k := range v.KPIs {
			add(k.Label)
		}
		for _, c := range v.Charts {
			add(c.Title)
			for _, sr := range c.Series {
				add(sr.Label)
			}
		}
		for _, l := range v.Lists {
			add(l.Title)
		}
		if v.Table != nil {
			add(v.Table.Columns...)
			for _, r := range v.Table.Rows {
				add(r.Label)
			}
		}
		if v.Runs != nil {
			add(v.Runs.Title)
		}
		for _, r := range v.Rows {
			add(r.Label)
			for _, x := range r.Values {
				add(x.Title, x.Text)
			}
			if r.Note != nil {
				add(r.Note.Title, r.Note.Text)
			}
		}
	}
	return out
}

var wordless = regexp.MustCompile(`^\P{L}+$`)

// CheckLocales fails for every text that is not a translation key present in
// each of the page's language tables, under root (web/public/locales). A text
// with no letters, a number ("5 rows") or an arrow, is the same in every
// language and passes.
func CheckLocales(t *testing.T, root string, keys []string) {
	t.Helper()
	files, _ := filepath.Glob(filepath.Join(root, "*.json"))
	if len(files) < 20 {
		t.Fatalf("found %d language tables under %s, want 20", len(files), root)
	}
	for _, file := range files {
		raw, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		var table map[string]string
		if err := json.Unmarshal(raw, &table); err != nil {
			t.Fatalf("%s: %v", file, err)
		}
		for _, key := range keys {
			if wordless.MatchString(key) {
				continue
			}
			if table[key] == "" {
				t.Errorf("%s: no text for %q", filepath.Base(file), key)
			}
		}
	}
}
