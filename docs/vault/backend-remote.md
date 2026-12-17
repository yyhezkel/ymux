---
vault: backend-remote
covers:
  - app/src-tauri/src/remote_bootstrap.rs
  - app/src-tauri/src/bootstrap_guard.rs
  - app/src-tauri/src/provisioning.rs
  - app/src-tauri/src/addons.rs
  - app/src-tauri/src/web_addon.rs
  - app/src-tauri/src/pairing.rs
---

# Getting ymux onto a remote host

Everything the desktop does *to* a server: put the CLI there, provision a fresh box,
install add-ons, expose it to a phone. ~3,400 lines, and the interesting parts are the
coordination, not the commands.

## `remote_bootstrap.rs` (83) — a shim, deliberately

The connect-time deploy of `ymux-linux-{x64,arm64}` to `~/.ymux/bin/`. The actual russh
+ SFTP logic moved to the **`ymux-bootstrap` crate** (Phase 51.D); this module only does
the Tauri-specific bit — resolving the manifest and the bundled binary — and re-exports
`BootstrapStatus` and `PATH_RC_SNIPPET` so existing `crate::remote_bootstrap::*`
callsites still resolve.

The payloads are **embedded with `include_bytes!`, not resolved via
`BaseDirectory::Resource`.** Resource lookup works for an installed bundle (where
`resources/` sits next to the exe) but not for the standalone debug exe Yossi runs by
copying just `app.exe` into a folder — there the read failed with "os error 3" as a
silent WARN. Same reason `resources/ymux-server-linux-*` are committed blobs.

<!-- Phase 91.F: the pane literal `provisioning.rs` builds also sets
`diff_cwd: None` (a new `LayoutNode::Pane` field — see crates.md); mechanical,
no behavioural change here. -->

## `bootstrap_guard.rs` (237) — why connects stopped storming

`spawn_ssh` calls `bootstrap` **once per pane**, and panes reconnect together — a
network drop returns every pane at once. With a CLI/manifest hash mismatch that meant N
concurrent 2.4 MB SFTP uploads to one host, retried on every subsequent connect, forever.
Under load they all timed out, which killed the transport before `tmux new-session` was
ever sent, which triggered another reconnect. That loop is what left Yossi unable to
reach his server at all.

Two mechanisms, and **explicitly not a third**:

- A **per-host async lock** — one bootstrap per host at a time; the others reuse its
  outcome.
- A **short negative cache** keyed by `(host, wanted sha256)` — a failed upload is not
  re-attempted for a few minutes.
- **No retry/backoff**, because there was never a retry loop to back off: the storm was
  one attempt per connect, and connects are driven by the user and the reconnect driver.
  Adding backoff would have addressed a mechanism that does not exist.

It also records whether the remote CLI actually matches the embedded binary. Lives on
`AppState.bootstrap_guard`.

## `provisioning.rs` (2,180) — the server wizard

Takes a fresh box beyond "create a workspace": inspect the remote (OS, package manager,
disk), then apply a profile of steps — update, install basics, create user, deploy SSH
key, harden sshd, install language runtimes, install Claude Code and (on the
`all-agents` profile) Grok Build, run `ymux setup-hooks` for both.

- Progress streams to the frontend as `provisioning:progress` events, which is what
  makes the wizard's live log feel native.
- **Auth is key then password**, and each step reads `AuthResult::success()`: a partial
  success counts as failure.
- **One russh `client::Handle` per run**, reused across every step's exec channel
  (`ymux_core::ssh_exec`). Package steps have no timeout; probes and the short key and
  user commands get 120 s. A signal or a missing exit status fails the step, never
  passes it.
- **Failures do not abort the run.** Each step ends `pending | running | done | failed`;
  the wizard offers retry/skip per step and a checkpoint is saved after every state
  change, so a second pass resumes.
- Profiles persist in `%APPDATA%\ymux\provisioning-profiles.json`. The initial
  password is never persisted (the old write-only `provisioning-secrets.json` was
  deleted); it lives in memory for the run only.
- **Join-existing finalize builds a header + screen.** `finalize_workspace` Branch 2 calls `provisioned_root` → `create_root_with_screen` (layout-less root, active `shell` screen), not a root with a layout; the returned/emitted `workspace_id` is the ROOT id.
- **`InstallGrok`** is in the step catalog and in `all-agents` (after Claude, before Codex). `default` and `hardened` stay Claude-only. The remote command is `sudo -u <user> bash -lc 'curl -fsSL https://x.ai/cli/install.sh | bash'`; the user is `shell_escape`d. The official binary lands at `~/.grok/bin/grok`. Node is not required. `load_profiles_from_disk` only inserts a built-in profile whose id is missing, so an `all-agents` profile already saved on disk keeps its old step list.
- **`SetupYmuxHooks`** runs `ymux setup-hooks --agent claude` and `--agent grok`, each `|| true`, when `ymux` is on `PATH`.
- **`agents_status`** checks `claude`, `grok`, `codex`, `gemini`, and `node` with `bash -lc 'command -v'`. A non-zero exit means absent.
- **`agents_install_missing`** runs only the six agent steps over the workspace SSH session. Claude and Grok run without sudo. Node.js runs only when it is missing and Codex or Gemini is missing. The command never runs the hardened sshd steps. It stops on the first failed step.

**This is the file where Rule #3 (argv arrays, never string concatenation) is enforced
most often.** It and `local_setup.rs` are the two paths that build remote commands from
user input.

## `addons.rs` (1,030) — the add-on manager

`exec` / `exec_stdin` run through `ymux_core::ssh_exec`: stderr merged, partial output
kept on a timeout, exit ignored on purpose (callers read the output). `remote_home` is
the exception: stderr dropped and a clean exit required, else `""`. SFTP opens through
`ymux_core::ssh_exec::open_sftp`.

Detect / install / uninstall / update ymux add-ons over a workspace's existing SSH
session. The manifest schema and the built-in registry live in the **`ymux-addons`
crate**; this module is the desktop side that runs the actions and exposes the `addon_*`
Tauri commands behind the Settings → Add-ons table and the wizards.

Built-ins dispatch to the **remote shell / remote CLI**, not back into the Rust
bootstrap, so the connect-time bootstrap stays the single owner of the CLI + tmux.conf
upload — those appear here as detect-only / "managed on connect". Hooks are fully
manageable through the remote `ymux setup-hooks`; `insights` ships its own
`ymux insights install` subcommand. Detect reads `ymux_meta.hooks_version` from
`~/.claude/settings.json` and, if that file has none, from `~/.grok/hooks/ymux.json`.
Install runs `--agent claude` and `--agent grok`, both `--source bundled --force`.
Uninstall strips ymux/winmux entries from Claude's `settings.json` and `hooks.json`
and from `~/.grok/hooks/ymux.json`.

`insights_fetch` lives here and is the **remote-vs-local routing decision** for the
Insights panel — the frontend does not make it. Shared helpers `exec`, `exec_stdin`,
`pick_handle`, `remote_home` are used by `pairing.rs` too. `pick_handle` resolves by
MACHINE, not workspace (`crate::ssh_handle_for_machine`): the workspace's own session
first, else any session to the same user@host:port — so it answers for a header row,
which never holds a session itself.

`src/addons.rs` is also where `include_bytes!` pulls in
`resources/ymux-server-linux-{x64,arm64}`. **Those blobs are committed and rebaked by
hand** — a Go change that skips the rebake ships the old server to every remote, which
is why `ci-windows.yml` has a gate for exactly that.

The install script's no-`systemd --user` (nohup) branch stops `ymux-*` and the pre-rename
`winmux-server` / `winmux-insights` daemons before starting, so the old and new never both run.

## `web_addon.rs` — the `ymux-web` add-on (Phase 112, WEB-DESIGN Phase D)

Puts the browser frontend on a server so its daemon (2.9.0+) serves it at `/`. The
frontend shipped is **the one embedded in this desktop binary** (Tauri `frontendDist`):
`init()` at app setup takes the file list from `AssetResolver::iter` (whose bytes are
brotli-compressed — never upload those) and the contents from `AssetResolver::get`
(decompressed; no CSP is configured, so `index.html` is untouched), keeping `index.html`,
`assets/`, `fonts/`, and since Phase 114 the PWA's `sw.js`, `manifest.webmanifest` and
`icons/` — exactly the daemon's routes. Its label `<app version>-<sha256 8 hex>` is the add-on's version —
`addons.rs registry()` substitutes it for the crate's `"embedded"` placeholder. No
tarball in `resources/` (a `cargo test` without a fresh vite build would fail on it) and
no second build: version-aligned by construction. A dev build on `devUrl` has no
embedded `index.html` and the add-on reports itself unavailable.

- **install / update** (`web_install`): one SFTP session uploads the set into
  `~/.ymux/server/www/<label>.tmp-<pid>/`, then `mv` to `<label>/`, a fresh symlink
  `mv -T`'d over `current` (atomic), and every other version but the newest one is
  removed. Verified by reading `current` back. A failed upload removes the tmp dir.
- **detect** (`web_detect`): `basename $(readlink current)` when `current/index.html`
  exists. **uninstall**: `rm -rf ~/.ymux/server/www` — the daemon falls back to its
  diagnostic page.
- **Automatic on connect** (Yossi, 2026-10-06): `spawn_ssh` calls `spawn_auto_update`
  next to `check_remote_hooks` — a background task that re-installs only when the
  host HAS the add-on and its label differs, once per host + label per run (a failure
  clears the mark so the next connect retries). It never installs on a host that did
  not opt in, and never blocks the pane.
- Paths come from our own build and pass `safe_rel` (no `..`, plain charset) before they
  reach a remote string.

## `pairing.rs` (231) — mobile, and Web & devices (Phase 113)

Drives the `nginx-proxy` add-on install (domain + Cloudflare token) and the daemon's
`/api/pairing/*` endpoints, curled over the workspace SSH session the same way
`insights_fetch` is. Returns JSON strings the Mobile tab parses — no ts-rs bindings.

**Rule #2:** the Cloudflare token is `Zeroize`d desktop-side once the install returns.
It persists remote-side only in `/etc/ymux/cloudflare.ini` (mode 600, root) because
certbot's auto-renew needs it. The domain marker lives at
`~/.ymux/server/mobile-domain` — note `server`, not `insights`; Phase 77 renamed that
directory and migrates it in place on first 2.0 boot.

**Terminal access (Phase 113).** `mobile_pairing_set_shell(workspace, device, enabled)`
grants or withdraws `shell:attach` on a paired device — the checkbox in the device list
(Monitor → "Web & devices"). Read-modify-write of the owner endpoint
`/api/v2/devices/{id}/scopes`: the daemon's GET already expands "all" into the explicit
list, so `with_shell` only adds/removes the one name and no copy of the Go scope
vocabulary lives here; the PUT normalizes; the reply is checked for the change.
`daemon_curl`'s allow-list grew by exactly that route (`is_device_scopes_path`, one valid
device id) — nothing else under `/api/v2/` is reachable through it.

## Invariants

- **Rule #3** — argv arrays. Anything interpolated into a POSIX script goes through
  `ymux_core::shell_quote`.
- **Rule #2** — no passphrase or sudo password in plaintext at rest; DPAPI when
  persistence is genuinely needed.
- Bootstrap is idempotent and hash-gated: compare the remote binary's sha256 against
  the manifest before uploading anything.

## Read the source when

You need a provisioning step's exact command, the add-on manifest schema (that is in
`ymux-addons` — see `crates.md`), or the pairing endpoint shapes. Manual server build
commands are in `docs/ymux-server/README.md` § Build.
