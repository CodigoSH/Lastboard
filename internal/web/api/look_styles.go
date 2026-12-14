package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"unicode/utf8"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
)

/*
The styles an account saved to give its widgets, bookmarks and sections.

A style is a name, the kind of tile it was saved from and a look, written as a
tile's own content writes one. One saved before styles had a kind has none, and
is offered to all of them. The list is kept whole, as it was sent: what a look may say is decided where it is
drawn, by the same reader the board's tiles go through. Here it is only bounded.
*/

const lookStylesKey = "look_styles"

const (
	maxLookStyles        = 50
	maxLookStyleName     = 40
	maxLookStylesRequest = 32 * 1024
)

type lookStyle struct {
	Name    string          `json:"name"`
	Kind    string          `json:"kind,omitempty"`
	Content json.RawMessage `json:"content"`
}

type LookStylesHandler struct{ store *UserSettings }

func NewLookStylesHandler(store *UserSettings) *LookStylesHandler {
	return &LookStylesHandler{store: store}
}

func validLookStyle(s lookStyle) bool {
	name := strings.TrimSpace(s.Name)
	var content map[string]json.RawMessage
	switch s.Kind {
	case "", "widget", "bookmark", "section":
	default:
		return false
	}
	return name != "" && utf8.RuneCountInString(name) <= maxLookStyleName &&
		json.Unmarshal(s.Content, &content) == nil && content != nil
}

// GET /api/look-styles — { "styles": [...] }
//
// A list that could not be read is an error, never an empty one: the window
// saves the list whole, and would save over it.
func (h *LookStylesHandler) Get(w http.ResponseWriter, r *http.Request) {
	raw, found, err := h.store.Lookup(middleware.GetUserIDFromContext(r), lookStylesKey)
	if err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	styles := []lookStyle{}
	// What a restore brought and is no list reads as none saved.
	if found && json.Unmarshal([]byte(raw), &styles) != nil {
		styles = []lookStyle{}
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"styles": styles})
}

// PUT /api/look-styles — { "styles": [...] }, the whole list.
func (h *LookStylesHandler) Put(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, maxLookStylesRequest)
	var in struct {
		Styles []lookStyle `json:"styles"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Styles == nil || len(in.Styles) > maxLookStyles {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	for _, s := range in.Styles {
		if !validLookStyle(s) {
			http.Error(w, "general.invalid_input", http.StatusBadRequest)
			return
		}
	}
	blob, err := json.Marshal(in.Styles)
	if err != nil {
		http.Error(w, "general.invalid_input", http.StatusBadRequest)
		return
	}
	if err := h.store.Set(middleware.GetUserIDFromContext(r), lookStylesKey, string(blob)); err != nil {
		http.Error(w, "general.db_error", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
