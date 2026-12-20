# ymux-server deployment

The desktop installs the daemon for you (Monitor → install). This documents what
that automation does, for operators who want to run it standalone.

## Placement

- Binary: `~/.ymux/bin/ymux-server` (SFTP-uploaded by the desktop; the right
  arch is picked from the two embedded `ymux-server-linux-{x64,arm64}`).
- A `~/.ymux/bin/ymux-insights` symlink → `ymux-server` is kept so any
  pre-2.x tooling / version probe still resolves.
- Data dir: `~/.ymux/server/` since 2.x (token, `*.db`, `logs/`, `insights.log`);
  older installs used `~/.ymux/insights/`, migrated once on upgrade.

## systemd (user unit)

The installer writes `~/.config/systemd/user/ymux-server.service`:

```ini
[Unit]
Description=ymux server daemon
After=network.target
[Service]
ExecStart=%h/.ymux/bin/ymux-server serve
Restart=on-failure
RestartSec=5
[Install]
WantedBy=default.target
```

Then `systemctl --user daemon-reload && systemctl --user enable --now ymux-server`.
Any old `ymux-insights` unit is disabled + removed first (its data dir is
unchanged, so nothing is lost). Without systemd it falls back to a `nohup … &`
launch (optionally wrapped in `sg docker` when the user was just added to the
docker group).

On SIGINT/SIGTERM the daemon drains in-flight HTTP requests (5s deadline) before
exiting, so a `systemctl restart` won't cut off a metrics/file request.

**A restart can take tmux with it (known, accepted — DECISIONS 2026-10-04).** The unit
sets no `KillMode`, so systemd's default `control-group` applies: a restart (an add-on
update, an `on-failure` restart) kills every process in the unit's cgroup. If the daemon
was the one that started the user's tmux server — the first `POST /api/v2/term/sessions`
on a box with no tmux running — that server is in the cgroup, and **every session on
the default socket dies with it, including sessions the desktop opened.** A tmux server
started from an SSH login lives outside the unit and survives. The `nohup` fallback
kills only the daemon.

## Networking

- The daemon binds **127.0.0.1** only. Remote access is via the ymux SSH
  tunnel (and the optional nginx-proxy add-on for the mobile/split-QR path).
- Everything except `/healthz`, `/api/version`, and the spec endpoints requires
  the bearer token (`~/.ymux/server/token`; installs older than 2.x kept it in `~/.ymux/insights/`).

## Health

`GET /healthz` → `{ok, version, uptime_seconds}` (unauthenticated). `GET /api/version`
advertises `{api_versions, frame_version}` for client negotiation.

## Logs

`~/.ymux/insights/insights.log`, rotated at 1 MB, plus a 7-day janitor. The
per-client Logs API tree lives under `~/.ymux/insights/logs/`.

## Remote MCP gateway (optional)

One daemon (the gateway) serves `/mcp` to claude.ai; other hosts stay on loopback and are
reached over ssh. Everything is off unless `<data dir>/mcp.json` (not group- or
world-writable) enables it.

Gateway (`~/.ymux/server/mcp.json`):

```json
{
  "enabled": true,
  "public_url": "https://mcp.ymux.dev",
  "self": "s5",
  "allowed_roots": ["/home/runner"],
  "allow_shell_escape": true,
  "peers": [
    { "name": "s3", "ssh": "runner@s3", "identity_file": "~/.ssh/ymux_gw",
      "token_file": "~/.ymux/mcp-peers/s3.token" }
  ]
}
```

`allow_shell_escape` defaults to false (a prompt may then not start with `!`). `/` is always
allowed. `epoch` (default 0): raise it to end every connector session. Restart the daemon
(`systemctl --user restart ymux-server`). A wrong file leaves MCP off and logs why.

nginx for `mcp.ymux.dev` (Cloudflare proxied, same pattern as `ymux-dev`). Port 7879 serves the
whole API, so allow exactly these paths and nothing else. In `conf.d`:

```nginx
limit_req_zone $binary_remote_addr zone=ymux_mcp:10m   rate=10r/s;
limit_req_zone $binary_remote_addr zone=ymux_oauth:10m rate=2r/s;
```

`/etc/nginx/snippets/ymux-mcp-proxy.conf` (not `ymux-proxy.conf`: its 15 s read timeout is too
tight for a 15 s tool call; the daemon's WriteTimeout is 20 s):

```nginx
proxy_pass http://127.0.0.1:7879;
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $remote_addr;
proxy_set_header X-Forwarded-Proto https;
proxy_set_header Connection        "";
proxy_connect_timeout 5s;
proxy_read_timeout 18s;
```

```nginx
server {
    listen 443 ssl;
    listen [::]:443 ssl;
    server_name mcp.ymux.dev;
    ssl_certificate     /etc/ssl/certs/ymux-dev.crt;
    ssl_certificate_key /etc/ssl/private/ymux-dev.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    if ($ymux_from_cf = 0) { return 444; }          # Cloudflare only (geo map in conf.d/ymux.conf)
    # set_real_ip_from: copy the Cloudflare list from sites-enabled/ymux-dev
    real_ip_header CF-Connecting-IP;

    server_tokens off;
    client_max_body_size 256k;
    client_body_timeout 10s;
    client_header_timeout 10s;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;

    location = /mcp {
        limit_except GET POST { deny all; }
        limit_req zone=ymux_mcp burst=20 nodelay;
        include /etc/nginx/snippets/ymux-mcp-proxy.conf;
    }
    location = /.well-known/oauth-protected-resource      { limit_except GET { deny all; } include /etc/nginx/snippets/ymux-mcp-proxy.conf; }
    location = /.well-known/oauth-protected-resource/mcp  { limit_except GET { deny all; } include /etc/nginx/snippets/ymux-mcp-proxy.conf; }
    location = /.well-known/oauth-authorization-server    { limit_except GET { deny all; } include /etc/nginx/snippets/ymux-mcp-proxy.conf; }
    location = /oauth/register  { limit_except POST { deny all; }     limit_req zone=ymux_oauth burst=5 nodelay; include /etc/nginx/snippets/ymux-mcp-proxy.conf; }
    location = /oauth/authorize { limit_except GET POST { deny all; } limit_req zone=ymux_oauth burst=5 nodelay; include /etc/nginx/snippets/ymux-mcp-proxy.conf; }
    location = /oauth/token     { limit_except POST { deny all; }     limit_req zone=ymux_oauth burst=5 nodelay; include /etc/nginx/snippets/ymux-mcp-proxy.conf; }
    location / { return 404; }
}
```

Cloudflare: add the proxied DNS record `mcp.ymux.dev` → the box (SSL mode as for `ymux.dev`).
Cloudflare bot / WAF rules must let Anthropic's servers reach `/mcp` and `/oauth/*`.

Connect claude.ai: Settings → Connectors → Add custom connector → `https://mcp.ymux.dev/mcp`.
On the authorize page paste the code from `ymux-server mcp-code` (run it on the gateway; the
code works once, for 5 minutes). Revoke: delete the device `claude.ai connector` in the
Monitor's device list (or `DELETE /api/pairing/devices/{id}`); it takes effect on the next call.

### Pairing a peer

Per peer host (here `s3`), once:

1. On the peer, `~/.ymux/server/mcp.json`: `{"peer_api": true}`, then restart its daemon (it
   must run 2.24.0 or later). Nothing else on the peer is public.
2. On the gateway, an ssh key for the daemon (systemd has no ssh-agent, so no passphrase):
   `ssh-keygen -t ed25519 -N '' -f ~/.ssh/ymux_gw`. On the peer, in `~/.ssh/authorized_keys`,
   limit it to the one stream the gateway needs:
   `restrict,port-forwarding,permitopen="127.0.0.1:7879" ssh-ed25519 AAAA… ymux-gateway`.
3. On the gateway, accept the host key once: `ssh-keyscan -p 22 s3 >> ~/.ssh/known_hosts`
   (compare the fingerprint). The daemon runs ssh with `StrictHostKeyChecking=yes`.
4. Make the peer's device token, over your normal login (not the restricted key), straight into
   a private file: `umask 077; mkdir -p ~/.ymux/mcp-peers;
   ssh runner@s3 'ymux-server mcp-code --peer --name "gateway s5"' > ~/.ymux/mcp-peers/s3.token`.
   The device has only `shell:attach`, `hook:approve`, `hook:deny`. An owner token in that file
   also works, but then the gateway holds full control of the peer.
5. Add the peer to the gateway's `mcp.json` (see above) and restart the gateway.

`list_hosts` shows each peer's reachability and version. To drop a peer, revoke its
`gateway s5` device on the peer and remove it from `mcp.json`.
