package ws

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const wsGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

type Conn struct {
	netConn net.Conn
	reader  *bufio.Reader
	mu      sync.Mutex
}

func Upgrade(w http.ResponseWriter, r *http.Request, allowedOrigin string) (*Conn, error) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		return nil, errors.New("missing websocket upgrade")
	}
	if allowedOrigin != "*" {
		origin := r.Header.Get("Origin")
		if origin != "" && origin != allowedOrigin {
			return nil, errors.New("origin not allowed")
		}
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		return nil, errors.New("missing websocket key")
	}
	hijacker, ok := w.(http.Hijacker)
	if !ok {
		return nil, errors.New("hijack unsupported")
	}
	netConn, rw, err := hijacker.Hijack()
	if err != nil {
		return nil, err
	}
	accept := computeAccept(key)
	response := "HTTP/1.1 101 Switching Protocols\r\n" +
		"Upgrade: websocket\r\n" +
		"Connection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
	if _, err := rw.WriteString(response); err != nil {
		_ = netConn.Close()
		return nil, err
	}
	if err := rw.Flush(); err != nil {
		_ = netConn.Close()
		return nil, err
	}
	return &Conn{netConn: netConn, reader: rw.Reader}, nil
}

func computeAccept(key string) string {
	h := sha1.Sum([]byte(key + wsGUID))
	return base64.StdEncoding.EncodeToString(h[:])
}

func (c *Conn) ReadJSON(limit int64, v any) error {
	payload, err := c.ReadMessage(limit)
	if err != nil {
		return err
	}
	return json.Unmarshal(payload, v)
}

func (c *Conn) ReadMessage(limit int64) ([]byte, error) {
	for {
		header := make([]byte, 2)
		if _, err := io.ReadFull(c.reader, header); err != nil {
			return nil, err
		}
		opcode := header[0] & 0x0f
		masked := header[1]&0x80 != 0
		length := int64(header[1] & 0x7f)
		if length == 126 {
			buf := make([]byte, 2)
			if _, err := io.ReadFull(c.reader, buf); err != nil {
				return nil, err
			}
			length = int64(binary.BigEndian.Uint16(buf))
		} else if length == 127 {
			buf := make([]byte, 8)
			if _, err := io.ReadFull(c.reader, buf); err != nil {
				return nil, err
			}
			length = int64(binary.BigEndian.Uint64(buf))
		}
		if length > limit {
			return nil, errors.New("payload too large")
		}
		var mask [4]byte
		if masked {
			if _, err := io.ReadFull(c.reader, mask[:]); err != nil {
				return nil, err
			}
		}
		payload := make([]byte, length)
		if _, err := io.ReadFull(c.reader, payload); err != nil {
			return nil, err
		}
		if masked {
			for i := range payload {
				payload[i] ^= mask[i%4]
			}
		}
		switch opcode {
		case 0x1:
			return payload, nil
		case 0x8:
			return nil, io.EOF
		case 0x9:
			_ = c.WriteFrame(0xA, payload)
		case 0xA:
			continue
		default:
			return nil, fmt.Errorf("unsupported opcode %d", opcode)
		}
	}
}

func (c *Conn) WriteJSON(v any, timeout time.Duration) error {
	payload, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_ = c.netConn.SetWriteDeadline(time.Now().Add(timeout))
	return c.WriteFrame(0x1, payload)
}

func (c *Conn) WriteFrame(opcode byte, payload []byte) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	header := []byte{0x80 | opcode}
	length := len(payload)
	if length < 126 {
		header = append(header, byte(length))
	} else if length <= 65535 {
		header = append(header, 126, byte(length>>8), byte(length))
	} else {
		header = append(header, 127)
		buf := make([]byte, 8)
		binary.BigEndian.PutUint64(buf, uint64(length))
		header = append(header, buf...)
	}
	if _, err := c.netConn.Write(header); err != nil {
		return err
	}
	_, err := c.netConn.Write(payload)
	return err
}

func (c *Conn) Close() error {
	_ = c.WriteFrame(0x8, nil)
	return c.netConn.Close()
}
