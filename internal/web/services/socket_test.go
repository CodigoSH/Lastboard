package services

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// talking is a server that opens the WebSocket and hands the conversation over.
func talking(t *testing.T, talk func(conn io.ReadWriter)) string {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, _, err := w.(http.Hijacker).Hijack()
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		sum := sha1.Sum([]byte(r.Header.Get("Sec-WebSocket-Key") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
		fmt.Fprintf(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", base64.StdEncoding.EncodeToString(sum[:]))
		talk(conn)
	}))
	t.Cleanup(srv.Close)
	return srv.URL
}

func dial(t *testing.T, url string) *Socket {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	s, err := Dial(ctx, url, "/ws")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}

// heard is the frame a client sent, unmasked.
func heard(r io.Reader) (kind byte, masked bool, data []byte) {
	head := make([]byte, 2)
	io.ReadFull(r, head)
	n := uint64(head[1] & 0x7F)
	if n == 126 {
		b := make([]byte, 2)
		io.ReadFull(r, b)
		n = uint64(binary.BigEndian.Uint16(b))
	} else if n == 127 {
		b := make([]byte, 8)
		io.ReadFull(r, b)
		n = binary.BigEndian.Uint64(b)
	}
	mask := make([]byte, 4)
	io.ReadFull(r, mask)
	data = make([]byte, n)
	io.ReadFull(r, data)
	for i := range data {
		data[i] ^= mask[i%4]
	}
	return head[0], head[1]&0x80 != 0, data
}

func TestAMessageOfAnySizeGoesAndComes(t *testing.T) {
	for _, n := range []int{10, 126, 5000, 70000} {
		url := talking(t, func(conn io.ReadWriter) {
			kind, masked, data := heard(conn)
			if kind != 0x81 || !masked {
				t.Errorf("a message of %d went as %x, masked %v", n, kind, masked)
			}
			// It comes back in pieces, with a ping in the middle.
			half := len(data) / 2
			conn.Write(append(binary.BigEndian.AppendUint64([]byte{0x01, 127}, uint64(half)), data[:half]...))
			conn.Write([]byte{0x89, 2, 'h', 'i'})
			conn.Write(append(binary.BigEndian.AppendUint64([]byte{0x80, 127}, uint64(len(data)-half)), data[half:]...))
			if kind, _, data := heard(conn); kind != 0x8A || string(data) != "hi" {
				t.Errorf("a ping was answered with %x %q", kind, data)
			}
		})
		s := dial(t, url)
		sent := strings.Repeat("ñ", n)
		if err := s.Send(sent); err != nil {
			t.Fatal(err)
		}
		var got string
		if err := s.Receive(&got); err != nil || got != sent {
			t.Errorf("%d letters: %v, %d back", n, err, len(got))
		}
	}
}

func TestWhatIsNotAMessageIsRefused(t *testing.T) {
	huge := binary.BigEndian.AppendUint64([]byte{0x81, 127}, maxMessage+1)
	// Pieces that are each within the limit, and together are not.
	piece := append(binary.BigEndian.AppendUint64([]byte{0x01, 127}, maxMessage/2+1), bytes.Repeat([]byte(" "), maxMessage/2+1)...)
	more := append([]byte{0x00}, piece[1:]...)
	for name, c := range map[string]struct {
		frames []byte
		want   error
	}{
		"huge": {huge, ErrUnsupported}, "huge in pieces": {append(bytes.Clone(piece), more...), ErrUnsupported},
		"negative":    {binary.BigEndian.AppendUint64([]byte{0x81, 127}, 1<<63), ErrUnsupported},
		"overflowing": {binary.BigEndian.AppendUint64([]byte{0x01, 1, ' ', 0x80, 127}, 1<<64-1), ErrUnsupported},
		"binary":      {[]byte{0x82, 1, 'x'}, ErrUnsupported}, "masked": {[]byte{0x81, 0x81, 0, 0, 0, 0, '1'}, ErrUnsupported},
		"compressed": {[]byte{0xC1, 1, '1'}, ErrUnsupported}, "not JSON": {[]byte{0x81, 1, 'x'}, ErrUnsupported},
		"goodbye": {[]byte{0x88, 0}, ErrUnreachable}, "cut": {[]byte{0x81, 9, '1'}, ErrUnreachable},
	} {
		s := dial(t, talking(t, func(conn io.ReadWriter) { conn.Write(c.frames) }))
		var v any
		if err := s.Receive(&v); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", name, err, c.want)
		}
	}
}

func TestASocketThatSaysNothingEndsWithItsTime(t *testing.T) {
	release := make(chan struct{})
	defer close(release)
	url := talking(t, func(io.ReadWriter) { <-release })
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	s, err := Dial(ctx, url, "/ws")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	done := make(chan error, 1)
	go func() { var v any; done <- s.Receive(&v) }()
	select {
	case err := <-done:
		if !errors.Is(err, ErrUnreachable) {
			t.Errorf("it ended with %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("it is still waiting")
	}
}

func TestWhatDoesNotOpen(t *testing.T) {
	plain := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "{}") }))
	defer plain.Close()
	wrong := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, _, _ := w.(http.Hijacker).Hijack()
		defer conn.Close()
		io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: bm8=\r\n\r\n")
	}))
	defer wrong.Close()
	for name, url := range map[string]string{"a page": plain.URL, "another key": wrong.URL} {
		if _, err := Dial(context.Background(), url, "/ws"); !errors.Is(err, ErrUnsupported) {
			t.Errorf("%s: %v", name, err)
		}
	}
	// An account that only reaches the internet does not reach the network by this door either.
	url := talking(t, func(io.ReadWriter) { t.Error("it reached the local network") })
	if _, err := Dial(util.InternetOnly(context.Background()), url, "/ws"); !errors.Is(err, ErrLocalNetwork) {
		t.Errorf("internet only: %v", err)
	}
}
