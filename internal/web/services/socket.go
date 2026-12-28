package services

import (
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"git.codigosh.com/CodigoSH/Lastboard/internal/web/util"
)

// Some services say certain things only over a WebSocket. This is as much of one
// as asking and being answered takes: text messages of JSON, one at a time. It
// goes through the same client as every other call, so the reach of the asking
// account, the certificates and the redirects are treated alike.

// maxMessage is what one message may weigh, however many frames it comes in.
const maxMessage = 16 << 20

// The frames there are (RFC 6455, 5.2).
const (
	frameMore  = 0x0
	frameText  = 0x1
	frameClose = 0x8
	framePing  = 0x9
	framePong  = 0xA
)

// Socket is an open conversation. Only one goroutine may use it.
type Socket struct {
	conn io.ReadWriteCloser
	stop func() bool
}

// Dial opens a WebSocket at a path of the service at base. It lasts until Close,
// or until ctx is over.
func Dial(ctx context.Context, base, path string) (*Socket, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
	if err != nil {
		return nil, ErrBadURL
	}
	nonce := make([]byte, 16)
	_, _ = rand.Read(nonce)
	key := base64.StdEncoding.EncodeToString(nonce)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", key)
	resp, err := client.Do(req)
	if err != nil {
		if errors.Is(err, util.ErrLocalAddress) {
			return nil, ErrLocalNetwork
		}
		return nil, ErrUnreachable
	}
	// What the RFC has the server do with the key, to show that it read it.
	sum := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	conn, open := resp.Body.(io.ReadWriteCloser)
	if resp.StatusCode != http.StatusSwitchingProtocols || !open ||
		resp.Header.Get("Sec-WebSocket-Accept") != base64.StdEncoding.EncodeToString(sum[:]) {
		resp.Body.Close()
		return nil, ErrUnsupported
	}
	// Once it is open nothing else ends it when the time is up.
	return &Socket{conn: conn, stop: context.AfterFunc(ctx, func() { conn.Close() })}, nil
}

// Close ends the conversation.
func (s *Socket) Close() {
	if s.stop() {
		s.conn.Close()
	}
}

// Send says one message.
func (s *Socket) Send(v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return s.write(frameText, b)
}

func (s *Socket) write(kind byte, data []byte) error {
	out := []byte{0x80 | kind}
	switch n := len(data); {
	case n < 126:
		out = append(out, 0x80|byte(n))
	case n <= 0xFFFF:
		out = binary.BigEndian.AppendUint16(append(out, 0x80|126), uint16(n))
	default:
		out = binary.BigEndian.AppendUint64(append(out, 0x80|127), uint64(n))
	}
	// A client masks what it sends.
	mask := make([]byte, 4)
	_, _ = rand.Read(mask)
	out = append(out, mask...)
	for i, c := range data {
		out = append(out, c^mask[i%4])
	}
	if _, err := s.conn.Write(out); err != nil {
		return ErrUnreachable
	}
	return nil
}

// Receive waits for the next message and reads it into v.
func (s *Socket) Receive(v any) error {
	var msg []byte
	for {
		var head [2]byte
		if _, err := io.ReadFull(s.conn, head[:]); err != nil {
			return ErrUnreachable
		}
		kind, last, size := head[0]&0x0F, head[0]&0x80 != 0, uint64(head[1]&0x7F)
		// Nothing was agreed on that would use the reserved bits, and a server does not mask.
		if head[0]&0x70 != 0 || head[1]&0x80 != 0 {
			return ErrUnsupported
		}
		if more := map[uint64]int{126: 2, 127: 8}[size]; more > 0 {
			var b [8]byte
			if _, err := io.ReadFull(s.conn, b[8-more:]); err != nil {
				return ErrUnreachable
			}
			size = binary.BigEndian.Uint64(b[:])
		}
		if size > maxMessage || uint64(len(msg))+size > maxMessage {
			return ErrUnsupported
		}
		data := make([]byte, size)
		if _, err := io.ReadFull(s.conn, data); err != nil {
			return ErrUnreachable
		}
		switch kind {
		case framePing:
			if err := s.write(framePong, data); err != nil {
				return err
			}
			continue
		case framePong:
			continue
		case frameText, frameMore:
			msg = append(msg, data...)
		case frameClose:
			return ErrUnreachable
		default:
			return ErrUnsupported
		}
		if !last {
			continue
		}
		if json.Unmarshal(msg, v) != nil {
			return ErrUnsupported
		}
		return nil
	}
}
