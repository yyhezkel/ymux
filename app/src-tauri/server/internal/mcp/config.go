package mcp

// config.go — <data dir>/mcp.json. Absent file = MCP is off and nothing is
// mounted. The file is read once at start. Unknown keys are an error: a typo
// in allow_shell_escape must not silently mean "false".

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

// DefaultRedirectURIs is claude.ai's OAuth callback (Anthropic's custom
// connector docs). Others (e.g. the claude.com variant) are a config change.
var DefaultRedirectURIs = []string{"https://claude.ai/api/mcp/auth_callback"}

var (
	nameRE = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,31}$`)
	sshRE  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._@-]{0,127}$`)
)

// Peer is another host's daemon, reached through `ssh -W`.
type Peer struct {
	Name string `json:"name"`
	// SSH is the ssh target (user@host or a Host alias). Validated; it is
	// passed to ssh after "--", never to a shell.
	SSH          string `json:"ssh"`
	SSHPort      int    `json:"ssh_port"`
	IdentityFile string `json:"identity_file"`
	// RemotePort is the peer daemon's loopback port (default 7879).
	RemotePort int `json:"remote_port"`
	// TokenFile holds the bearer token the gateway sends to the peer: a
	// device token with shell:attach, hook:approve, hook:deny (DEPLOYMENT.md).
	TokenFile string `json:"token_file"`
}

// Config is mcp.json.
type Config struct {
	// Enabled turns on the public gateway (/mcp + OAuth) on this host.
	Enabled bool `json:"enabled"`
	// PublicURL is the https origin claude.ai reaches (e.g. https://mcp.ymux.dev).
	// It is the only source of the issuer and resource URLs: never the Host header.
	PublicURL string `json:"public_url"`
	// Self is this host's name in tool results and in the `host` argument.
	Self string `json:"self"`
	// RedirectURIs are the OAuth callbacks a client may register (exact match).
	RedirectURIs []string `json:"redirect_uris"`
	// AllowedRoots bound open_session's cwd (default: the user's home).
	AllowedRoots []string `json:"allowed_roots"`
	// AllowShellEscape lets send_prompt / open_session start a prompt with "!".
	// Absent = false.
	AllowShellEscape bool `json:"allow_shell_escape"`
	// PeerAPI exposes POST /api/v2/ctl/{tool} on this host so a gateway can
	// call it as a peer. A peer needs no other MCP setting.
	PeerAPI bool `json:"peer_api"`
	// Epoch is mixed into the token key: bump it to end every MCP session.
	Epoch int    `json:"epoch"`
	Peers []Peer `json:"peers"`

	host string // lower-case public host[:port]
}

// Active reports whether anything in the file turns a feature on.
func (c *Config) Active() bool { return c != nil && (c.Enabled || c.PeerAPI) }

// Issuer is the public origin, no trailing slash.
func (c *Config) Issuer() string { return "https://" + c.host }

// Resource is the MCP endpoint URL (RFC 9728 `resource`, RFC 8707 audience).
func (c *Config) Resource() string { return c.Issuer() + "/mcp" }

// LoadConfig reads path. A missing file is (nil, nil).
func LoadConfig(path, home string) (*Config, error) {
	fi, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if fi.Mode().Perm()&0o022 != 0 {
		return nil, errors.New("mcp.json must not be group- or world-writable")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return ParseConfig(b, home)
}

// ParseConfig decodes and validates a config document.
func ParseConfig(data []byte, home string) (*Config, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.DisallowUnknownFields()
	var c Config
	if err := dec.Decode(&c); err != nil {
		return nil, fmt.Errorf("mcp.json: %w", err)
	}
	if dec.More() {
		return nil, errors.New("mcp.json: trailing data")
	}
	if err := c.validate(home); err != nil {
		return nil, fmt.Errorf("mcp.json: %w", err)
	}
	return &c, nil
}

func hasControl(s string) bool {
	for _, r := range s {
		if r < 0x20 || r == 0x7f {
			return true
		}
	}
	return false
}

// absPath expands a leading ~/ and requires an absolute path.
func absPath(p, home string) (string, error) {
	if p == "~" || strings.HasPrefix(p, "~/") {
		if home == "" {
			return "", errors.New("cannot expand ~: home directory unknown")
		}
		p = filepath.Join(home, strings.TrimPrefix(p, "~"))
	}
	if !filepath.IsAbs(p) || hasControl(p) {
		return "", fmt.Errorf("path %q must be absolute", p)
	}
	return filepath.Clean(p), nil
}

func (c *Config) validate(home string) error {
	if c.Epoch < 0 {
		return errors.New("epoch must be >= 0")
	}
	if c.Self == "" {
		c.Self = "local"
	}
	if !nameRE.MatchString(c.Self) {
		return fmt.Errorf("self must match %s", nameRE)
	}
	for i, r := range c.AllowedRoots {
		p, err := absPath(r, home)
		if err != nil {
			return fmt.Errorf("allowed_roots[%d]: %w", i, err)
		}
		c.AllowedRoots[i] = p
	}
	seen := map[string]bool{c.Self: true}
	for i := range c.Peers {
		p := &c.Peers[i]
		if !nameRE.MatchString(p.Name) {
			return fmt.Errorf("peers[%d]: name must match %s", i, nameRE)
		}
		if seen[p.Name] {
			return fmt.Errorf("peers[%d]: name %q is already used (or equals self)", i, p.Name)
		}
		seen[p.Name] = true
		if !sshRE.MatchString(p.SSH) {
			return fmt.Errorf("peers[%d]: ssh target is not valid", i)
		}
		if p.SSHPort < 0 || p.SSHPort > 65535 {
			return fmt.Errorf("peers[%d]: ssh_port out of range", i)
		}
		if p.RemotePort == 0 {
			p.RemotePort = 7879
		}
		if p.RemotePort < 1 || p.RemotePort > 65535 {
			return fmt.Errorf("peers[%d]: remote_port out of range", i)
		}
		var err error
		if p.IdentityFile != "" {
			if p.IdentityFile, err = absPath(p.IdentityFile, home); err != nil {
				return fmt.Errorf("peers[%d] identity_file: %w", i, err)
			}
		}
		if p.TokenFile == "" {
			return fmt.Errorf("peers[%d]: token_file is required", i)
		}
		if p.TokenFile, err = absPath(p.TokenFile, home); err != nil {
			return fmt.Errorf("peers[%d] token_file: %w", i, err)
		}
	}
	if !c.Enabled {
		return nil
	}
	u, err := url.Parse(c.PublicURL)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil ||
		(u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return errors.New("public_url must be https://host with no path, query or credentials")
	}
	c.host = strings.ToLower(u.Host)
	if len(c.RedirectURIs) == 0 {
		c.RedirectURIs = append([]string(nil), DefaultRedirectURIs...)
	}
	for _, ru := range c.RedirectURIs {
		r, err := url.Parse(ru)
		if err != nil || r.Scheme != "https" || r.Host == "" || r.User != nil || r.Path == "" || r.Fragment != "" {
			return fmt.Errorf("redirect_uris: %q is not an https callback URL", ru)
		}
	}
	return nil
}
