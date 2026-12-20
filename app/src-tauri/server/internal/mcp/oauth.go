package mcp

// oauth.go — the OAuth 2.1 authorization server in front of /mcp: RFC 9728 and
// RFC 8414 metadata, stateless dynamic client registration (RFC 7591), the
// authorize page, and the token endpoint (PKCE S256, refresh).
//
// What proves the owner is present is a pairing one-shot the owner minted with
// `ymux-server mcp-code` (48 hex, single use, 5 min): 192 bits, so it cannot be
// guessed, unlike the 6-digit browser-pairing code, which is only a matching
// aid. The redeemed device keeps NO usable token (the one Redeem returns is
// dropped); the connector holds signed access / refresh tokens instead, so a
// leaked connector token cannot reach the shell WebSocket on /api/v2.

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"html/template"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"ymux-server/internal/auth"
)

const csrfCookie = "__Host-ymux_mcp_csrf"

var codeRE = regexp.MustCompile(`^[0-9a-f]{48}$`)

// clientIP trusts X-Real-IP only from loopback, where nginx sits; a direct
// client cannot pick its own rate-limit key.
func clientIP(r *http.Request) string {
	h, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		h = r.RemoteAddr
	}
	if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
		if v := strings.TrimSpace(r.Header.Get("X-Real-IP")); v != "" { // nginx overwrites it
			return ctlClip(v, 64)
		}
	}
	return h
}

func (s *Server) handlePRM(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"resource":                 s.cfg.Resource(),
		"authorization_servers":    []string{s.cfg.Issuer()},
		"bearer_methods_supported": []string{"header"},
		"scopes_supported":         []string{"mcp"},
		"resource_name":            "ymux",
	})
}

func (s *Server) handleASMeta(w http.ResponseWriter, _ *http.Request) {
	iss := s.cfg.Issuer()
	writeJSON(w, http.StatusOK, map[string]any{
		"issuer":                                iss,
		"authorization_endpoint":                iss + "/oauth/authorize",
		"token_endpoint":                        iss + "/oauth/token",
		"registration_endpoint":                 iss + "/oauth/register",
		"response_types_supported":              []string{"code"},
		"grant_types_supported":                 []string{"authorization_code", "refresh_token"},
		"code_challenge_methods_supported":      []string{"S256"},
		"token_endpoint_auth_methods_supported": []string{"none"},
		"scopes_supported":                      []string{"mcp"},
		"authorization_response_iss_parameter_supported": true,
	})
}

func oauthErr(w http.ResponseWriter, status int, code, desc string) {
	writeJSON(w, status, map[string]string{"error": code, "error_description": desc})
}

// ── registration ─────────────────────────────────────────────────────────

// handleRegister is stateless: the client id IS the signed registration, so a
// flood of registrations stores nothing.
func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	if !s.regLim.allow(clientIP(r), s.now()) {
		oauthErr(w, http.StatusTooManyRequests, "slow_down", "too many registrations")
		return
	}
	var in struct {
		RedirectURIs []string `json:"redirect_uris"`
		ClientName   string   `json:"client_name"`
		AuthMethod   string   `json:"token_endpoint_auth_method"`
		GrantTypes   []string `json:"grant_types"`
		ResponseType []string `json:"response_types"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8<<10)).Decode(&in) != nil {
		oauthErr(w, http.StatusBadRequest, "invalid_client_metadata", "body is not valid JSON")
		return
	}
	if len(in.RedirectURIs) == 0 || len(in.RedirectURIs) > 5 {
		oauthErr(w, http.StatusBadRequest, "invalid_redirect_uri", "give one to five redirect_uris")
		return
	}
	for _, ru := range in.RedirectURIs {
		if !s.redirectOK[ru] {
			oauthErr(w, http.StatusBadRequest, "invalid_redirect_uri", "redirect_uri is not allowed on this server")
			return
		}
	}
	if in.AuthMethod != "" && in.AuthMethod != "none" {
		oauthErr(w, http.StatusBadRequest, "invalid_client_metadata", "only token_endpoint_auth_method none is supported")
		return
	}
	for _, g := range in.GrantTypes {
		if g != "authorization_code" && g != "refresh_token" {
			oauthErr(w, http.StatusBadRequest, "invalid_client_metadata", "unsupported grant type")
			return
		}
	}
	for _, t := range in.ResponseType {
		if t != "code" {
			oauthErr(w, http.StatusBadRequest, "invalid_client_metadata", "unsupported response type")
			return
		}
	}
	name := strings.Map(func(r rune) rune {
		if r < 0x20 || r == 0x7f {
			return -1
		}
		return r
	}, in.ClientName)
	if name = ctlClip(strings.TrimSpace(name), 64); name == "" {
		name = "MCP client"
	}
	now := s.now()
	cid := s.keys.seal(claims{Typ: "client", Name: name, RU: in.RedirectURIs,
		Iat: now.Unix(), Exp: now.Add(365 * 24 * time.Hour).Unix()})
	logger.Info("mcp client registered", "redirects", len(in.RedirectURIs))
	writeJSON(w, http.StatusCreated, map[string]any{
		"client_id": cid, "client_id_issued_at": now.Unix(), "client_name": name,
		"redirect_uris": in.RedirectURIs, "grant_types": []string{"authorization_code", "refresh_token"},
		"response_types": []string{"code"}, "token_endpoint_auth_method": "none",
	})
}

// ── authorize ────────────────────────────────────────────────────────────

type authParams struct {
	client                                            claims
	clientID, redirectURI, state, challenge, resource string
}

type authErr struct{ code, desc string }

func ctrl(s string) bool { return hasControl(s) }

// parseAuthParams validates an authorization request. A problem with the
// client or the redirect URI is fatal and must NOT redirect (fatal != ""); any
// other problem is returned as a redirectable error.
func (s *Server) parseAuthParams(v url.Values) (p authParams, fatal string, rerr *authErr) {
	cid := v.Get("client_id")
	c, err := s.keys.open(cid, "client", s.now())
	if err != nil {
		return p, "This connection request is not valid. Start again from the app.", nil
	}
	ru := v.Get("redirect_uri")
	ok := s.redirectOK[ru]
	if ok {
		ok = false
		for _, x := range c.RU {
			if x == ru {
				ok = true
			}
		}
	}
	if !ok {
		return p, "The return address of this request is not registered.", nil
	}
	p = authParams{client: c, clientID: cid, redirectURI: ru, state: v.Get("state"),
		challenge: v.Get("code_challenge"), resource: v.Get("resource")}
	switch {
	case len(p.state) > 512 || ctrl(p.state):
		return p, "", &authErr{"invalid_request", "bad state"}
	case v.Get("response_type") != "code":
		return p, "", &authErr{"unsupported_response_type", "response_type must be code"}
	case v.Get("code_challenge_method") != "S256" || !challengeRE.MatchString(p.challenge):
		return p, "", &authErr{"invalid_request", "PKCE with S256 is required"}
	case p.resource != "" && p.resource != s.cfg.Resource():
		return p, "", &authErr{"invalid_target", "unknown resource"}
	}
	return p, "", nil
}

func (s *Server) redirectError(w http.ResponseWriter, r *http.Request, p authParams, e *authErr) {
	u, err := url.Parse(p.redirectURI)
	if err != nil {
		s.errPage(w, http.StatusBadRequest, "Bad return address.")
		return
	}
	q := u.Query()
	q.Set("error", e.code)
	q.Set("error_description", e.desc)
	if p.state != "" {
		q.Set("state", p.state)
	}
	q.Set("iss", s.cfg.Issuer())
	u.RawQuery = q.Encode()
	http.Redirect(w, r, u.String(), http.StatusFound)
}

type pageData struct {
	ClientName, RedirectHost, Error, ClientID, RedirectURI, State, Challenge, Resource, CSRF string
}

var authPage = template.Must(template.New("authorize").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ymux - connect</title>
<style>body{font:16px system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem}input[type=text]{width:100%;font:inherit;padding:.5rem;box-sizing:border-box}button{font:inherit;padding:.5rem 1rem;margin-top:1rem}.err{color:#b00020}code{background:#eee;padding:0 .2rem}</style>
</head><body><main>
<h1>Connect to ymux</h1>
<p><strong>{{.ClientName}}</strong> asks to control the terminal sessions on this machine: read their output, open sessions, send prompts and answer permission requests.</p>
<p>After you confirm, you return to <code>{{.RedirectHost}}</code>.</p>
{{if .Error}}<p class="err" role="alert">{{.Error}}</p>{{end}}
<form method="post" action="/oauth/authorize" autocomplete="off">
<label for="code">Pairing code. Run <code>ymux-server mcp-code</code> on this machine to get one.</label>
<input id="code" name="code" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" required maxlength="64">
<input type="hidden" name="response_type" value="code">
<input type="hidden" name="client_id" value="{{.ClientID}}">
<input type="hidden" name="redirect_uri" value="{{.RedirectURI}}">
<input type="hidden" name="state" value="{{.State}}">
<input type="hidden" name="code_challenge" value="{{.Challenge}}">
<input type="hidden" name="code_challenge_method" value="S256">
<input type="hidden" name="resource" value="{{.Resource}}">
<input type="hidden" name="csrf" value="{{.CSRF}}">
<button type="submit">Allow</button>
</form></main></body></html>`))

var errTmpl = template.Must(template.New("err").Parse(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ymux - connect</title></head>
<body><main><h1>Cannot connect</h1><p role="alert">{{.}}</p></main></body></html>`))

func (s *Server) pageHeaders(w http.ResponseWriter, redirectURI string) {
	origin := ""
	if u, err := url.Parse(redirectURI); err == nil && u.Host != "" {
		origin = " " + u.Scheme + "://" + u.Host
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	// form-action lists the callback origin: Chrome applies it to the redirect after the POST.
	h.Set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'"+origin+
		"; frame-ancestors 'none'; base-uri 'none'")
	h.Set("X-Frame-Options", "DENY")
	h.Set("Referrer-Policy", "no-referrer")
}

func (s *Server) errPage(w http.ResponseWriter, status int, msg string) {
	s.pageHeaders(w, "")
	w.WriteHeader(status)
	_ = errTmpl.Execute(w, msg)
}

func csrfBind(nonce string, p authParams) string {
	h := sha256.Sum256([]byte(strings.Join([]string{nonce, p.clientID, p.redirectURI, p.challenge, p.state, p.resource}, "\x00")))
	return hex.EncodeToString(h[:])
}

func (s *Server) renderForm(w http.ResponseWriter, status int, p authParams, nonce, msg string) {
	host := ""
	if u, err := url.Parse(p.redirectURI); err == nil {
		host = u.Host
	}
	tok := s.keys.seal(claims{Typ: "csrf", Bind: csrfBind(nonce, p), Exp: s.now().Add(10 * time.Minute).Unix()})
	s.pageHeaders(w, p.redirectURI)
	w.WriteHeader(status)
	_ = authPage.Execute(w, pageData{
		ClientName: p.client.Name, RedirectHost: host, Error: msg, ClientID: p.clientID,
		RedirectURI: p.redirectURI, State: p.state, Challenge: p.challenge, Resource: p.resource, CSRF: tok,
	})
}

func (s *Server) handleAuthorizeGet(w http.ResponseWriter, r *http.Request) {
	p, fatal, rerr := s.parseAuthParams(r.URL.Query())
	if fatal != "" {
		s.errPage(w, http.StatusBadRequest, fatal)
		return
	}
	if rerr != nil {
		s.redirectError(w, r, p, rerr)
		return
	}
	nonce := randToken(16)
	if nonce == "" {
		s.errPage(w, http.StatusInternalServerError, "Try again later.")
		return
	}
	http.SetCookie(w, &http.Cookie{Name: csrfCookie, Value: nonce, Path: "/", MaxAge: 600,
		Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode})
	s.renderForm(w, http.StatusOK, p, nonce, "")
}

func (s *Server) csrfOK(r *http.Request, p authParams) bool {
	ck, err := r.Cookie(csrfCookie)
	if err != nil || len(ck.Value) < 16 {
		return false
	}
	c, err := s.keys.open(r.PostForm.Get("csrf"), "csrf", s.now())
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(c.Bind), []byte(csrfBind(ck.Value, p))) == 1
}

func (s *Server) handleAuthorizePost(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	if err := r.ParseForm(); err != nil {
		s.errPage(w, http.StatusBadRequest, "Bad request.")
		return
	}
	if sfs := r.Header.Get("Sec-Fetch-Site"); sfs != "" && sfs != "same-origin" && sfs != "none" {
		s.errPage(w, http.StatusForbidden, "Cross-site requests are not accepted.")
		return
	}
	p, fatal, rerr := s.parseAuthParams(r.PostForm)
	if fatal != "" {
		s.errPage(w, http.StatusBadRequest, fatal)
		return
	}
	if rerr != nil {
		s.redirectError(w, r, p, rerr)
		return
	}
	if !s.csrfOK(r, p) {
		s.errPage(w, http.StatusForbidden, "This form expired. Start again from the app.")
		return
	}
	now, ip := s.now(), clientIP(r)
	if s.authLim.full(ip, now) {
		logger.Warn("mcp authorize throttled", "ip", ip)
		s.errPage(w, http.StatusTooManyRequests, "Too many attempts. Try again later.")
		return
	}
	nonce, _ := r.Cookie(csrfCookie) // csrfOK proved it exists
	code := strings.ToLower(strings.TrimSpace(r.PostForm.Get("code")))
	var id string
	ok := codeRE.MatchString(code)
	if ok {
		id, _, ok = s.dev.Redeem(code, ip)
	}
	if !ok {
		s.authLim.add(ip, now) // only failures count: honest retries never lock the owner out
		s.lock.fail(now)
		logger.Warn("mcp authorize: code refused", "ip", ip)
		s.renderForm(w, http.StatusForbidden, p, nonce.Value, "That code was not accepted. Make a new one and try again.")
		return
	}
	// Whatever the issuer wrote, the connector device holds exactly the MCP scopes.
	if !s.dev.SetDeviceScopes(id, auth.NormalizeScopes(mcpScopes)) {
		logger.Error("mcp authorize: could not set the device scopes", "device", id)
		s.errPage(w, http.StatusInternalServerError, "Could not finish. Revoke the new device in ymux and try again.")
		return
	}
	authCode, stored := s.codes.put(codeEntry{dev: id, cid: p.clientID, ru: p.redirectURI,
		challenge: p.challenge, resource: p.resource, exp: now.Add(codeTTL)}, now)
	if !stored {
		s.errPage(w, http.StatusServiceUnavailable, "Try again later.")
		return
	}
	u, err := url.Parse(p.redirectURI)
	if err != nil {
		s.errPage(w, http.StatusBadRequest, "Bad return address.")
		return
	}
	q := u.Query()
	q.Set("code", authCode)
	if p.state != "" {
		q.Set("state", p.state)
	}
	q.Set("iss", s.cfg.Issuer())
	u.RawQuery = q.Encode()
	logger.Info("mcp connector authorized", "device", id)
	http.Redirect(w, r, u.String(), http.StatusFound)
}

// ── token ────────────────────────────────────────────────────────────────

func (s *Server) handleToken(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Pragma", "no-cache")
	if !s.tokLim.allow(clientIP(r), s.now()) {
		oauthErr(w, http.StatusTooManyRequests, "slow_down", "too many requests")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 8<<10)
	if err := r.ParseForm(); err != nil {
		oauthErr(w, http.StatusBadRequest, "invalid_request", "body must be form-encoded")
		return
	}
	f := r.PostForm
	if _, err := s.keys.open(f.Get("client_id"), "client", s.now()); err != nil {
		oauthErr(w, http.StatusUnauthorized, "invalid_client", "unknown client")
		return
	}
	if res := f.Get("resource"); res != "" && res != s.cfg.Resource() {
		oauthErr(w, http.StatusBadRequest, "invalid_target", "unknown resource")
		return
	}
	switch f.Get("grant_type") {
	case "authorization_code":
		s.exchangeCode(w, f)
	case "refresh_token":
		s.refresh(w, f)
	default:
		oauthErr(w, http.StatusBadRequest, "unsupported_grant_type", "use authorization_code or refresh_token")
	}
}

func (s *Server) exchangeCode(w http.ResponseWriter, f url.Values) {
	now := s.now()
	e, ok := s.codes.take(f.Get("code"), now) // single use: gone before it is checked
	if !ok || e.cid != f.Get("client_id") || e.ru != f.Get("redirect_uri") || !pkceOK(f.Get("code_verifier"), e.challenge) {
		oauthErr(w, http.StatusBadRequest, "invalid_grant", "the code is invalid, expired or already used")
		return
	}
	if _, active := s.dev.ActiveDeviceScopes(e.dev); !active {
		oauthErr(w, http.StatusBadRequest, "invalid_grant", "the device was revoked")
		return
	}
	s.issue(w, e.dev, e.cid, now)
}

func (s *Server) refresh(w http.ResponseWriter, f url.Values) {
	now := s.now()
	c, err := s.keys.open(f.Get("refresh_token"), "refresh", now)
	if err != nil || c.Cid != f.Get("client_id") || c.Aud != s.cfg.Resource() {
		oauthErr(w, http.StatusBadRequest, "invalid_grant", "the refresh token is invalid or expired")
		return
	}
	if _, active := s.dev.ActiveDeviceScopes(c.Dev); !active {
		oauthErr(w, http.StatusBadRequest, "invalid_grant", "the device was revoked")
		return
	}
	s.issue(w, c.Dev, c.Cid, now)
}

// issue mints a new pair. sabra: the refresh token slides (a new one each
// time) but the old one is not revoked; there is no reuse detection. The
// device's revocation is the kill switch.
func (s *Server) issue(w http.ResponseWriter, dev, cid string, now time.Time) {
	res := s.cfg.Resource()
	access := s.keys.seal(claims{Typ: "access", Dev: dev, Cid: cid, Aud: res, Iat: now.Unix(), Exp: now.Add(accessTTL).Unix()})
	refresh := s.keys.seal(claims{Typ: "refresh", Dev: dev, Cid: cid, Aud: res, Iat: now.Unix(), Exp: now.Add(refreshTTL).Unix()})
	writeJSON(w, http.StatusOK, map[string]any{
		"access_token": access, "token_type": "Bearer", "expires_in": int(accessTTL / time.Second),
		"refresh_token": refresh, "scope": "mcp",
	})
}
