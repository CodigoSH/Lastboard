package middleware

import (
	"bufio"
	"net"
	"net/http"
	"time"
)

// WriteStallTimeout is how long a client may go without taking the next piece
// of an answer before its connection is cut. A variable so that a test does not
// have to wait it out.
var WriteStallTimeout = 30 * time.Second

// stallChunk is that piece. An answer handed over whole would have to be taken
// whole within the time, which a slow connection cannot do with a large board.
const stallChunk = 64 << 10

// CutStalledReaders closes the connection of a client that asks for an answer
// and does not read it, which otherwise kept the whole answer in memory for as
// long as the client liked.
//
// It is not the server's WriteTimeout, which covers an answer from beginning to
// end: an update reports its steps for minutes. Here the time starts again with
// every piece, so only a client that has stopped reading runs out of it. A
// WebSocket takes the connection over, and sets its own.
func CutStalledReaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s := &stallWriter{ResponseWriter: w}
		// Before: the connection may carry the deadline of the request it served
		// last. After: what is still buffered is sent once the handler returns.
		s.arm()
		defer s.arm()
		next.ServeHTTP(s, r)
	})
}

type stallWriter struct {
	http.ResponseWriter
}

func (s *stallWriter) arm() {
	// Only a writer with no connection under it refuses this, such as the
	// recorder a test writes to.
	_ = http.NewResponseController(s.ResponseWriter).SetWriteDeadline(time.Now().Add(WriteStallTimeout))
}

func (s *stallWriter) Write(b []byte) (int, error) {
	written := 0
	for {
		piece := b[written:min(written+stallChunk, len(b))]
		s.arm()
		n, err := s.ResponseWriter.Write(piece)
		written += n
		if err != nil || written >= len(b) {
			return written, err
		}
	}
}

// Flush is what an answer sent in steps asks its writer for.
func (s *stallWriter) Flush() {
	s.arm()
	_ = http.NewResponseController(s.ResponseWriter).Flush()
}

// Hijack hands the connection over, to a WebSocket. The server clears its
// deadlines as it does.
func (s *stallWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	return http.NewResponseController(s.ResponseWriter).Hijack()
}

// Unwrap lets http.ResponseController reach the writer underneath.
func (s *stallWriter) Unwrap() http.ResponseWriter { return s.ResponseWriter }
