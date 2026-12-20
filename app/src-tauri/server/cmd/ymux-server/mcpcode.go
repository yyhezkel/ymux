package main

// mcpcode.go — `ymux-server mcp-code`: mint the one-time code the claude.ai
// authorize page asks for, by calling the local daemon's /api/pairing/issue
// with the owner token. It prints the code and nothing else on stdout.
//
// With --peer it instead issues a device with exactly the scopes a gateway
// needs on a peer (shell:attach, hook:approve, hook:deny), redeems it on this
// host and prints the device token, to be redirected into the gateway's
// token_file (`umask 077`). The token never appears in an argument list.

import (
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

var peerScopes = []string{"shell:attach", "hook:approve", "hook:deny"}

func runMCPCode(args []string, out, errOut io.Writer) int {
	fs := flag.NewFlagSet("mcp-code", flag.ContinueOnError)
	fs.SetOutput(errOut)
	port := fs.Int("port", 7879, "port of the local ymux-server")
	dir := fs.String("dir", "", "data directory (default ~/.ymux/server)")
	name := fs.String("name", "claude.ai connector", "device name shown in the device list")
	peer := fs.Bool("peer", false, "print a gateway device token for this host instead of a code")
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			fmt.Fprintln(errOut, "mcp-code: cannot find the home directory; pass --dir")
			return 1
		}
		*dir = filepath.Join(home, ".ymux", "server")
	}
	b, err := os.ReadFile(filepath.Join(*dir, "token"))
	if err != nil || strings.TrimSpace(string(b)) == "" {
		fmt.Fprintln(errOut, "mcp-code: cannot read the daemon token in", *dir)
		return 1
	}
	base := fmt.Sprintf("http://127.0.0.1:%d", *port)
	if err := mcpCode(base, strings.TrimSpace(string(b)), *name, *peer, out, errOut); err != nil {
		fmt.Fprintln(errOut, "mcp-code:", err)
		return 1
	}
	return 0
}

func postJSON(c *http.Client, url, bearer string, in, out any) error {
	body, err := json.Marshal(in)
	if err != nil {
		return err
	}
	req, err := http.NewRequest(http.MethodPost, url, bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	if bearer != "" {
		req.Header.Set("Authorization", "Bearer "+bearer)
	}
	resp, err := c.Do(req)
	if err != nil {
		return errors.New("the local daemon is not reachable (is ymux-server running? check --port)")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s answered HTTP %d", strings.TrimPrefix(url, "http://"), resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(out)
}

// mcpCode talks to the daemon at base. ownerToken is never printed.
func mcpCode(base, ownerToken, name string, peer bool, out, errOut io.Writer) error {
	c := &http.Client{Timeout: 8 * time.Second}
	req := map[string]any{"device_name": name}
	if peer {
		req["scopes"] = peerScopes
	}
	var issued struct {
		DeviceID  string `json:"device_id"`
		OneShot   string `json:"one_shot_token"`
		ExpiresAt int64  `json:"expires_at"`
	}
	if err := postJSON(c, base+"/api/pairing/issue", ownerToken, req, &issued); err != nil {
		return err
	}
	if issued.OneShot == "" {
		return errors.New("the daemon returned no code")
	}
	if !peer {
		fmt.Fprintln(out, issued.OneShot)
		mins := max(int(time.Until(time.Unix(issued.ExpiresAt, 0))/time.Minute), 1)
		fmt.Fprintf(errOut, "Paste this code on the authorize page within %d minutes. It works once. Device: %s\n", mins, issued.DeviceID)
		return nil
	}
	var redeemed struct {
		LongTermToken string `json:"long_term_token"`
	}
	if err := postJSON(c, base+"/api/pairing/redeem", "", map[string]string{"one_shot_token": issued.OneShot}, &redeemed); err != nil {
		return err
	}
	if redeemed.LongTermToken == "" {
		return errors.New("the daemon returned no device token")
	}
	fmt.Fprintln(out, redeemed.LongTermToken)
	fmt.Fprintf(errOut, "Device %s created with scopes %s. Save the token to the gateway's token_file (mode 0600).\n",
		issued.DeviceID, strings.Join(peerScopes, ", "))
	return nil
}
