package mcp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"ymux-server/internal/auth"
	"ymux-server/internal/core"
)

const (
	ownerTok  = "owner-secret-token"
	verifier  = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	callback  = "https://claude.ai/api/mcp/auth_callback"
)

var goodCode = strings.Repeat("ab", 24) // 48 hex, like a real one-shot

// fakeDevices is the paired-device store: one one-shot, single use.
type fakeDevices struct {
	mu       sync.Mutex
	oneShots map[string]string
	scopes   map[string]string
	active   map[string]bool
}

func newFakeDevices() *fakeDevices {
	return &fakeDevices{oneShots: map[string]string{goodCode: "dev_1"},
		scopes: map[string]string{}, active: map[string]bool{}}
}

func (f *fakeDevices) Redeem(code, _ string) (string, string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	id, ok := f.oneShots[code]
	if !ok {
		return "", "", false
	}
	delete(f.oneShots, code)
	f.active[id], f.scopes[id] = true, "all"
	return id, "never-used", true
}

func (f *fakeDevices) SetDeviceScopes(id, scopes string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.active[id] {
		return false
	}
	f.scopes[id] = scopes
	return true
}

func (f *fakeDevices) ActiveDeviceScopes(id string) (string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.active[id] {
		return "", false
	}
	return f.scopes[id], true
}

func (f *fakeDevices) put(id string, active bool, scopes ...string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.active[id], f.scopes[id] = active, auth.NormalizeScopes(scopes)
}

type callLog struct {
	mu    sync.Mutex
	lines []string
}

func (c *callLog) add(s string) {
	c.mu.Lock()
	c.lines = append(c.lines, s)
	c.mu.Unlock()
}

func (c *callLog) all() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.lines...)
}

// stubTools mirrors the real tools' scopes: shell:attach for all, plus
// hook:approve / hook:deny for decide_gate by decision.
func stubTools(log *callLog) []core.CtlTool {
	shell := func(json.RawMessage) []string { return []string{"shell:attach"} }
	mk := func(name string, ro bool) core.CtlTool {
		return core.CtlTool{
			Name: name, Description: name + " tool", ReadOnly: ro, Scopes: shell,
			InputSchema: json.RawMessage(`{"type":"object","properties":{"x":{"type":"string"}}}`),
			Call: func(_ context.Context, args json.RawMessage) (any, error) {
				log.add(name + " " + string(args))
				return map[string]any{"tool": name}, nil
			},
		}
	}
	decide := mk("decide_gate", false)
	decide.Destructive = true
	decide.Scopes = func(raw json.RawMessage) []string {
		var in struct {
			Decision string `json:"decision"`
		}
		_ = json.Unmarshal(raw, &in)
		if in.Decision == "deny" {
			return []string{"shell:attach", "hook:deny"}
		}
		return []string{"shell:attach", "hook:approve"}
	}
	fail := mk("open_session", false)
	fail.Call = func(context.Context, json.RawMessage) (any, error) { return nil, core.CtlErrorf("cwd is outside the allowed roots") }
	return []core.CtlTool{mk("list_sessions", true), mk("list_gates", true), mk("send_prompt", false), decide, fail}
}

func newTestServer(t *testing.T) (*Server, *fakeDevices, *callLog, *http.ServeMux) {
	t.Helper()
	cfg, err := ParseConfig([]byte(`{"enabled":true,"public_url":"https://mcp.test","self":"s5"}`), "/home/u")
	if err != nil {
		t.Fatal(err)
	}
	dev, log := newFakeDevices(), &callLog{}
	s, err := New(cfg, ownerTok, dev, stubTools(log), "2.24.0")
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	s.RegisterRoutes(mux)
	return s, dev, log, mux
}

func do(h http.Handler, method, target, body string, hdr map[string]string) *httptest.ResponseRecorder {
	r := httptest.NewRequest(method, "https://mcp.test"+target, strings.NewReader(body))
	r.RemoteAddr = "127.0.0.1:40000" // nginx's side of the socket
	for k, v := range hdr {
		if k == "Host" {
			r.Host = v
			continue
		}
		r.Header.Set(k, v)
	}
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	return w
}

var formHdr = map[string]string{"Content-Type": "application/x-www-form-urlencoded"}

func withHdr(extra map[string]string) map[string]string {
	m := map[string]string{}
	for k, v := range formHdr {
		m[k] = v
	}
	for k, v := range extra {
		m[k] = v
	}
	return m
}

func register(t *testing.T, h http.Handler, name string) string {
	t.Helper()
	body := `{"redirect_uris":["` + callback + `"],"client_name":"` + name + `","token_endpoint_auth_method":"none"}`
	w := do(h, "POST", "/oauth/register", body, map[string]string{"Content-Type": "application/json"})
	if w.Code != http.StatusCreated {
		t.Fatalf("register → %d %s", w.Code, w.Body)
	}
	var out struct {
		ClientID string `json:"client_id"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	return out.ClientID
}

var csrfRE = regexp.MustCompile(`name="csrf" value="([^"]+)"`)

func authorizeQuery(cid, state string) url.Values {
	return url.Values{"response_type": {"code"}, "client_id": {cid}, "redirect_uri": {callback},
		"state": {state}, "code_challenge": {challenge}, "code_challenge_method": {"S256"},
		"resource": {"https://mcp.test/mcp"}}
}

// authorizeGET loads the consent page and returns its CSRF field and cookie.
func authorizeGET(t *testing.T, h http.Handler, cid, state string) (csrf, cookie string) {
	t.Helper()
	w := do(h, "GET", "/oauth/authorize?"+authorizeQuery(cid, state).Encode(), "", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("authorize GET → %d %s", w.Code, w.Body)
	}
	m := csrfRE.FindStringSubmatch(w.Body.String())
	if m == nil {
		t.Fatalf("no csrf field in %s", w.Body)
	}
	for _, c := range w.Result().Cookies() {
		if c.Name == csrfCookie {
			cookie = c.Name + "=" + c.Value
			if !c.Secure || !c.HttpOnly || c.SameSite != http.SameSiteStrictMode {
				t.Errorf("csrf cookie flags: %+v", c)
			}
		}
	}
	if cookie == "" {
		t.Fatal("no csrf cookie")
	}
	for _, want := range []string{"frame-ancestors 'none'", "form-action 'self' https://claude.ai"} {
		if !strings.Contains(w.Header().Get("Content-Security-Policy"), want) {
			t.Errorf("CSP lacks %q: %s", want, w.Header().Get("Content-Security-Policy"))
		}
	}
	return m[1], cookie
}

func authorizePOST(h http.Handler, cid, state, csrf, cookie, code, ip string) *httptest.ResponseRecorder {
	v := authorizeQuery(cid, state)
	v.Set("csrf", csrf)
	v.Set("code", code)
	return do(h, "POST", "/oauth/authorize", v.Encode(),
		withHdr(map[string]string{"Cookie": cookie, "X-Real-IP": ip, "Sec-Fetch-Site": "same-origin"}))
}

func tokenPOST(h http.Handler, v url.Values) *httptest.ResponseRecorder {
	return do(h, "POST", "/oauth/token", v.Encode(), withHdr(nil))
}

type tokens struct {
	Access  string `json:"access_token"`
	Refresh string `json:"refresh_token"`
	Type    string `json:"token_type"`
	Expires int    `json:"expires_in"`
}

// connect runs the whole flow and returns the issued tokens and client id.
func connect(t *testing.T, h http.Handler, name string) (tokens, string, string) {
	t.Helper()
	cid := register(t, h, name)
	csrf, cookie := authorizeGET(t, h, cid, "st-1")
	w := authorizePOST(h, cid, "st-1", csrf, cookie, goodCode, "203.0.113.5")
	if w.Code != http.StatusFound {
		t.Fatalf("authorize POST → %d %s", w.Code, w.Body)
	}
	loc, err := url.Parse(w.Header().Get("Location"))
	if err != nil || loc.Scheme+"://"+loc.Host+loc.Path != callback {
		t.Fatalf("Location = %q", w.Header().Get("Location"))
	}
	q := loc.Query()
	if q.Get("state") != "st-1" || q.Get("iss") != "https://mcp.test" || q.Get("code") == "" {
		t.Fatalf("callback query = %v", q)
	}
	w = tokenPOST(h, url.Values{"grant_type": {"authorization_code"}, "client_id": {cid},
		"code": {q.Get("code")}, "redirect_uri": {callback}, "code_verifier": {verifier}})
	if w.Code != http.StatusOK || w.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("token → %d %s (cache %q)", w.Code, w.Body, w.Header().Get("Cache-Control"))
	}
	var tk tokens
	_ = json.Unmarshal(w.Body.Bytes(), &tk)
	return tk, cid, q.Get("code")
}

func rpc(h http.Handler, access, body string, extra map[string]string) *httptest.ResponseRecorder {
	hdr := map[string]string{"Content-Type": "application/json", "Authorization": "Bearer " + access}
	for k, v := range extra {
		hdr[k] = v
	}
	return do(h, "POST", "/mcp", body, hdr)
}

// toolCall returns the text of the result and its isError flag.
func toolCall(t *testing.T, h http.Handler, access, name, args string) (string, bool) {
	t.Helper()
	w := rpc(h, access, `{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"`+name+`","arguments":`+args+`}}`, nil)
	if w.Code != http.StatusOK {
		t.Fatalf("tools/call %s → %d %s", name, w.Code, w.Body)
	}
	var out struct {
		Result struct {
			Content []struct{ Text string } `json:"content"`
			IsError bool                    `json:"isError"`
		} `json:"result"`
		Error *rpcErrObj `json:"error"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || out.Error != nil || len(out.Result.Content) == 0 {
		t.Fatalf("tools/call %s body = %s (%v)", name, w.Body, err)
	}
	return out.Result.Content[0].Text, out.Result.IsError
}

func TestMetadata(t *testing.T) {
	_, _, _, h := newTestServer(t)
	var prm, as map[string]any
	for _, p := range []string{"/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"} {
		w := do(h, "GET", p, "", nil)
		if w.Code != 200 {
			t.Fatalf("%s → %d", p, w.Code)
		}
		_ = json.Unmarshal(w.Body.Bytes(), &prm)
		if prm["resource"] != "https://mcp.test/mcp" || prm["authorization_servers"].([]any)[0] != "https://mcp.test" {
			t.Errorf("PRM = %v", prm)
		}
	}
	w := do(h, "GET", "/.well-known/oauth-authorization-server", "", nil)
	_ = json.Unmarshal(w.Body.Bytes(), &as)
	if as["issuer"] != "https://mcp.test" || as["token_endpoint"] != "https://mcp.test/oauth/token" ||
		as["registration_endpoint"] != "https://mcp.test/oauth/register" ||
		as["code_challenge_methods_supported"].([]any)[0] != "S256" ||
		as["token_endpoint_auth_methods_supported"].([]any)[0] != "none" {
		t.Errorf("AS metadata = %v", as)
	}
}

func TestFullOAuthFlowThenMCP(t *testing.T) {
	s, dev, log, h := newTestServer(t)
	tk, _, _ := connect(t, h, "Claude")
	if tk.Type != "Bearer" || tk.Expires != 3600 || tk.Access == "" || tk.Refresh == "" {
		t.Fatalf("tokens = %+v", tk)
	}
	// The device holds exactly the MCP scopes, whatever the issuer wrote.
	if got := dev.scopes["dev_1"]; got != auth.NormalizeScopes(mcpScopes) {
		t.Errorf("device scopes = %q", got)
	}
	// initialize negotiates the client's version.
	w := rpc(h, tk.Access, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`, nil)
	var init struct {
		Result struct {
			ProtocolVersion string         `json:"protocolVersion"`
			ServerInfo      map[string]any `json:"serverInfo"`
		} `json:"result"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &init)
	if w.Code != 200 || init.Result.ProtocolVersion != "2025-06-18" || init.Result.ServerInfo["name"] != "ymux" {
		t.Errorf("initialize → %d %s", w.Code, w.Body)
	}
	w = rpc(h, tk.Access, `{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}`, nil)
	if !strings.Contains(w.Body.String(), `"protocolVersion":"2025-11-25"`) {
		t.Errorf("unknown version did not fall back to the latest: %s", w.Body)
	}
	// tools/list: list_hosts + the five stubs, each with a host property.
	w = rpc(h, tk.Access, `{"jsonrpc":"2.0","id":3,"method":"tools/list"}`, nil)
	var list struct {
		Result struct {
			Tools []struct {
				Name        string         `json:"name"`
				InputSchema map[string]any `json:"inputSchema"`
				Annotations map[string]any `json:"annotations"`
			} `json:"tools"`
		} `json:"result"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &list)
	if len(list.Result.Tools) != 6 || list.Result.Tools[0].Name != "list_hosts" {
		t.Fatalf("tools/list = %s", w.Body)
	}
	for _, tl := range list.Result.Tools {
		if _, ok := tl.InputSchema["properties"].(map[string]any)["host"]; !ok && tl.Name != "list_hosts" {
			t.Errorf("tool %s has no host property", tl.Name)
		}
		if tl.Name == "decide_gate" && tl.Annotations["destructiveHint"] != true {
			t.Errorf("decide_gate annotations = %v", tl.Annotations)
		}
		if tl.Name == "list_sessions" && tl.Annotations["readOnlyHint"] != true {
			t.Errorf("list_sessions annotations = %v", tl.Annotations)
		}
	}
	// A local call: the host argument is stripped, the result is tagged.
	text, isErr := toolCall(t, h, tk.Access, "send_prompt", `{"x":"1","host":"s5"}`)
	if isErr || !strings.Contains(text, `"host":"s5"`) {
		t.Errorf("send_prompt = %q err=%v", text, isErr)
	}
	if got := log.all(); len(got) != 1 || got[0] != `send_prompt {"x":"1"}` {
		t.Errorf("tool saw %v", got)
	}
	// No host on a fan-out tool: one slot per host (here only the gateway).
	text, _ = toolCall(t, h, tk.Access, "list_sessions", `{}`)
	if !strings.Contains(text, `"hosts":[{"host":"s5","ok":true`) {
		t.Errorf("fan-out = %s", text)
	}
	// A CtlError is a tool error the model reads.
	if text, isErr = toolCall(t, h, tk.Access, "open_session", `{}`); !isErr || !strings.Contains(text, "outside the allowed roots") {
		t.Errorf("open_session = %q err=%v", text, isErr)
	}
	// Refresh issues a new working pair.
	w = tokenPOST(h, url.Values{"grant_type": {"refresh_token"}, "client_id": {clientOf(t, s, tk.Refresh)},
		"refresh_token": {tk.Refresh}})
	var tk2 tokens
	_ = json.Unmarshal(w.Body.Bytes(), &tk2)
	if w.Code != 200 || tk2.Access == "" {
		t.Fatalf("refresh → %d %s", w.Code, w.Body)
	}
	if w = rpc(h, tk2.Access, `{"jsonrpc":"2.0","id":4,"method":"ping"}`, nil); w.Code != 200 {
		t.Errorf("refreshed token → %d", w.Code)
	}
}

func clientOf(t *testing.T, s *Server, refresh string) string {
	t.Helper()
	c, err := s.keys.open(refresh, "refresh", s.now())
	if err != nil {
		t.Fatal(err)
	}
	return c.Cid
}

func TestRegisterOnlyAllowsConfiguredCallbacks(t *testing.T) {
	_, _, _, h := newTestServer(t)
	hdr := map[string]string{"Content-Type": "application/json"}
	for body, why := range map[string]string{
		`{"redirect_uris":["https://evil.example/cb"]}`:                                            "foreign callback",
		`{"redirect_uris":[]}`:                                                                     "none",
		`{"redirect_uris":["` + callback + `"],"token_endpoint_auth_method":"client_secret_post"}`: "secret auth",
		`{"redirect_uris":["` + callback + `"],"grant_types":["password"]}`:                        "password grant",
		`not json`: "bad body",
	} {
		if w := do(h, "POST", "/oauth/register", body, hdr); w.Code != http.StatusBadRequest {
			t.Errorf("%s → %d, want 400", why, w.Code)
		}
	}
	// The registration limit.
	var last int
	for i := 0; i < 11; i++ {
		last = do(h, "POST", "/oauth/register", `{"redirect_uris":["`+callback+`"]}`,
			map[string]string{"Content-Type": "application/json", "X-Real-IP": "198.51.100.9"}).Code
	}
	if last != http.StatusTooManyRequests {
		t.Errorf("11th registration from one IP → %d, want 429", last)
	}
}

func TestAuthorizeRefusals(t *testing.T) {
	_, dev, _, h := newTestServer(t)
	cid := register(t, h, "Claude")

	// An unregistered redirect never redirects.
	q := authorizeQuery(cid, "s")
	q.Set("redirect_uri", "https://evil.example/cb")
	if w := do(h, "GET", "/oauth/authorize?"+q.Encode(), "", nil); w.Code != 400 || w.Header().Get("Location") != "" {
		t.Errorf("foreign redirect → %d loc=%q", w.Code, w.Header().Get("Location"))
	}
	if w := do(h, "GET", "/oauth/authorize?client_id=forged&redirect_uri="+url.QueryEscape(callback), "", nil); w.Code != 400 {
		t.Errorf("forged client → %d", w.Code)
	}
	// Protocol errors on a valid client redirect back with an error.
	q = authorizeQuery(cid, "s")
	q.Set("code_challenge_method", "plain")
	if w := do(h, "GET", "/oauth/authorize?"+q.Encode(), "", nil); w.Code != 302 ||
		!strings.Contains(w.Header().Get("Location"), "error=invalid_request") {
		t.Errorf("plain PKCE → %d %q", w.Code, w.Header().Get("Location"))
	}
	q = authorizeQuery(cid, "s")
	q.Set("resource", "https://other.example/mcp")
	if w := do(h, "GET", "/oauth/authorize?"+q.Encode(), "", nil); !strings.Contains(w.Header().Get("Location"), "invalid_target") {
		t.Errorf("foreign resource → %q", w.Header().Get("Location"))
	}

	csrf, cookie := authorizeGET(t, h, cid, "s")
	cases := []struct {
		name         string
		csrf, cookie string
		state        string
		code         string
		want         int
	}{
		{"no cookie", csrf, "", "s", goodCode, 403},
		{"no csrf field", "", cookie, "s", goodCode, 403},
		{"csrf for another state", csrf, cookie, "other", goodCode, 403},
		{"csrf with another nonce", csrf, csrfCookie + "=AAAAAAAAAAAAAAAAAAAAAA", "s", goodCode, 403},
		{"wrong code", csrf, cookie, "s", strings.Repeat("cd", 24), 403},
		{"malformed code", csrf, cookie, "s", "123456", 403},
	}
	for i, c := range cases {
		w := authorizePOST(h, cid, c.state, c.csrf, c.cookie, c.code, "192.0.2."+string(rune('1'+i)))
		if w.Code != c.want || w.Header().Get("Location") != "" {
			t.Errorf("%s → %d loc=%q", c.name, w.Code, w.Header().Get("Location"))
		}
	}
	if _, kept := dev.oneShots[goodCode]; !kept {
		t.Error("a refused request consumed the pairing code")
	}
	// A cross-site POST is refused outright.
	v := authorizeQuery(cid, "s")
	v.Set("csrf", csrf)
	v.Set("code", goodCode)
	w := do(h, "POST", "/oauth/authorize", v.Encode(), withHdr(map[string]string{"Cookie": cookie, "Sec-Fetch-Site": "cross-site"}))
	if w.Code != 403 {
		t.Errorf("cross-site POST → %d", w.Code)
	}
}

func TestAuthorizeRateLimitAndLockout(t *testing.T) {
	_, dev, _, h := newTestServer(t)
	cid := register(t, h, "Claude")
	csrf, cookie := authorizeGET(t, h, cid, "s")
	wrong := strings.Repeat("cd", 24)

	// One address: the sixth attempt is throttled even with the right code.
	for i := 0; i < 5; i++ {
		if w := authorizePOST(h, cid, "s", csrf, cookie, wrong, "198.51.100.1"); w.Code != 403 {
			t.Fatalf("attempt %d → %d", i, w.Code)
		}
	}
	if w := authorizePOST(h, cid, "s", csrf, cookie, goodCode, "198.51.100.1"); w.Code != 429 {
		t.Errorf("6th attempt from one IP → %d, want 429", w.Code)
	}
	if _, kept := dev.oneShots[goodCode]; !kept {
		t.Error("the good code was consumed while throttled")
	}
	// Many addresses: 20+ failures only log; nobody else is locked out.
	for i := 5; i < 30; i++ {
		authorizePOST(h, cid, "s", csrf, cookie, wrong, "203.0.113."+string(rune('a'+i)))
	}
	if w := authorizePOST(h, cid, "s", csrf, cookie, goodCode, "203.0.113.250"); w.Code != 302 {
		t.Errorf("the owner after a spread-out flood → %d, want 302", w.Code)
	}
}

func TestOnlyFailuresCountAndXRealIPOnlyFromLoopback(t *testing.T) {
	s, _, _, _ := newTestServer(t)
	now := s.now()
	for i := 0; i < 10; i++ { // successes never call add
		if s.authLim.full("198.51.100.7", now) {
			t.Fatal("a clean address reads as full")
		}
	}
	r := httptest.NewRequest("POST", "https://mcp.test/oauth/token", nil)
	r.RemoteAddr = "198.51.100.8:5555"
	r.Header.Set("X-Real-IP", "10.9.9.9")
	if got := clientIP(r); got != "198.51.100.8" {
		t.Errorf("direct client chose its key: %q", got)
	}
	r.RemoteAddr = "127.0.0.1:5555"
	if got := clientIP(r); got != "10.9.9.9" {
		t.Errorf("behind nginx: %q", got)
	}
}

func TestTokenEndpointRules(t *testing.T) {
	s, _, _, h := newTestServer(t)
	cid := register(t, h, "Claude")
	csrf, cookie := authorizeGET(t, h, cid, "s")
	w := authorizePOST(h, cid, "s", csrf, cookie, goodCode, "203.0.113.5")
	loc, _ := url.Parse(w.Header().Get("Location"))
	code := loc.Query().Get("code")
	base := func() url.Values {
		return url.Values{"grant_type": {"authorization_code"}, "client_id": {cid}, "code": {code},
			"redirect_uri": {callback}, "code_verifier": {verifier}}
	}
	check := func(name string, v url.Values, want int, errCode string) {
		t.Helper()
		w := tokenPOST(h, v)
		if w.Code != want || (errCode != "" && !strings.Contains(w.Body.String(), errCode)) {
			t.Errorf("%s → %d %s", name, w.Code, w.Body)
		}
	}
	bad := base()
	bad.Set("code_verifier", strings.Repeat("a", 43))
	check("wrong verifier", bad, 400, "invalid_grant")
	// The wrong try consumed the code: the right verifier now fails too.
	check("code after a failed try", base(), 400, "invalid_grant")

	// A fresh code: wrong redirect, other client.
	for _, mod := range []func(v url.Values){
		func(v url.Values) { v.Set("redirect_uri", "https://claude.ai/other") },
		func(v url.Values) { v.Set("client_id", register(t, h, "Other")) },
	} {
		s.codes.put(codeEntry{dev: "dev_1", cid: cid, ru: callback, challenge: challenge, exp: s.now().Add(time.Minute)}, s.now())
		v := base()
		for k := range s.codes.m {
			v.Set("code", k)
		}
		mod(v)
		check("mismatch", v, 400, "invalid_grant")
	}
	check("unknown client", url.Values{"grant_type": {"authorization_code"}, "client_id": {"x"}}, 401, "invalid_client")
	check("bad grant", url.Values{"grant_type": {"password"}, "client_id": {cid}}, 400, "unsupported_grant_type")
	check("foreign resource", func() url.Values { v := base(); v.Set("resource", "https://x/mcp"); return v }(), 400, "invalid_target")

	// A refresh token of one client does not work for another.
	tk, _, _ := connectAgain(t, s, h)
	check("refresh for another client", url.Values{"grant_type": {"refresh_token"}, "client_id": {cid},
		"refresh_token": {tk.Refresh}}, 400, "invalid_grant")
}

// connectAgain connects a second device (a fresh one-shot) for token tests.
func connectAgain(t *testing.T, s *Server, h http.Handler) (tokens, string, string) {
	t.Helper()
	dev := s.dev.(*fakeDevices)
	dev.mu.Lock()
	dev.oneShots[goodCode] = "dev_2"
	dev.mu.Unlock()
	// Fresh limiter windows: the previous test steps used the same IP.
	s.authLim, s.lock = newLimiter(5, time.Minute), &lockout{max: 20, window: time.Minute, hold: time.Minute}
	return connect(t, h, "Second")
}

func TestMCPAuthentication(t *testing.T) {
	s, dev, _, h := newTestServer(t)
	tk, _, _ := connect(t, h, "Claude")
	body := `{"jsonrpc":"2.0","id":1,"method":"ping"}`
	hdr := map[string]string{"Content-Type": "application/json"}

	w := do(h, "POST", "/mcp", body, hdr)
	wantMeta := `resource_metadata="https://mcp.test/.well-known/oauth-protected-resource"`
	if w.Code != 401 || !strings.Contains(w.Header().Get("WWW-Authenticate"), wantMeta) ||
		strings.Contains(w.Header().Get("WWW-Authenticate"), "error=") {
		t.Errorf("no token → %d %q", w.Code, w.Header().Get("WWW-Authenticate"))
	}
	for name, tok := range map[string]string{
		"owner token":       ownerTok,
		"garbage":           "nonsense",
		"refresh as access": tk.Refresh,
	} {
		w := rpc(h, tok, body, nil)
		if w.Code != 401 || !strings.Contains(w.Header().Get("WWW-Authenticate"), `error="invalid_token"`) {
			t.Errorf("%s → %d %q", name, w.Code, w.Header().Get("WWW-Authenticate"))
		}
	}
	// A token for another audience.
	other := s.keys.seal(claims{Typ: "access", Dev: "dev_1", Aud: "https://elsewhere/mcp", Exp: s.now().Add(time.Hour).Unix()})
	if w := rpc(h, other, body, nil); w.Code != 401 {
		t.Errorf("wrong audience → %d", w.Code)
	}
	if w := rpc(h, tk.Access, body, nil); w.Code != 200 {
		t.Fatalf("valid token → %d", w.Code)
	}
	// Expiry.
	real := s.now
	s.now = func() time.Time { return real().Add(2 * time.Hour) }
	if w := rpc(h, tk.Access, body, nil); w.Code != 401 {
		t.Errorf("expired access token → %d", w.Code)
	}
	s.now = real
	// Revocation takes effect at once.
	dev.put("dev_1", false)
	if w := rpc(h, tk.Access, body, nil); w.Code != 401 {
		t.Errorf("revoked device → %d", w.Code)
	}
}

func TestMCPTransportRules(t *testing.T) {
	_, _, _, h := newTestServer(t)
	tk, _, _ := connect(t, h, "Claude")
	ping := `{"jsonrpc":"2.0","id":1,"method":"ping"}`
	for _, m := range []string{"GET", "DELETE"} {
		if w := do(h, m, "/mcp", "", nil); w.Code != 405 {
			t.Errorf("%s /mcp → %d, want 405", m, w.Code)
		}
	}
	if w := do(h, "POST", "/mcp", ping, map[string]string{"Authorization": "Bearer " + tk.Access, "Content-Type": "text/plain"}); w.Code != 415 {
		t.Errorf("text/plain → %d", w.Code)
	}
	if w := rpc(h, tk.Access, `[`+ping+`]`, nil); w.Code != 400 {
		t.Errorf("batch → %d", w.Code)
	}
	if w := rpc(h, tk.Access, `{`, nil); w.Code != 400 || !strings.Contains(w.Body.String(), "-32700") {
		t.Errorf("bad JSON → %d %s", w.Code, w.Body)
	}
	if w := rpc(h, tk.Access, `{"jsonrpc":"2.0","method":"notifications/initialized"}`, nil); w.Code != 202 || w.Body.Len() != 0 {
		t.Errorf("notification → %d %q", w.Code, w.Body)
	}
	if w := rpc(h, tk.Access, `{"jsonrpc":"2.0","id":1,"method":"nope"}`, nil); !strings.Contains(w.Body.String(), "-32601") {
		t.Errorf("unknown method → %s", w.Body)
	}
	if w := rpc(h, tk.Access, ping, map[string]string{"MCP-Protocol-Version": "1999-01-01"}); w.Code != 400 {
		t.Errorf("bad protocol header → %d", w.Code)
	}
	if w := rpc(h, tk.Access, ping, map[string]string{"MCP-Protocol-Version": "2025-06-18"}); w.Code != 200 {
		t.Errorf("good protocol header → %d", w.Code)
	}
	if w := rpc(h, tk.Access, ping, map[string]string{"Host": "evil.test"}); w.Code != 403 {
		t.Errorf("foreign Host → %d", w.Code)
	}
	if w := rpc(h, tk.Access, ping, map[string]string{"Origin": "https://evil.test"}); w.Code != 403 {
		t.Errorf("foreign Origin → %d", w.Code)
	}
	if w := rpc(h, tk.Access, ping, map[string]string{"Origin": "https://claude.ai"}); w.Code != 200 {
		t.Errorf("claude.ai Origin → %d", w.Code)
	}
}

func TestDecideGateNeedsTheMatchingHookScope(t *testing.T) {
	s, dev, log, h := newTestServer(t)
	mint := func(id string, scopes ...string) string {
		dev.put(id, true, scopes...)
		return s.keys.seal(claims{Typ: "access", Dev: id, Aud: s.cfg.Resource(), Exp: s.now().Add(time.Hour).Unix()})
	}
	allow := `{"request_id":"r1","decision":"allow"}`
	deny := `{"request_id":"r1","decision":"deny"}`

	shellOnly := mint("d_a", "shell:attach")
	for _, args := range []string{allow, deny} {
		text, isErr := toolCall(t, h, shellOnly, "decide_gate", args)
		if !isErr || !strings.Contains(text, "lacks the hook:") {
			t.Errorf("shell-only device, %s → %q err=%v", args, text, isErr)
		}
	}
	if len(log.all()) != 0 {
		t.Fatalf("a refused call reached the tool: %v", log.all())
	}
	denyOnly := mint("d_b", "shell:attach", "hook:deny")
	if text, isErr := toolCall(t, h, denyOnly, "decide_gate", allow); !isErr || !strings.Contains(text, "hook:approve") {
		t.Errorf("deny-only device allowing → %q err=%v", text, isErr)
	}
	if _, isErr := toolCall(t, h, denyOnly, "decide_gate", deny); isErr {
		t.Error("deny-only device could not deny")
	}
	full := mint("d_c", "shell:attach", "hook:approve", "hook:deny")
	if _, isErr := toolCall(t, h, full, "decide_gate", allow); isErr {
		t.Error("a fully scoped device could not allow")
	}
	// No shell:attach: nothing works, not even a read tool or list_hosts.
	noShell := mint("d_d", "hook:approve")
	for _, name := range []string{"list_sessions", "list_hosts", "send_prompt"} {
		if text, isErr := toolCall(t, h, noShell, name, `{}`); !isErr || !strings.Contains(text, "shell:attach") {
			t.Errorf("%s without shell:attach → %q err=%v", name, text, isErr)
		}
	}
	// Scope changes apply on the next call (the device row is re-read every time).
	dev.put("d_c", true, "shell:attach")
	if _, isErr := toolCall(t, h, full, "decide_gate", allow); !isErr {
		t.Error("a narrowed device still could allow")
	}
}

func TestUnknownHostAndBadArguments(t *testing.T) {
	s, dev, _, h := newTestServer(t)
	dev.put("d", true, "shell:attach")
	tok := s.keys.seal(claims{Typ: "access", Dev: "d", Aud: s.cfg.Resource(), Exp: s.now().Add(time.Hour).Unix()})
	if text, isErr := toolCall(t, h, tok, "send_prompt", `{"host":"nope"}`); !isErr || !strings.Contains(text, "unknown host") {
		t.Errorf("unknown host → %q", text)
	}
	if text, isErr := toolCall(t, h, tok, "send_prompt", `{"host":5}`); !isErr || !strings.Contains(text, "host must be a string") {
		t.Errorf("non-string host → %q", text)
	}
	if text, isErr := toolCall(t, h, tok, "send_prompt", `[1]`); !isErr || !strings.Contains(text, "JSON object") {
		t.Errorf("array arguments → %q", text)
	}
	if text, isErr := toolCall(t, h, tok, "no_such_tool", `{}`); !isErr || text != "unknown tool" {
		t.Errorf("unknown tool → %q", text)
	}
}

func TestOffByDefault(t *testing.T) {
	if _, err := New(nil, ownerTok, newFakeDevices(), nil, "v"); err == nil {
		t.Error("New accepted a nil config")
	}
	cfg, _ := ParseConfig([]byte(`{"peer_api":true}`), "/h")
	if _, err := New(cfg, ownerTok, newFakeDevices(), nil, "v"); err == nil {
		t.Error("New accepted a config with enabled=false")
	}
	cfg, _ = ParseConfig([]byte(`{"enabled":true,"public_url":"https://mcp.test"}`), "/h")
	if _, err := New(cfg, ownerTok, nil, nil, "v"); err == nil {
		t.Error("New accepted a missing device store")
	}
	if _, err := New(cfg, "", newFakeDevices(), nil, "v"); err == nil {
		t.Error("New accepted an empty owner token")
	}
}
