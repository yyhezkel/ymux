package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fakePeer struct {
	mu       sync.Mutex
	status   int
	body     string
	gotAuth  string
	gotPath  string
	gotBody  []byte
	requests int
}

func (f *fakePeer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/healthz" {
		_, _ = io.WriteString(w, `{"ok":true,"version":"2.24.0"}`)
		return
	}
	b, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.gotAuth, f.gotPath, f.gotBody = r.Header.Get("Authorization"), r.URL.Path, b
	f.requests++
	st, body := f.status, f.body
	f.mu.Unlock()
	w.WriteHeader(st)
	_, _ = io.WriteString(w, body)
}

func (f *fakePeer) set(status int, body string) {
	f.mu.Lock()
	f.status, f.body = status, body
	f.mu.Unlock()
}

func peerFor(ts *httptest.Server) *peer {
	return &peer{name: "s3", base: ts.URL, client: ts.Client(), now: time.Now,
		token: func() (string, error) { return "peer-token", nil }}
}

// gatewayWithPeer returns a server holding the peer plus a working access token.
func gatewayWithPeer(t *testing.T, p *peer, scopes ...string) (*Server, http.Handler, string) {
	t.Helper()
	s, dev, _, h := newTestServer(t)
	s.peers = []*peer{p}
	if len(scopes) == 0 {
		scopes = mcpScopes
	}
	dev.put("d", true, scopes...)
	tok := s.keys.seal(claims{Typ: "access", Dev: "d", Aud: s.cfg.Resource(), Exp: s.now().Add(time.Hour).Unix()})
	return s, h, tok
}

func TestPeerRoutingSendsTokenAndStripsHost(t *testing.T) {
	fp := &fakePeer{status: 200, body: `{"result":{"ok":true,"bytes":2}}`}
	ts := httptest.NewServer(fp)
	defer ts.Close()
	_, h, tok := gatewayWithPeer(t, peerFor(ts))

	text, isErr := toolCall(t, h, tok, "send_prompt", `{"host":"s3","session":"a","text":"hi"}`)
	if isErr || !strings.Contains(text, `"host":"s3"`) || !strings.Contains(text, `"bytes":2`) {
		t.Fatalf("result = %q err=%v", text, isErr)
	}
	if fp.gotAuth != "Bearer peer-token" || fp.gotPath != "/api/v2/ctl/send_prompt" {
		t.Errorf("peer saw auth=%q path=%q", fp.gotAuth, fp.gotPath)
	}
	var sent map[string]any
	_ = json.Unmarshal(fp.gotBody, &sent)
	if _, has := sent["host"]; has || sent["session"] != "a" || sent["text"] != "hi" {
		t.Errorf("peer body = %s", fp.gotBody)
	}
}

func TestPeerStatusMapping(t *testing.T) {
	fp := &fakePeer{}
	ts := httptest.NewServer(fp)
	defer ts.Close()
	_, h, tok := gatewayWithPeer(t, peerFor(ts))
	cases := []struct {
		status int
		body   string
		want   string
	}{
		{422, `{"error":"not sent: agent state is running, not idle"}`, "not sent: agent state is running"},
		{403, `{}`, "rejected the gateway token"},
		{401, `{}`, "rejected the gateway token"},
		{404, ``, "has no ctl API"},
		{500, ``, "HTTP 500"},
		{200, `not json`, "not JSON"},
	}
	for _, c := range cases {
		fp.set(c.status, c.body)
		text, isErr := toolCall(t, h, tok, "send_prompt", `{"host":"s3"}`)
		if !isErr || !strings.Contains(text, c.want) {
			t.Errorf("peer %d → %q err=%v, want %q", c.status, text, isErr, c.want)
		}
	}
}

func TestPeerDownIsRememberedForTenSeconds(t *testing.T) {
	var n atomic.Int32
	p := &peer{name: "s3", base: "http://127.0.0.1:1", now: time.Now,
		token: func() (string, error) { return "t", nil },
		client: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			n.Add(1)
			return nil, errors.New("dial failed")
		})}}
	p.sshErr = "Permission denied (publickey)."
	clock := time.Now()
	p.now = func() time.Time { return clock }
	_, h, tok := gatewayWithPeer(t, p)

	text, isErr := toolCall(t, h, tok, "send_prompt", `{"host":"s3"}`)
	if !isErr || !strings.Contains(text, "unreachable: Permission denied") {
		t.Fatalf("first call = %q err=%v", text, isErr)
	}
	text, _ = toolCall(t, h, tok, "send_prompt", `{"host":"s3"}`)
	if n.Load() != 1 || !strings.Contains(text, "not retried") {
		t.Errorf("second call hit the network again (n=%d): %q", n.Load(), text)
	}
	clock = clock.Add(11 * time.Second)
	toolCall(t, h, tok, "send_prompt", `{"host":"s3"}`)
	if n.Load() != 2 {
		t.Errorf("peer not retried after the cache expired (n=%d)", n.Load())
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestFanOutKeepsPartialResults(t *testing.T) {
	fp := &fakePeer{status: 200, body: `{"result":{"sessions":[],"count":0}}`}
	ts := httptest.NewServer(fp)
	defer ts.Close()
	s, h, tok := gatewayWithPeer(t, peerFor(ts))
	dead := &peer{name: "s9", base: "http://127.0.0.1:1", now: time.Now,
		token:  func() (string, error) { return "t", nil },
		client: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, errors.New("x") })}}
	s.peers = append(s.peers, dead)

	text, isErr := toolCall(t, h, tok, "list_sessions", `{}`)
	if isErr {
		t.Fatalf("fan-out failed as a whole: %q", text)
	}
	var out struct {
		Hosts []struct {
			Host  string `json:"host"`
			OK    bool   `json:"ok"`
			Error string `json:"error"`
		} `json:"hosts"`
	}
	if err := json.Unmarshal([]byte(text), &out); err != nil || len(out.Hosts) != 3 {
		t.Fatalf("fan-out = %s (%v)", text, err)
	}
	want := map[string]bool{"s5": true, "s3": true, "s9": false}
	for _, hr := range out.Hosts {
		if hr.OK != want[hr.Host] || (!hr.OK && hr.Error == "") {
			t.Errorf("slot %+v", hr)
		}
	}
	// An explicit host does not fan out.
	if text, _ = toolCall(t, h, tok, "list_gates", `{"host":"s3"}`); strings.Contains(text, `"hosts"`) {
		t.Errorf("explicit host fanned out: %s", text)
	}
}

func TestListHosts(t *testing.T) {
	ts := httptest.NewServer(&fakePeer{status: 200})
	defer ts.Close()
	s, h, tok := gatewayWithPeer(t, peerFor(ts))
	s.peers = append(s.peers, &peer{name: "s9", base: "http://127.0.0.1:1", now: time.Now,
		client: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) { return nil, context.DeadlineExceeded })}})
	text, isErr := toolCall(t, h, tok, "list_hosts", `{}`)
	if isErr {
		t.Fatal(text)
	}
	var out struct {
		Hosts []map[string]any `json:"hosts"`
	}
	_ = json.Unmarshal([]byte(text), &out)
	if len(out.Hosts) != 3 || out.Hosts[0]["name"] != "s5" || out.Hosts[0]["self"] != true ||
		out.Hosts[1]["reachable"] != true || out.Hosts[1]["version"] != "2.24.0" ||
		out.Hosts[2]["reachable"] != false || out.Hosts[2]["error"] != "host s9: timed out" {
		t.Errorf("list_hosts = %s", text)
	}
}

func TestNoScopeMeansNoPeerCall(t *testing.T) {
	fp := &fakePeer{status: 200, body: `{"result":{}}`}
	ts := httptest.NewServer(fp)
	defer ts.Close()
	_, h, tok := gatewayWithPeer(t, peerFor(ts), "shell:attach")
	text, isErr := toolCall(t, h, tok, "decide_gate", `{"host":"s3","request_id":"r","decision":"allow"}`)
	if !isErr || !strings.Contains(text, "hook:approve") || fp.requests != 0 {
		t.Errorf("decide_gate without hook:approve → %q err=%v, peer requests=%d", text, isErr, fp.requests)
	}
}

func TestSSHArgs(t *testing.T) {
	got := strings.Join(sshArgs(Peer{SSH: "u@h", RemotePort: 7879}), " ")
	want := "-W 127.0.0.1:7879 -o BatchMode=yes -o ConnectTimeout=5 -o ServerAliveInterval=15 " +
		"-o ServerAliveCountMax=2 -o StrictHostKeyChecking=yes -- u@h"
	if got != want {
		t.Errorf("args = %q\nwant   %q", got, want)
	}
	got = strings.Join(sshArgs(Peer{SSH: "u@h", RemotePort: 9, SSHPort: 2222, IdentityFile: "/k"}), " ")
	if !strings.Contains(got, "-p 2222 -i /k -o IdentitiesOnly=yes -- u@h") || !strings.HasPrefix(got, "-W 127.0.0.1:9 ") {
		t.Errorf("args = %q", got)
	}
}

func TestTokenFileMustBePrivate(t *testing.T) {
	dir := t.TempDir()
	path := dir + "/t"
	if err := writeFile(path, "tok\n", 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := readTokenFile(path); err == nil || !strings.Contains(err.Error(), "0600") {
		t.Errorf("world-readable token file accepted: %v", err)
	}
	if err := writeFile(path, "tok\n", 0o600); err != nil {
		t.Fatal(err)
	}
	if tok, err := readTokenFile(path); err != nil || tok != "tok" {
		t.Errorf("0600 token file = %q %v", tok, err)
	}
	if _, err := readTokenFile(dir + "/missing"); err == nil {
		t.Error("missing token file accepted")
	}
}

func writeFile(path, content string, mode os.FileMode) error {
	if err := os.WriteFile(path, []byte(content), mode); err != nil {
		return err
	}
	return os.Chmod(path, mode) // WriteFile honours the umask; Chmod does not
}
