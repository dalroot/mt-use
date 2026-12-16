package broker

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha1"
	"crypto/tls"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/mt-use/mtused/internal/protocol"
)

// defaultUserAgent mirrors the Node client (src/transport.js): the
// broker edge and prop-firm analytics fingerprint the HTTP layer of the
// WSS upgrade, and a bot-looking User-Agent marked every connection as
// automation. Present the Windows Chrome identity a human MT5 web
// terminal presents; MT_USE_USER_AGENT overrides it. The value is part
// of the stable device identity and must not change between restarts.
const defaultUserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

func userAgent() string {
	if ua := strings.TrimSpace(os.Getenv("MT_USE_USER_AGENT")); ua != "" {
		return ua
	}
	return defaultUserAgent
}

func wsUpgradeLines(endpoint Endpoint, key, cookie string) []string {
	host := endpoint.Host
	if endpoint.Port != 443 {
		host = net.JoinHostPort(endpoint.Host, fmt.Sprint(endpoint.Port))
	}
	path := endpoint.Path
	if path == "" {
		path = "/terminal"
	}
	origin := "https://" + host
	lines := []string{
		"GET " + path + " HTTP/1.1",
		"Host: " + host,
		"Upgrade: websocket",
		"Connection: Upgrade",
		"Sec-WebSocket-Key: " + key,
		"Sec-WebSocket-Version: 13",
		"User-Agent: " + userAgent(),
		"Origin: " + origin,
		"Referer: " + origin + path,
		"Accept-Language: en-US,en;q=0.9",
	}
	if cookie != "" {
		lines = append(lines, "Cookie: "+cookie)
	}
	return lines
}

type wsTransport struct {
	conn     net.Conn
	reader   *bufio.Reader
	cookie   string
	onBinary func([]byte)
	onClose  func(error)
	mu       sync.Mutex
	closed   bool
}

func proxyURL(host string) (*url.URL, error) {
	for _, entry := range strings.Split(os.Getenv("NO_PROXY")+","+os.Getenv("no_proxy"), ",") {
		entry = strings.ToLower(strings.TrimSpace(entry))
		if entry == "*" || strings.ToLower(host) == entry || strings.HasSuffix(strings.ToLower(host), "."+strings.TrimPrefix(entry, ".")) {
			return nil, nil
		}
	}
	raw := os.Getenv("MT_USE_PROXY")
	if raw == "" {
		raw = os.Getenv("HTTPS_PROXY")
	}
	if raw == "" {
		raw = os.Getenv("https_proxy")
	}
	if raw == "" {
		raw = os.Getenv("ALL_PROXY")
	}
	if raw == "" {
		return nil, nil
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") {
		return nil, errors.New("only HTTP CONNECT proxies are supported")
	}
	return parsed, nil
}

func dialTLS(ctx context.Context, endpoint Endpoint) (net.Conn, error) {
	proxy, err := proxyURL(endpoint.Host)
	if err != nil {
		return nil, err
	}
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	var raw net.Conn
	if proxy == nil {
		raw, err = dialer.DialContext(ctx, "tcp", net.JoinHostPort(endpoint.Host, fmt.Sprint(endpoint.Port)))
	} else {
		proxyPort := proxy.Port()
		if proxyPort == "" {
			proxyPort = "80"
			if proxy.Scheme == "https" {
				proxyPort = "443"
			}
		}
		raw, err = dialer.DialContext(ctx, "tcp", net.JoinHostPort(proxy.Hostname(), proxyPort))
		if err == nil {
			target := net.JoinHostPort(endpoint.Host, fmt.Sprint(endpoint.Port))
			lines := []string{"CONNECT " + target + " HTTP/1.1", "Host: " + target, "Proxy-Connection: Keep-Alive"}
			if proxy.User != nil {
				password, _ := proxy.User.Password()
				auth := base64.StdEncoding.EncodeToString([]byte(proxy.User.Username() + ":" + password))
				lines = append(lines, "Proxy-Authorization: Basic "+auth)
			}
			_ = raw.SetDeadline(time.Now().Add(15 * time.Second))
			if _, err = io.WriteString(raw, strings.Join(lines, "\r\n")+"\r\n\r\n"); err == nil {
				reader := bufio.NewReader(raw)
				status, readErr := reader.ReadString('\n')
				if readErr != nil {
					err = readErr
				} else if !strings.Contains(status, " 200 ") {
					err = fmt.Errorf("proxy CONNECT rejected: %s", strings.TrimSpace(status))
				} else {
					for {
						line, readErr := reader.ReadString('\n')
						if readErr != nil {
							err = readErr
							break
						}
						if line == "\r\n" {
							break
						}
					}
					if err == nil && reader.Buffered() > 0 {
						buffered, _ := reader.Peek(reader.Buffered())
						raw = &bufferedConn{Conn: raw, reader: bufio.NewReader(io.MultiReader(strings.NewReader(string(buffered)), raw))}
					}
				}
			}
			_ = raw.SetDeadline(time.Time{})
		}
	}
	if err != nil {
		return nil, err
	}
	tlsConn := tls.Client(raw, &tls.Config{ServerName: endpoint.Host, MinVersion: tls.VersionTLS12})
	if err := tlsConn.HandshakeContext(ctx); err != nil {
		_ = raw.Close()
		return nil, err
	}
	return tlsConn, nil
}

type bufferedConn struct {
	net.Conn
	reader *bufio.Reader
}

func (c *bufferedConn) Read(p []byte) (int, error) { return c.reader.Read(p) }

func openWS(ctx context.Context, endpoint Endpoint, cookie string, onBinary func([]byte), onClose func(error)) (*wsTransport, error) {
	conn, err := dialTLS(ctx, endpoint)
	if err != nil {
		return nil, err
	}
	keyBytes := make([]byte, 16)
	if _, err := rand.Read(keyBytes); err != nil {
		return nil, err
	}
	key := base64.StdEncoding.EncodeToString(keyBytes)
	lines := wsUpgradeLines(endpoint, key, cookie)
	_ = conn.SetDeadline(time.Now().Add(15 * time.Second))
	if _, err := io.WriteString(conn, strings.Join(lines, "\r\n")+"\r\n\r\n"); err != nil {
		return nil, err
	}
	reader := bufio.NewReader(conn)
	status, err := reader.ReadString('\n')
	if err != nil {
		return nil, err
	}
	if !strings.Contains(status, " 101 ") {
		return nil, fmt.Errorf("WSS upgrade rejected: %s", strings.TrimSpace(status))
	}
	expectedHash := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	expectedAccept := base64.StdEncoding.EncodeToString(expectedHash[:])
	acceptOK := false
	foundCookie := cookie
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			return nil, err
		}
		if line == "\r\n" {
			break
		}
		lower := strings.ToLower(line)
		if strings.HasPrefix(lower, "sec-websocket-accept:") && strings.TrimSpace(line[strings.Index(line, ":")+1:]) == expectedAccept {
			acceptOK = true
		}
		if strings.HasPrefix(lower, "set-cookie:") && strings.Contains(line, "wt_dtoken=") {
			foundCookie = strings.TrimSpace(strings.SplitN(line[strings.Index(line, ":")+1:], ";", 2)[0])
		}
	}
	if !acceptOK {
		return nil, errors.New("WSS upgrade failed Sec-WebSocket-Accept verification")
	}
	_ = conn.SetDeadline(time.Time{})
	transport := &wsTransport{conn: conn, reader: reader, cookie: foundCookie, onBinary: onBinary, onClose: onClose}
	go transport.readLoop()
	return transport, nil
}

func encodeWSFrame(opcode byte, payload []byte) ([]byte, error) {
	mask := make([]byte, 4)
	if _, err := rand.Read(mask); err != nil {
		return nil, err
	}
	var header []byte
	switch {
	case len(payload) < 126:
		header = []byte{0x80 | opcode, 0x80 | byte(len(payload))}
	case len(payload) <= 0xffff:
		header = make([]byte, 4)
		header[0] = 0x80 | opcode
		header[1] = 0x80 | 126
		binary.BigEndian.PutUint16(header[2:], uint16(len(payload)))
	default:
		header = make([]byte, 10)
		header[0] = 0x80 | opcode
		header[1] = 0x80 | 127
		binary.BigEndian.PutUint64(header[2:], uint64(len(payload)))
	}
	masked := make([]byte, len(payload))
	for i := range payload {
		masked[i] = payload[i] ^ mask[i%4]
	}
	return append(append(header, mask...), masked...), nil
}

func (t *wsTransport) sendBinary(payload []byte) error {
	frame, err := encodeWSFrame(0x2, payload)
	if err != nil {
		return err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed {
		return errors.New("WSS connection is closed")
	}
	_, err = t.conn.Write(frame)
	return err
}

func (t *wsTransport) readLoop() {
	var fragments []byte
	for {
		header := make([]byte, 2)
		if _, err := io.ReadFull(t.reader, header); err != nil {
			t.fail(err)
			return
		}
		fin := header[0]&0x80 != 0
		opcode := header[0] & 0x0f
		masked := header[1]&0x80 != 0
		length := uint64(header[1] & 0x7f)
		if length == 126 {
			extra := make([]byte, 2)
			if _, err := io.ReadFull(t.reader, extra); err != nil {
				t.fail(err)
				return
			}
			length = uint64(binary.BigEndian.Uint16(extra))
		} else if length == 127 {
			extra := make([]byte, 8)
			if _, err := io.ReadFull(t.reader, extra); err != nil {
				t.fail(err)
				return
			}
			length = binary.BigEndian.Uint64(extra)
		}
		if length > 64*1024*1024 {
			t.fail(errors.New("oversized websocket frame"))
			return
		}
		var mask []byte
		if masked {
			mask = make([]byte, 4)
			if _, err := io.ReadFull(t.reader, mask); err != nil {
				t.fail(err)
				return
			}
		}
		payload := make([]byte, length)
		if _, err := io.ReadFull(t.reader, payload); err != nil {
			t.fail(err)
			return
		}
		if masked {
			for i := range payload {
				payload[i] ^= mask[i%4]
			}
		}
		switch opcode {
		case 0x9:
			frame, _ := encodeWSFrame(0xA, payload)
			t.mu.Lock()
			_, _ = t.conn.Write(frame)
			t.mu.Unlock()
		case 0x8:
			t.fail(errors.New("websocket closed by peer"))
			return
		case 0x0:
			fragments = append(fragments, payload...)
			if fin {
				t.onBinary(fragments)
				fragments = nil
			}
		case 0x1, 0x2:
			if fin {
				t.onBinary(payload)
			} else {
				fragments = append([]byte(nil), payload...)
			}
		}
	}
}

func (t *wsTransport) fail(err error) {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.closed = true
	t.mu.Unlock()
	_ = t.conn.Close()
	if t.onClose != nil {
		t.onClose(err)
	}
}

func (t *wsTransport) close() {
	frame, _ := encodeWSFrame(0x8, nil)
	t.mu.Lock()
	if !t.closed {
		_, _ = t.conn.Write(frame)
	}
	t.closed = true
	t.mu.Unlock()
	_ = t.conn.Close()
}

type mt5Session struct {
	endpoint  Endpoint
	transport *wsTransport
	cipher    *protocol.Cipher
	serverID  uint16
	cookie    string
	onFrame   func(*protocol.Frame)
	onClose   func(error)
	mu        sync.Mutex
	closed    bool
	waiters   map[uint16][]chan sessionResult
	queue     []*protocol.Frame
	requestMu sync.Mutex
}

func newMT5Session(endpoint Endpoint, onFrame func(*protocol.Frame)) *mt5Session {
	cipher, _ := protocol.NewCipher(protocol.InitialKey)
	return &mt5Session{endpoint: endpoint, cipher: cipher, onFrame: onFrame, waiters: map[uint16][]chan sessionResult{}}
}

func (s *mt5Session) connect(ctx context.Context) error {
	transport, err := openWS(ctx, s.endpoint, s.cookie, s.receive, s.fail)
	if err != nil {
		return err
	}
	s.transport = transport
	s.cookie = transport.cookie
	hello, err := s.requestNow(ctx, protocol.CmdHello, make([]byte, 64), 15*time.Second)
	if err != nil {
		return err
	}
	if hello == nil || hello.Status != 0 || len(hello.Payload) < 98 {
		return errors.New("MT5 hello handshake failed")
	}
	s.serverID = binary.LittleEndian.Uint16(hello.Payload)
	cipher, err := protocol.NewCipher(hello.Payload[66:98])
	if err != nil {
		return err
	}
	s.cipher = cipher
	return nil
}

func (s *mt5Session) receive(message []byte) {
	frame := protocol.DecodeFrame(s.cipher, message)
	if frame == nil {
		return
	}
	s.mu.Lock()
	waiters := s.waiters[frame.Cmd]
	if len(waiters) > 0 {
		waiter := waiters[0]
		s.waiters[frame.Cmd] = waiters[1:]
		s.mu.Unlock()
		waiter <- sessionResult{frame: frame}
	} else {
		s.queue = append(s.queue, frame)
		if len(s.queue) > 2000 {
			s.queue = s.queue[len(s.queue)-2000:]
		}
		s.mu.Unlock()
	}
	if s.onFrame != nil {
		s.onFrame(frame)
	}
}

type sessionResult struct {
	frame *protocol.Frame
	err   error
}

func (s *mt5Session) fail(err error) {
	s.mu.Lock()
	if s.closed {
		s.mu.Unlock()
		return
	}
	s.closed = true
	waiters := s.waiters
	s.waiters = map[uint16][]chan sessionResult{}
	s.mu.Unlock()
	for _, list := range waiters {
		for _, waiter := range list {
			waiter <- sessionResult{err: err}
		}
	}
	if s.onClose != nil {
		s.onClose(err)
	}
}

func (s *mt5Session) send(cmd uint16, payload []byte) error {
	s.mu.Lock()
	closed := s.closed
	s.mu.Unlock()
	if closed {
		return errors.New("WSS connection is closed")
	}
	if s.transport == nil {
		return errors.New("MT5 session is not connected")
	}
	frame, err := protocol.EncodeFrame(s.cipher, cmd, payload)
	if err != nil {
		return err
	}
	return s.transport.sendBinary(frame)
}

func (s *mt5Session) waitFor(ctx context.Context, cmd uint16, timeout time.Duration) (*protocol.Frame, error) {
	s.mu.Lock()
	for i, frame := range s.queue {
		if frame.Cmd == cmd {
			s.queue = append(s.queue[:i], s.queue[i+1:]...)
			s.mu.Unlock()
			return frame, nil
		}
	}
	waiter := make(chan sessionResult, 1)
	s.waiters[cmd] = append(s.waiters[cmd], waiter)
	s.mu.Unlock()
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case result := <-waiter:
		return result.frame, result.err
	case <-timer.C:
		s.mu.Lock()
		list := s.waiters[cmd]
		for i, candidate := range list {
			if candidate == waiter {
				s.waiters[cmd] = append(list[:i], list[i+1:]...)
				break
			}
		}
		s.mu.Unlock()
		return nil, fmt.Errorf("timeout waiting for MT5 command %d", cmd)
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (s *mt5Session) requestNow(ctx context.Context, cmd uint16, payload []byte, timeout time.Duration) (*protocol.Frame, error) {
	s.mu.Lock()
	filtered := s.queue[:0]
	for _, frame := range s.queue {
		if frame.Cmd != cmd {
			filtered = append(filtered, frame)
		}
	}
	s.queue = filtered
	s.mu.Unlock()
	type result struct {
		frame *protocol.Frame
		err   error
	}
	resultCh := make(chan result, 1)
	go func() {
		frame, err := s.waitFor(ctx, cmd, timeout)
		resultCh <- result{frame, err}
	}()
	if err := s.send(cmd, payload); err != nil {
		return nil, err
	}
	out := <-resultCh
	return out.frame, out.err
}

func (s *mt5Session) request(ctx context.Context, cmd uint16, payload []byte, timeout time.Duration) (*protocol.Frame, error) {
	s.requestMu.Lock()
	defer s.requestMu.Unlock()
	return s.requestNow(ctx, cmd, payload, timeout)
}

func (s *mt5Session) close() {
	if s.transport != nil {
		s.transport.close()
	}
	s.fail(errors.New("WSS connection is closed"))
}
