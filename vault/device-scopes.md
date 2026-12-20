# Device scopes on huma ops — where each op is gated
- Enforcement: `app/src-tauri/server/internal/api/huma.go` `opScopes` map (`huma.go:29`) + `bearerMiddleware` (`huma.go:114-137`); op absent from map → any valid token passes; owner/shared token bypasses scopes; device lacking scope → 403 `missing scope: <s>`; scope check runs only when `s.deps.Chat != nil` (`huma.go:128`) — no Chat → no device tokens accepted either (`tokenOK`, `huma.go:104`)
- Scope set: `app/src-tauri/server/internal/auth/scopes.go:18-34`; fail-open `AllScopes` `scopes.go:41-47` excludes `shell:attach`; `ParseScopes` "", "all", malformed → `AllScopes`
- Op ids: files `internal/files/huma.go:74,96,118,144,166,208,218,228,238,249` (list, read, upload, download, delete, mkdir, rename, copy, archive, unzip); logs `internal/logs/huma.go:49,61,87` (list, read, stream); term `internal/term/huma.go:84-181`; mobile `internal/api/mobile.go:138-347`
- Raw stdlib routes gate separately: insights `api/api.go:178` (`insights:read`, GET only); daemon log `/api/v2/logs/daemon` = `internal/insights/service.go:60` → insights auth
- Scope-test helpers: `internal/api/term_test.go` `pairDevice` (request → approve → redeem), `termDo`; set grants via owner `PUT /api/v2/devices/{id}/scopes`
- `NormalizeScopes` drops unknown names (incl. "all" inside a list) → `["all","shell:attach"]` stores `["shell:attach"]` only; desktop `app/src-tauri/src/pairing.rs` `with_shell` expands to the full list first

## Decision (ticket ymux-server-internal-api-huma, 2026-10-27)
- Logs ops → `insights:read`; context: no logs scope exists, new scope names out of scope
- Alternatives: `files:read` (logs are files on disk) — rejected: logs are observability, and `/api/v2/logs/daemon` already needs `insights:read` (`docs/vault/frontend-lib.md:173`); new `logs:read` — rejected: out of scope, would not be in already-narrowed devices' grants
- Files: list/read/download → `files:read`; upload/delete/mkdir/rename/copy/archive/unzip → `files:write`

- Remote MCP (2.24.0, `internal/mcp`, `internal/term/ctl.go`): the connector device holds exactly `shell:attach`, `hook:approve`, `hook:deny` (set by the authorize page via `NormalizeScopes`; its long-term token is discarded, so it has no credential on `/api/v2`). Scopes are checked per tool call from `core.CtlTool.Scopes(args)` against `ActiveDeviceScopes` (`chat_scopes.go:34`): every tool needs `shell:attach`; `decide_gate` also needs `hook:approve` (allow) or `hook:deny` (deny). `POST /api/v2/ctl/{tool}` (peer API) enforces the same through `Service.ctlScopesOK`; the raw route's `gate` only asks `shell:attach`.
- `auth/auth.go:18` and `term/service.go:226` compare tokens with `!=` / `==` (not constant-time); new code in `mcp` and `ctlScopesOK` uses `hmac.Equal` / `subtle.ConstantTimeCompare`.
- `chat_pairing.go:44-49` (`/api/pairing/issue`) stores a requested scopes list verbatim, without `NormalizeScopes`; the MCP authorize page overrides it after redeem.
