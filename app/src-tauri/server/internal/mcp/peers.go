package mcp

// peers.go — reaching another host's daemon. The transport is `ssh -W
// 127.0.0.1:<port> -- <target>` as the dialer of an http.Transport: only
// net/http carries session names, ids and prompts, and no remote shell string
// is ever built (Rule #3). Keep-alive reuses one ssh child for about a minute.
//
// sabra: no ControlMaster and no supervisor. A dead peer is a failed dial,
// remembered for 10 s so a fan-out does not wait on it every call.

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"ymux-server/internal/core"
)

const downFor = 10 * time.Second

// peerErr is an error about a peer, written for the model to read.
type peerErr struct{ host, msg string }

func (e *peerErr) Error() string { return "host " + e.host + ": " + e.msg }

type peer struct {
	name   string
	base   string // http://127.0.0.1:<remote_port>; the host part is not resolved
	client *http.Client
	token  func() (string, error)
	now    func() time.Time

	mu        sync.Mutex
	downUntil time.Time
	downMsg   string
	sshErr    string
}

func newSSHPeer(pc Peer) *peer {
	p := &peer{name: pc.Name, base: "http://127.0.0.1:" + strconv.Itoa(pc.RemotePort), now: time.Now}
	p.token = func() (string, error) { return readTokenFile(pc.TokenFile) }
	tr := &http.Transport{
		Proxy: nil, // never an environment proxy: the dial is the transport
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			return dialSSH(ctx, pc, p.setSSHErr)
		},
		MaxIdleConns: 2, MaxIdleConnsPerHost: 2, MaxConnsPerHost: 2, IdleConnTimeout: 60 * time.Second,
		DisableCompression: true,
	}
	p.client = &http.Client{
		Transport:     tr,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return p
}

func readTokenFile(path string) (string, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return "", errors.New("token file is not readable")
	}
	if fi.Mode().Perm()&0o077 != 0 {
		return "", errors.New("token file must be mode 0600")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New("token file is not readable")
	}
	t := strings.TrimSpace(string(b))
	if t == "" {
		return "", errors.New("token file is empty")
	}
	return t, nil
}

func (p *peer) setSSHErr(s string) {
	p.mu.Lock()
	p.sshErr = s
	p.mu.Unlock()
}

// down returns a message while the negative cache is active.
func (p *peer) down() string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if left := p.downUntil.Sub(p.now()); left > 0 {
		return p.downMsg + " (not retried for " + strconv.Itoa(int(left/time.Second)+1) + " s)"
	}
	return ""
}

func (p *peer) markDown(err error) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	msg := "unreachable"
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		msg = "timed out"
	case p.sshErr != "":
		msg = "unreachable: " + p.sshErr
	}
	p.downUntil, p.downMsg = p.now().Add(downFor), msg
	return msg
}

// do sends one request. A transport failure marks the peer down.
func (p *peer) do(ctx context.Context, method, path string, body []byte, withToken bool) (int, []byte, error) {
	if m := p.down(); m != "" {
		return 0, nil, &peerErr{p.name, m}
	}
	ctx, cancel := context.WithTimeout(ctx, peerTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, method, p.base+path, bytes.NewReader(body))
	if err != nil {
		return 0, nil, &peerErr{p.name, "bad request"}
	}
	if withToken {
		tok, err := p.token()
		if err != nil {
			return 0, nil, &peerErr{p.name, err.Error()}
		}
		req.Header.Set("Authorization", "Bearer "+tok)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := p.client.Do(req)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return 0, nil, &peerErr{p.name, "cancelled"}
		}
		return 0, nil, &peerErr{p.name, p.markDown(err)}
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return resp.StatusCode, b, nil
}

// call runs one tool on the peer through its ctl route.
func (p *peer) call(ctx context.Context, tool string, args json.RawMessage) (any, error) {
	st, b, err := p.do(ctx, http.MethodPost, "/api/v2/ctl/"+tool, args, true)
	if err != nil {
		return nil, err
	}
	switch st {
	case http.StatusOK:
		var env struct {
			Result any `json:"result"`
		}
		if json.Unmarshal(b, &env) != nil {
			return nil, &peerErr{p.name, "answered with something that is not JSON"}
		}
		return env.Result, nil
	case http.StatusUnprocessableEntity:
		var env struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(b, &env)
		return nil, core.CtlErrorf("%s", ctlClip(env.Error, 300))
	case http.StatusUnauthorized, http.StatusForbidden:
		return nil, &peerErr{p.name, "rejected the gateway token (it needs shell:attach, hook:approve and hook:deny)"}
	case http.StatusNotFound:
		return nil, &peerErr{p.name, "has no ctl API: update its ymux-server and set peer_api in its mcp.json"}
	default:
		return nil, &peerErr{p.name, "answered HTTP " + strconv.Itoa(st)}
	}
}

// health reads the peer's unauthenticated /healthz.
func (p *peer) health(ctx context.Context) (string, error) {
	st, b, err := p.do(ctx, http.MethodGet, "/healthz", nil, false)
	if err != nil {
		return "", err
	}
	var h struct {
		Version string `json:"version"`
	}
	if st != http.StatusOK || json.Unmarshal(b, &h) != nil {
		return "", &peerErr{p.name, "health check failed"}
	}
	return h.Version, nil
}

// ctlClip cuts a message from a peer: it is shown to the model.
func ctlClip(s string, n int) string {
	s = strings.ToValidUTF8(s, "")
	if r := []rune(s); len(r) > n {
		return string(r[:n]) + "…"
	}
	return s
}

// ── the ssh -W dialer ────────────────────────────────────────────────────

// sshArgs is the argv of the stream to the peer's daemon. Pure, so a test can
// pin it. The target goes after "--": it cannot read as an option.
func sshArgs(pc Peer) []string {
	args := []string{"-W", "127.0.0.1:" + strconv.Itoa(pc.RemotePort),
		"-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
		"-o", "ServerAliveInterval=15", "-o", "ServerAliveCountMax=2",
		"-o", "StrictHostKeyChecking=yes"}
	if pc.SSHPort != 0 {
		args = append(args, "-p", strconv.Itoa(pc.SSHPort))
	}
	if pc.IdentityFile != "" {
		args = append(args, "-i", pc.IdentityFile, "-o", "IdentitiesOnly=yes")
	}
	return append(args, "--", pc.SSH)
}

// capBuf keeps the first 512 bytes ssh writes to stderr.
type capBuf struct {
	mu sync.Mutex
	b  []byte
}

func (c *capBuf) Write(p []byte) (int, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if room := 512 - len(c.b); room > 0 {
		c.b = append(c.b, p[:min(room, len(p))]...)
	}
	return len(p), nil
}

// line is the first printable-ASCII line, for a message the model reads.
func (c *capBuf) line() string {
	c.mu.Lock()
	defer c.mu.Unlock()
	first, _, _ := strings.Cut(string(c.b), "\n")
	first = strings.Map(func(r rune) rune {
		if r < 0x20 || r > 0x7e {
			return -1
		}
		return r
	}, first)
	if len(first) > 160 {
		first = first[:160]
	}
	return strings.TrimSpace(first)
}

type sshAddr string

func (a sshAddr) Network() string { return "ssh" }
func (a sshAddr) String() string  { return string(a) }

// sshConn is the child's stdin/stdout as a net.Conn. Pipes are os.Pipe pairs
// handed to the child directly, so cmd.Wait never closes them under a read.
// Deadlines are not supported: the request context closes the conn instead.
type sshConn struct {
	cmd  *exec.Cmd
	r    *os.File // child stdout
	w    *os.File // child stdin
	once sync.Once
}

func (c *sshConn) Read(b []byte) (int, error)  { return c.r.Read(b) }
func (c *sshConn) Write(b []byte) (int, error) { return c.w.Write(b) }
func (c *sshConn) Close() error {
	c.once.Do(func() {
		_ = c.w.Close()
		if c.cmd.Process != nil {
			_ = c.cmd.Process.Kill()
		}
		_ = c.r.Close()
	})
	return nil
}
func (c *sshConn) LocalAddr() net.Addr              { return sshAddr("gateway") }
func (c *sshConn) RemoteAddr() net.Addr             { return sshAddr("peer") }
func (c *sshConn) SetDeadline(time.Time) error      { return nil }
func (c *sshConn) SetReadDeadline(time.Time) error  { return nil }
func (c *sshConn) SetWriteDeadline(time.Time) error { return nil }

func dialSSH(_ context.Context, pc Peer, onErr func(string)) (net.Conn, error) {
	bin, err := exec.LookPath("ssh")
	if err != nil {
		return nil, errors.New("ssh is not installed on the gateway")
	}
	outR, outW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	inR, inW, err := os.Pipe()
	if err != nil {
		outR.Close()
		outW.Close()
		return nil, err
	}
	var stderr capBuf
	cmd := exec.Command(bin, sshArgs(pc)...)
	cmd.Stdin, cmd.Stdout, cmd.Stderr = inR, outW, &stderr
	if err := cmd.Start(); err != nil {
		for _, f := range []*os.File{outR, outW, inR, inW} {
			f.Close()
		}
		return nil, err
	}
	outW.Close() // the child holds its own copies
	inR.Close()
	go func() {
		_ = cmd.Wait()
		onErr(stderr.line())
	}()
	return &sshConn{cmd: cmd, r: outR, w: inW}, nil
}
