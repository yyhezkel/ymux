---
vault: backend-wizards
covers:
  - app/src-tauri/src/connect_wizard.rs
  - app/src-tauri/src/local_setup.rs
  - app/src-tauri/src/local_wizard.rs
  - app/src-tauri/src/settings.rs
  - app/src-tauri/src/updater.rs
  - app/src-tauri/src/updater/macos.rs
---

# Setup wizards, settings, updates

The local-machine half of the app: what it detects on this box, what it installs here,
what it remembers, and how it learns there is a new version. ~7,500 lines.

## `settings.rs` (2,897) — `%APPDATA%\ymux\settings.json`

Theme, fonts, terminal, hooks, notifications, updates, Claude, logs. Same discipline as
`workspaces.json`: **atomic write + load-poison gate**. Every mutation emits
`settings:changed` to the frontend, which is why a `ymux settings set` from the CLI
re-themes the running app with no reload.

**`settings_save` REPLACES the whole document, so any field the UI doesn't round-trip
is a wipe waiting to happen.** That is not hypothetical: a client holding a copy from
before `terminal.rtl` existed sent it back absent and erased the block, costing most of a
day of RTL testing against settings that were not in force. Two fields are therefore
carried over from the stored copy rather than taken from the client — `terminal.rtl` (the
UI can only ever ADD it, so `None` cannot mean "delete"), and `floating_windows`, which is
**Rust-owned**: its only writer is `set_browser_popout`, driven by the Browser pop-out
window opening and closing (Phase 85.C). No UI surface edits `floating_windows`, so a
value arriving from a client can only be a stale echo. If you add a field the backend
writes on its own, add it to that carry list.

`HookType` is the canonical enum of Claude Code hook types, serialized in the settings
file, and it is what `rpc_server`'s `hook_toast_enabled` / `hook_toast_should_sound`
consult per hook. `list_system_fonts` reads the HKLM then HKCU font hives in-process via
`winreg` (no PowerShell; both unreadable → `None`, baseline assumed installed) — HKCU is the
hive `fonts.rs` installs into, so a font install shows up in the picker immediately.
`is_bitmap_fon_entry` drops bitmap `.fon` value names (res tag like `(VGA res)`/`(120)`, or a
point-size list like `Courier 10,12,15`) before tag-strip; TTC `&` names still split.

Presets (`settings.preset`, `settings.get-presets`) are exposed over RPC as well as
Tauri.

**`BriefOptions`** (BRIEF) — the Briefing-card trigger group
(`entry_card_on_return` / `entry_card_on_idle`, both default-false opt-ins, plus
`absence_minutes`=30 / `idle_minutes`=15) and Phase 105.C's `inject_context`
(default **true**: answer SessionStart with context — `docs/CONTEXT.md`; the
container default makes a missing key read as on) and `inject_protocol`
(default **true**, same missing-key reading: append the `[ymux-brief]` instructions
— `docs/BRIEF.md`) and `values_lang` (`"auto"` default, `"he"` / `"en"`: the
language of the brief VALUES; `auto` follows `i18n.language` via
`context_store::effective_brief_lang`, then `lang_rule`; a language with no rule
adds nothing), container-level `#[serde(default)]`,
hung off `Settings.brief`. Mirrored in `app/src/settings.ts` (`BriefSettings`)
and round-tripped by SettingsModal's General tab — the settings_save
whole-document replace makes that mirror mandatory, per the `terminal.rtl`
incident.

**`CodingAgents`** is not part of `hooks`. `claude` defaults true via `default_true`, `grok` defaults false, and the wire key is `default` (Rust field `default_agent`, because `default` is a keyword). A missing group on an old `settings.json` means Claude on, Grok off, default Claude. Mirrored as `coding_agents?` in `app/src/settings.ts` and round-tripped by SettingsModal's AI tab, which spreads `DEFAULT_CODING_AGENTS` and then the stored group before `update()` — the same whole-document rule as Brief. The connect wizard reads this group. It does not probe which binaries are installed on the server.

**`Shortcuts` is the one struct with container-level `#[serde(default)]`.** It carries
34 accelerator fields (28 as of Phase 87 — it was 8, the rest were hardcoded in the
frontend — plus BRIEF's `toggle_queue` Ctrl+Shift+Q and `show_briefing`
Ctrl+Alt+Q, Phase 91.F's `open_diff` Ctrl+Shift+G, Phase 105's
`toggle_context_rail` Ctrl+Shift+K, the jump palette's `jump_palette`
Ctrl+Shift+O, and the sidebar search's `focus_sidebar_search` Ctrl+Shift+F; `find` is deprecated — nothing dispatches it, it stays
for old files), and per-field
`#[serde(default = "...")]` would have meant twenty
near-identical helper fns. The container attribute makes `impl Default for Shortcuts`
the single source of truth instead, so a `settings.json` written by an older build
simply lacks the new keys and picks them up. Add a field there and to the `Default`
impl, nothing else. The frontend parses these strings; Rust never validates them.

`SttSettings.input_device_id` (`Option<String>`, skipped when None) is the
`MediaDeviceInfo.deviceId` of the microphone the Local STT backend records from; None
means the Windows default recording device. Only the frontend reads it — `stt.rs` never
sees audio-device state, just the bytes.

`Settings.sessions_as_rows` (Phase 91.C, default false, bare `#[serde(default)]`) is the
switch for mirroring a host's sessions into the sidebar tree; the frontend is its only
writer, so it round-trips through `update("sessions_as_rows", ...)` with no carry-list
entry. `TerminalSettings.use_ymux_tmux_config` (default true; the pre-rename `use_winmux_tmux_config` alias is gone)
is what puts `-f ~/.ymux/tmux.conf` and the per-attach `source-file -q` on the tmux
line — i.e. the Phase 91.B lock: mouse off, no status bar, prefix table = `[` / `d` /
`C-b`, PageUp scrollback. Off means the user's own `~/.tmux.conf`, mouse included.

**Terminal font migration (2026-12-08).** `migrate_settings` also runs
`migrate_terminal_family`: a stored `font.terminal_family` that is the Windows bitmap
Courier face (`"Courier 10,12,15 (120)"` — the registry font list offers it, and
`bitmap_face_base` recognises the `<name> <sizes> (<dpi>)` shape) becomes
`"Courier New"` and is saved. WebView2 draws no `.fon` fonts. Once the frontend quoted
font names correctly (`fontFamily.ts`), that value was skipped and the terminal landed on
Cascadia instead of Courier. Other bitmap faces have no TrueType twin and stay as stored.
`fontFamily.ts` `migrateFamily` applies the same rule on the frontend.

### `RtlProfiles` — the one schema here with a real invariant

`TerminalSettings.rtl` is a `RtlProfiles { local, remote }`, each an `RtlProfile`
carrying `rtl_mode`, `auto_direction`, `mirror_arrows_rtl`, `tui_owns_bidi`,
`direction_policy` and `smart_bidi`. The split is not cosmetic and not a local-vs-remote *geography*
test: it is keyed on `ConnCaps.posixExec`, so **WSL counts as remote**. It exists
because the two classes were measured to need OPPOSITE modes — a Windows ConPTY
pane hands over Hebrew already in VISUAL order, while SSH to Linux delivers
LOGICAL order — so one global setting could only ever satisfy one of them. Yossi's
report was "ההגדרה הזו עובדת או למקומי או למרוחק".

Four things here are load-bearing:

- **`rtl: Option<RtlProfiles>` is an `Option` on purpose.** Absent is the migration
  signal that `migrate_rtl_profiles` reads to lift the four deprecated flat fields
  onto the two profiles. `rtl_mode` is deliberately **not** carried over: a single
  pre-split value cannot be right for both sides.
- **`direction_policy` defaults to `any_rtl` when absent**, so an upgrade cannot
  silently move an existing pane onto the newer `tui_dominance` rule. The vote
  first shipped keyed on whether Claude held the pane, and because the OSC title
  propagates over SSH it fired on remote panes and broke a working path. The test
  `remote_direction_policy_is_the_pre_2026_08_19_rule` pins the separation.
- **`smart_bidi` defaults to off when absent**, so an old settings file loads and no
  pane starts filtering on upgrade. Rust never reads it: the frontend resolves it and
  passes it to `pane_connect`.
- **`rtl_mode` is a `String`, not an enum** (the `sidebar_mode` pattern), so adding
  a mode costs nothing here and an unknown value from an older or newer
  settings.json degrades in the frontend rather than failing the whole
  deserialise. `force_rtl` (2026-08-23) was added that way; `default_rtl_mode`
  stays `auto_per_line` and neither profile default moved. What the modes *do*
  lives in `docs/vault/frontend-lib.md`.

## `local_setup.rs` (2,534) — the local install engine

The detect-and-install engine behind "local → new", **and** the home of the shared
hidden-console process helpers that every `wsl.exe` / `winget` / `npm` invocation in the
app goes through. Nothing in `src/` set `CREATE_NO_WINDOW` before this module existed;
spawning `wsl.exe` from a GUI app without it flashes a console window.

Mirrors `provisioning.rs` **on purpose** — same `StepProgress` payload so the wizard
reuses the step-card UI verbatim, same keep-going-on-failure semantics, events
`local-setup:progress` / `local-setup:complete`.

Rule #3 throughout: argv arrays only, and anything interpolated into a POSIX script
inside a distro goes through `ymux_core::shell_quote` — no exceptions.

**Platform split lives here.** On macOS the same commands and events drive the mac
wizard: the `winget` slot describes Homebrew, and the WSL chain is replaced by the tmux
persistence chain (`InstallTmuxLocal` → `DeployTmuxConfLocal`). The wizard shows a
persistence group **only on macOS** — on Windows zellij is an ordinary tool row, so a
group would offer the same install twice.
`LocalSetupResult.persistence_chain_ok` (was `wsl_chain_ok`) reports whether that chain succeeded; the ts-rs binding mirrors the name.

Grok Build is probed and installed here, next to Claude. `canonical_grok` looks at
`~/.grok/bin/grok` (Windows: `%USERPROFILE%\.grok\bin\grok.exe`), which is the
official installer's default, then the usual PATH dirs and, on Windows,
`%USERPROFILE%\.local\bin\grok.exe`. `InstallGrok` runs
`curl -fsSL https://x.ai/cli/install.sh | bash` on unix and
`irm https://x.ai/cli/install.ps1 | iex` on Windows. Like Claude, a non-zero
installer exit still succeeds when that binary is already on disk. `InstallLocalHooks`
runs `setup-hooks --agent claude` and `--agent grok`, both `--source bundled`.
On Windows that arm sits inside `run_local_setup`, which returns `()`, so a
failed agent is the match arm's `Err` (the loop stops). A `return Err` from
there does not type-check and would abandon the wizard. The macOS arm lives
in `run_step_unix`, which does return `Result`, so it may `return`.
`grok_hooks_version` is read from `~/.grok/hooks/ymux.json`. The kept
`InstallHooksInWsl` script runs both agents too. There is no separate WSL install
step for Grok.

## `local_wizard.rs` (439) — the two small local affordances

1. `detect_local_shells()` — what is actually installed, labelled. Windows: PowerShell 7,
   Windows PowerShell, cmd, Git Bash, WSL. macOS/Linux: the `$SHELL` login shell first,
   then zsh/bash/fish/sh. The point is picking by label instead of typing a binary path.
2. `recent_paths` — a small JSON store of recently-used cwds, seeded with built-in
   defaults (`$USERPROFILE`, `~/Documents`, `~/source`) plus the user's own history by
   recency. Deduped, capped at 20. Lives on `AppState.recent_paths`.

## `connect_wizard.rs` (787) — the SSH form, made usable

Four affordances that turn a raw 4-field form into something an OpenSSH user drives in
seconds:

1. **Import from `~/.ssh/config`** — parse Host blocks and auto-fill
   host/user/port/key_path/proxy_command.
2. **Auto-detect keys** under `~/.ssh/` — anything starting `id_`, ending `.pem`, or
   whose first line matches an OpenSSH private-key header. Surfaces filename, mtime, and
   fingerprint when the public half parses.
3. **Check/fix Windows permissions** via `icacls` — sshd-style "too open" private keys,
   with one-click remediation.
4. **Test connect** — opens a real russh session and runs the same auth ladder the app
   uses, so a green test means the workspace will connect. Its `TestClient` handler
   accepts every host key and does not touch `known_hosts.json`: host-key enforcement is
   the real connect's job, not this probe's.

## `updater.rs` — check, install (Windows NSIS / macOS dmg), version manager

**Check path** fetches a remote `manifest.json`, compares versions, emits
`update:available`. It never downloads.

`ssh_exec_in_workspace` (the hooks banner's Update button; session via
`ssh_handle_for_machine`) has 120 s because it hits
GitHub from the server. It and `ssh_exec_simple` (6 s, hooks check and session labels)
return `Err` on anything but a clean exit, so the toast and the logs tell the truth.

`check_remote_hooks` probes Claude (`~/.claude/settings.json`, manifest key
`claude-code`) and then Grok (`~/.grok/hooks/ymux.json`, key `grok`). Banners off
returns before either probe. A missing manifest key, a missing file, or a version
of `none` / `null` is not a banner. The first older version that was not dismissed
emits one `hooks:outdated` and returns. Dismiss is per agent key, so a dismissed
Claude version still lets the Grok probe run. A missing install is not a banner.

The manifest URL is `settings.updates.manifest_url`, switchable without recompiling, and
a failed fetch is **silent and never blocks startup**.

Fetch is native `ureq` + rustls in-process since v0.2.3. Before that it shelled out to
PowerShell, which broke on machines where `powershell.exe` is intercepted by AV/EDR or
running in Constrained Language Mode — the parser-error output (the script source echoed
back) surfaced as the user-facing error message.

**Install path** (`download_and_install_update`, `updater_install_version`) is split by
`cfg(target_os)`; every error is an `Err(String)` returned before any exit is scheduled:

- **Windows** — NSIS installer download, sha256 check, spawn, exit. Unchanged.
- **macOS** — `Manifest::dmg_for_install(mac_dmg_arch_tag(ARCH))` (wraps `dmg_for_arch`)
  yields the per-arch `dmg_x64_*` / `dmg_aarch64_*` url + sha256 or the refusal `Err`. No url → "falling back to manual download";
  no sha (manifest path) → refuses unverified. `updater_install_version` uses
  `ReleaseInfo.dmg_url` (sha optional, settings backup kept). Both call
  `macos::install_dmg_and_relaunch`.
- **Linux** — refusal string; no in-app update.

`parse_releases_for_arch(body, arch)` picks the dmg asset by arch; `parse_releases`
delegates with `std::env::consts::ARCH`.

- **Manifest size keys absent** — `struct Manifest` has no `msi_size` / `nsis_size`; the
  sha256 check already rejects any altered download.
- **`ManifestHook.min_ymux_version` is intentionally unused** — parsed for forward-compat,
  read nowhere; enforcing it would be a separate decision.

## `updater/macos.rs` — dmg mount, swap, relaunch

`install_dmg_and_relaunch(app, url, expected_sha, label)`: `bundle_root_of(current_exe())`
(must be inside a `.app`) → parent-dir writable precheck → download to
`temp_dir()/ymux-update-<label>.dmg` → sha256 compare (mismatch deletes the dmg) →
`/usr/bin/hdiutil attach -nobrowse -readonly` → exactly one `*.app` → clear stale
`.ymux-update-staging.app` / `.ymux-update-old.app` → `/usr/bin/ditto` into staging →
rename bundle→old, staging→bundle (second rename failing renames old back) →
`hdiutil detach` on every post-attach path → best-effort `xattr -dr
com.apple.quarantine` → best-effort cleanup → detached `/bin/sh` script (const
`WAIT_THEN_OPEN`) waits for this pid to die, then `open`s the bundle → 800 ms →
`flush_log` → `app.exit(0)`.

Absolute tool paths, `.arg()` only (Rule #3). Rerun after a crash is safe: stale staging
and old bundles are removed first. Compiles only in `build-macos-intel.yml`; **not run
live** (Rule #14) — bundles are ad-hoc signed, not notarized.

Test seams: `swap_with(mnt, bundle, parent, copy, rename)` (prod passes `ditto` + `fs::rename`),
`ensure_writable(parent)`, `verify_dmg_sha(dmg, Option<&str>)` and
`mount_swap_detach(mnt, dmg, attach, swap, detach)` (prod: `hdiutil_attach`,
`swap_from_mount`, `detach`). Tests are hermetic (tempdir, injected closures, no
hdiutil/ditto/network) and cover swap success/restore/both-fail, probe cleanup,
sha match/mismatch, attach-failure cleanup, single detach, stale-mount reset.

## Invariants

- **Rule #7** — `settings.json` is written tmp + fsync + rename, like every other
  config file, and refuses to write when its load poisoned.
- **Rule #3** — every wizard is a command builder; argv arrays only.
- **Rule #2** — a key passphrase entered in the connect wizard stays in memory.
- macOS arms are written in the **same commit** as the Windows arm
  (CLAUDE.md § Platforms). `build-macos-intel.yml` is the only job that compiles them.

## Gotchas

- WSL left the wizard on 2026-08-19. Existing `Connection::Wsl` workspaces still load
  and run (and `lib.rs::migrate_wsl_workspaces` rewrites them to `Local` on load), but
  nothing creates new ones. `wsl_exec` survives because `worktrees.rs` still dispatches
  on it. `wsl_pane_problem` (pane_connect preflight; `wsl -l -v` ≤5 s, fails open) feeds the pure
  `wsl_problem_message`; non-Windows always reports WSL unavailable.
- `LocalSetupInput` no longer has `wsl_username`; the `CreateWslUser` step handler
  (kept for compat) derives the name from `$USERNAME` (fallback `ymux`). Old payloads that
  still send the key deserialize fine (no `deny_unknown_fields`).
- `CREATE_NO_WINDOW` is not optional — a missing flag is a console flash, not an error,
  so it fails review rather than CI.
- `hidden_cmd` sets `kill_on_drop(true)`: tokio does NOT kill a child when a timeout
  drops the `output()` future, and an orphaned `install.ps1` kept
  `~\.claude\downloads\claude-<ver>.exe` locked, so every retry of InstallClaudeCode
  failed with "being used by another process". Same reasoning as `claude_usage.rs`.
- `resolve_claude_binary` (Phase 90) also tries `claude.cmd` on Windows: `which` only
  appends PATHEXT to the name it is handed, so `which("claude.exe")` cannot see an
  npm-global install, which is a `.cmd` shim. `probe_tool` had always known both
  spellings; the one-shot `claude -p` callers (`claude_usage`, `sessions_overview`)
  resolve through here and did not. A `.cmd` is spawned via `cmd.exe /c` by std with
  its own escaping, which is why those callers keep their prompt free of `"` and `%`.
- InstallClaudeCode (both arms) succeeds even when the installer exits non-zero, **if**
  a working `claude` binary is already on disk — the downloads dir is shared with
  claude's own auto-updater, so a locked file can fail the installer on a machine
  where the goal is already met.

## Read the source when

You need the exact settings schema (or its serde field names — the frontend mirrors
them), a specific install step's command line, or the `~/.ssh/config` parser's handling
of a directive. The user-facing config surface is documented in `docs/CONFIG.md`.
