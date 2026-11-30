package web

import (
	"bufio"
	"bytes"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/middleware"
	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// slowUpload sends a form to the whole server in two halves, with a pause in
// between longer than an ordinary body gets, and returns the answer. With no
// pause the second half is never sent, and it returns once the server has
// closed the connection: the answer comes first, and the connection is held for
// as long as the server goes on waiting for the rest of the body.
func slowUpload(t *testing.T, ts *httptest.Server, path, session string, pause time.Duration) (string, error) {
	t.Helper()
	var form bytes.Buffer
	mw := multipart.NewWriter(&form)
	for name, value := range map[string]string{"format": "dashy", "current_password": "not it"} {
		if err := mw.WriteField(name, value); err != nil {
			t.Fatal(err)
		}
	}
	for _, name := range []string{"file", "backup_file"} {
		part, err := mw.CreateFormFile(name, "conf.yml")
		if err != nil {
			t.Fatal(err)
		}
		io.WriteString(part, "sections:\n  - name: Media\n    items:\n      - title: Plex\n        url: https://plex.tv\n")
	}
	mw.Close()

	conn, err := net.Dial("tcp", ts.Listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	_ = conn.SetDeadline(time.Now().Add(6 * time.Second))
	cookies := "csrf_token=t"
	if session != "" {
		cookies += "; session_token=" + session
	}
	fmt.Fprintf(conn, "POST %s HTTP/1.1\r\nHost: x\r\nCookie: %s\r\nX-CSRF-Token: t\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n",
		path, cookies, mw.FormDataContentType(), form.Len())
	half := form.Len() / 2
	_, _ = conn.Write(form.Next(half))
	if pause > 0 {
		time.Sleep(pause)
		_, _ = conn.Write(form.Next(form.Len()))
	}

	answer := bufio.NewReader(conn)
	res, err := http.ReadResponse(answer, nil)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err == nil && pause == 0 {
		_, err = io.Copy(io.Discard, answer)
	}
	return fmt.Sprintf("%d %s", res.StatusCode, strings.TrimSpace(string(body))), err
}

func TestOnlyWhoMaySendAWholeFileIsGivenTheTimeForIt(t *testing.T) {
	body, upload := middleware.BodyReadTimeout, middleware.UploadReadTimeout
	middleware.BodyReadTimeout, middleware.UploadReadTimeout = 300*time.Millisecond, 5*time.Second
	t.Cleanup(func() { middleware.BodyReadTimeout, middleware.UploadReadTimeout = body, upload })

	srv := newTestServer(t, true)
	var admin int
	if err := srv.DB.QueryRow("SELECT id FROM users WHERE username = 'probe'").Scan(&admin); err != nil {
		t.Fatal(err)
	}
	session := util.SignToken(util.AccountSessionPayload(admin, 0), srv.sessionSecret, time.Now().Add(time.Hour))
	ts := httptest.NewServer(middleware.Recover(middleware.LimitBody(srv)))
	t.Cleanup(ts.Close)

	// The import answers with what it read; the restore, which asks for the
	// password again, with the refusal of the one in the form.
	for path, want := range map[string]string{
		"/api/import/parse":   "Plex",
		"/api/system/restore": "error.current_password_incorrect",
	} {
		got, err := slowUpload(t, ts, path, session, 900*time.Millisecond)
		if err != nil || !strings.Contains(got, want) {
			t.Errorf("%s, a slow upload by the administrator: %q, %v", path, got, err)
		}
		// Without a session the time is the ordinary one: a body that stops
		// is given up on long before an upload's time would run out.
		start := time.Now()
		got, _ = slowUpload(t, ts, path, "", 0)
		if !strings.HasPrefix(got, "401") && got != "" {
			t.Errorf("%s with no session: %q", path, got)
		}
		if time.Since(start) > 2*time.Second {
			t.Errorf("%s with no session held the connection for %s", path, time.Since(start))
		}
	}
}
