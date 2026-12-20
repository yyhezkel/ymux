package mcp

// tokens.go — stateless signed tokens, PKCE, the authorization-code store and
// the rate limiters. A token is "v1.<payload>.<mac>"; the MAC covers a type
// tag, so a client id can never be replayed as an access token. The key is
// derived from the owner token and mcp.json's epoch: nothing is stored, and
// bumping the epoch ends every session.
//
// Revocation does not live here: every /mcp request re-checks that the device
// the token names is still active (Devices.ActiveDeviceScopes).

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

var b64 = base64.RawURLEncoding

var (
	verifierRE  = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
	challengeRE = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
)

type keyring struct{ key []byte }

func newKeyring(owner string, epoch int) keyring {
	m := hmac.New(sha256.New, []byte(owner))
	m.Write([]byte("ymux-mcp-v1|" + strconv.Itoa(epoch)))
	return keyring{key: m.Sum(nil)}
}

// claims is every payload this package signs; Typ says which kind.
type claims struct {
	Typ  string   `json:"t"` // client | access | refresh | csrf
	Dev  string   `json:"d,omitempty"`
	Cid  string   `json:"c,omitempty"`
	Aud  string   `json:"a,omitempty"`
	Exp  int64    `json:"e"`
	Iat  int64    `json:"i,omitempty"`
	RU   []string `json:"ru,omitempty"`
	Name string   `json:"n,omitempty"`
	Bind string   `json:"b,omitempty"`
}

func (k keyring) mac(typ, payload string) []byte {
	m := hmac.New(sha256.New, k.key)
	m.Write([]byte(typ))
	m.Write([]byte{0})
	m.Write([]byte(payload))
	return m.Sum(nil)
}

func (k keyring) seal(c claims) string {
	b, _ := json.Marshal(c) // claims holds only strings and numbers
	p := b64.EncodeToString(b)
	return "v1." + p + "." + b64.EncodeToString(k.mac(c.Typ, p))
}

var errToken = errors.New("invalid token")

// open verifies a token of the given type and returns its claims.
func (k keyring) open(tok, typ string, now time.Time) (claims, error) {
	parts := strings.Split(tok, ".")
	if len(parts) != 3 || parts[0] != "v1" || len(tok) > 4096 {
		return claims{}, errToken
	}
	got, err := b64.DecodeString(parts[2])
	if err != nil || !hmac.Equal(got, k.mac(typ, parts[1])) {
		return claims{}, errToken
	}
	raw, err := b64.DecodeString(parts[1])
	if err != nil {
		return claims{}, errToken
	}
	var c claims
	if json.Unmarshal(raw, &c) != nil || c.Typ != typ || c.Exp <= now.Unix() {
		return claims{}, errToken
	}
	return c, nil
}

// randToken is n random bytes, base64url. "" if the system RNG fails.
func randToken(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return ""
	}
	return b64.EncodeToString(b)
}

// pkceOK checks RFC 7636 S256: challenge == base64url(sha256(verifier)).
func pkceOK(verifier, challenge string) bool {
	if !verifierRE.MatchString(verifier) {
		return false
	}
	sum := sha256.Sum256([]byte(verifier))
	return subtle.ConstantTimeCompare([]byte(b64.EncodeToString(sum[:])), []byte(challenge)) == 1
}

// ── authorization codes ──────────────────────────────────────────────────

type codeEntry struct {
	dev, cid, ru, challenge, resource string
	exp                               time.Time
}

const maxCodes = 1000

// codeStore holds codes for 60 s in memory. A restart drops them: the user
// repeats the connect. take deletes before it checks, so a code is single use.
type codeStore struct {
	mu sync.Mutex
	m  map[string]codeEntry
}

func newCodeStore() *codeStore { return &codeStore{m: map[string]codeEntry{}} }

func (s *codeStore) put(e codeEntry, now time.Time) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for k, v := range s.m {
		if !v.exp.After(now) {
			delete(s.m, k)
		}
	}
	code := randToken(32)
	if code == "" || len(s.m) >= maxCodes {
		return "", false
	}
	s.m[code] = e
	return code, true
}

func (s *codeStore) take(code string, now time.Time) (codeEntry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.m[code]
	delete(s.m, code)
	if !ok || !e.exp.After(now) {
		return codeEntry{}, false
	}
	return e, true
}

// ── rate limits ──────────────────────────────────────────────────────────

// limiter is a sliding-window counter per key.
type limiter struct {
	mu     sync.Mutex
	hits   map[string][]time.Time
	max    int
	window time.Duration
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{hits: map[string][]time.Time{}, max: max, window: window}
}

// full reports whether key has used its budget, without spending any.
func (l *limiter) full(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.prune(key, now)) >= l.max
}

// add spends one unit of key's budget.
func (l *limiter) add(key string, now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.hits[key] = append(l.prune(key, now), now)
	l.bound(now)
}

// prune drops hits outside the window. Caller holds l.mu.
func (l *limiter) prune(key string, now time.Time) []time.Time {
	kept := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < l.window {
			kept = append(kept, t)
		}
	}
	l.hits[key] = kept
	return kept
}

func (l *limiter) allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	kept := l.prune(key, now)
	if len(kept) >= l.max {
		return false
	}
	l.hits[key] = append(kept, now)
	l.bound(now)
	return true
}

// bound keeps the map small against rotating source addresses. Caller holds l.mu.
func (l *limiter) bound(now time.Time) {
	if len(l.hits) > 1000 { // bound the map against rotating source addresses
		for k, v := range l.hits {
			if len(v) == 0 || now.Sub(v[len(v)-1]) >= l.window {
				delete(l.hits, k)
			}
		}
	}
}

// lockout watches wrong codes from all addresses together. It only logs: a
// 48-hex one-shot cannot be guessed, so blocking everyone would only hand an
// attacker a way to lock the owner out. locked() stays for a future block.
type lockout struct {
	mu     sync.Mutex
	fails  []time.Time
	until  time.Time
	max    int
	window time.Duration
	hold   time.Duration
}

func (l *lockout) locked(now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	return now.Before(l.until)
}

func (l *lockout) fail(now time.Time) {
	l.mu.Lock()
	defer l.mu.Unlock()
	kept := l.fails[:0]
	for _, t := range l.fails {
		if now.Sub(t) < l.window {
			kept = append(kept, t)
		}
	}
	kept = append(kept, now)
	if len(kept) >= l.max {
		logger.Warn("mcp authorize: many wrong pairing codes", "count", len(kept), "window", l.window.String())
		kept = nil
	}
	l.fails = kept
}
