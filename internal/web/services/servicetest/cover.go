package servicetest

import (
	"encoding/base64"
	"fmt"
	"strings"
)

// Cover is an invented cover for an invented title: the demo has no server to ask for one.
func Cover(title string) string {
	name, _, _ := strings.Cut(title, " · ")
	colours := [][2]string{{"#e07a5f", "#3d405b"}, {"#7b2cbf", "#10002b"}, {"#2a9d8f", "#14332f"}, {"#606c38", "#283618"}, {"#457b9d", "#1b2b3a"}, {"#dda15e", "#6b3e12"}, {"#0077b6", "#03045e"}, {"#c1121f", "#2b0306"}, {"#52b788", "#081c15"}}
	shapes := []string{
		`<circle cx="100" cy="105" r="52" fill="#fff" fill-opacity=".8"/><path d="M0 190L60 130L110 180L160 120L200 165V300H0Z" fill-opacity=".45"/>`,
		`<g fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="5"><circle cx="100" cy="110" r="22"/><circle cx="100" cy="110" r="46"/><circle cx="100" cy="110" r="70"/></g>`,
		`<path d="M0 150Q50 120 100 150T200 150V300H0Z" fill="#fff" fill-opacity=".25"/><path d="M0 180Q50 150 100 180T200 180V300H0Z" fill-opacity=".35"/><circle cx="150" cy="60" r="20" fill="#fff" fill-opacity=".85"/>`,
		`<path d="M40 60h18v120H40zM72 40h18v140H72zM104 80h18v100h-18zM136 55h18v125h-18z" fill="#fff" fill-opacity=".75"/>`,
	}
	sum := uint32(0)
	for _, c := range name {
		sum = sum*31 + uint32(c)
	}
	var lines []string
	for _, w := range strings.Fields(strings.ToUpper(name)) {
		if n := len(lines); n > 0 && len(lines[n-1])+len(w) < 11 {
			lines[n-1] += " " + w
		} else {
			lines = append(lines, w)
		}
	}
	text := ""
	for n, l := range lines {
		text += fmt.Sprintf(`<text x="100" y="%d">%s</text>`, 270-(len(lines)-1-n)*25, l)
	}
	c := colours[sum%uint32(len(colours))]
	return "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString(fmt.Appendf(nil,
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300"><linearGradient id="g" x2=".4" y2="1"><stop stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient><path fill="url(#g)" d="M0 0h200v300H0z"/>%s<g text-anchor="middle" font-family="sans-serif" font-weight="800" font-size="22" fill="#fff">%s</g></svg>`,
		c[0], c[1], shapes[sum/7%uint32(len(shapes))], text))
}
