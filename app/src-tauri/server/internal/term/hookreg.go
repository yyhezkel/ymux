package term

// hookreg.go — hook tokens for the tmux sessions a browser creates
// (Phase 100, WEB-DESIGN B2).
//
// A session made through POST /api/v2/term/sessions is started with three
// SESSION-scoped variables (`tmux new-session -e`), which beat the global ones
// the desktop sets with `set-environment -g`:
//
//	YMUX_SOCKET_ADDR   the daemon's hook listener (internal/hooks)
//	YMUX_TUNNEL_TOKEN  a random per-session token, the HMAC key
//	YMUX_PANE_ID       term_<hex>, the id hooks report back
//
// so `ymux claude-hook` inside that session dials the DAEMON instead of the
// desktop. This registry remembers which token belongs to which session and
// answers the listener's "whose HMAC is this?" (core.HookResolver).
//
// This is the one piece of state in a package whose rule is "tmux is the
// truth", and it is deliberately the thinnest possible: in memory, keyed by
// session name, and only for sessions created through this API. A daemon
// restart starts it empty. That is accepted (Yossi, 2026-10-04): under
// systemd a restart takes a daemon-started tmux server with it anyway, and a
// session that survives (its tmux was started elsewhere) falls back to
// ~/.ymux/run/last.env — the desktop — exactly as before Phase 100.
//
// Rule #8: tokens are never logged. Rule #1: neither is anything a hook
// carries; see hookdispatch.go.

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"sync"
	"time"

	"ymux-server/internal/agent"
	"ymux-server/internal/core"
)

// hookEntry is one hook-enabled session. name follows renames; token and
// paneID are fixed for the session's life (they live in its environment).
type hookEntry struct {
	name   string
	token  string
	paneID string
	run    agent.Run
	brief  agent.BriefEntry
	// policy is what a permission request from this session gets (Phase
	// 101): policyNone answers allow at once, policyGate waits for a human.
	policy string
	// status is the pane's set-status text (Phase 102).
	status string
	// workspaceID is the browser workspace this session belongs to (Phase
	// 103) — "" for a session created outside one. It fences an agent's
	// send / title verbs to its own workspace.
	workspaceID string
	// released (Phase 117): another session took this pane id over
	// (create with replace_pane — "open a new session instead"). The session
	// keeps running, but it no longer speaks for any pane: its hooks get a
	// quiet passive answer and every pane-keyed lookup skips it.
	released bool
	// Hibernation (hibernate.go, 2.22.0). lastHook is the last hook from
	// this session (the idle clock); hib is non-nil while claude is
	// stopped; hibBusy marks a stop in progress; hibSkip is the last guard
	// that failed (logged once) and hibRetryAt the next check after it.
	lastHook   time.Time
	hib        *hibernation
	hibBusy    bool
	hibSkip    string
	hibRetryAt time.Time

	// gateWait is the floor of this session's gate wait (0 = the CLI's own
	// wait_timeout_seconds). Set for sessions opened by ctl open_session.
	gateWait time.Duration
	// started: a SessionStart hook arrived since the last session-end.
	// Claude runs hooks only after the folder-trust dialog, so a started
	// session with no turn yet is at its prompt (send_prompt may type).
	started bool
}

// Hook policies (DECISIONS 2026-10-05). The desktop's auto is not offered:
// `none` is auto plus the light and the feed. Block is not a policy here but
// a rule that applies under both (agent.BlockedBy, DECISIONS 2026-11-09).
const (
	policyNone = "none"
	policyGate = "gate"
)

func validPolicy(p string) bool { return p == policyNone || p == policyGate }

// HookRegistry implements core.HookResolver and core.AddrSink for term.
type HookRegistry struct {
	mu     sync.Mutex
	addr   string
	byName map[string]*hookEntry
	now    func() time.Time

	// feed and hub are B3 (Phase 101): the cards, the pending approvals and
	// the events subscribers. Each has its own lock; neither is ever taken
	// while mu is held by the same goroutine.
	feed *feedStore
	hub  *eventHub

	// B4 (Phase 102): notes (persisted once Service.SetDataDir names a
	// file), notifications (memory), and the box's listening ports (nil
	// until Service.StartPortWatch).
	notes  *noteStore
	notifs *notifStore
	ports  *portWatch

	// B5 (Phase 103): the browser workspaces, and what an agent's split and
	// send need from the service — set by Service.attachHooks.
	webws *webWSStore
	tmux  *Tmux
	spawn func(name, cwd, policy, workspaceID string) (hookEntry, error)

	// C4 (Phase 108): the browser's settings document (settings.go).
	settings *settingsStore

	// E (Phase 114): sends a notification to subscribed browsers
	// (webpush.go). Set once at boot, before the hook listener starts.
	notify func(webNote)

	// F3 (Phase 117): per-Claude-session context for the rail (context.go).
	context *contextStore

	// Hibernation of idle agents (hibernate.go).
	hib *hibernator
}

// NewHookRegistry returns an empty registry. Until SetHookAddr is called
// (hooks.Start not run, or its listen failed) sessions are created without
// hook variables and keep whatever global environment tmux has.
func NewHookRegistry() *HookRegistry {
	return &HookRegistry{byName: map[string]*hookEntry{}, now: time.Now, feed: newFeedStore(), hub: newEventHub(),
		notes: newNoteStore(""), notifs: &notifStore{}, webws: newWebWSStore(""),
		settings: newSettingsStore(""), context: newContextStore(""), hib: newHibernator()}
}

// SetHookAddr implements core.AddrSink.
func (r *HookRegistry) SetHookAddr(addr string) {
	r.mu.Lock()
	r.addr = addr
	r.mu.Unlock()
}

func (r *HookRegistry) hookAddr() string {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.addr
}

// mint creates the identity for a session about to be created and returns
// the tmux environment that carries it. Nothing is registered until add.
//
// paneID is the caller's own pane id (Phase 109: a browser layout leaf, so
// the leaf a hook reports is the leaf the UI drew); "" mints term_<hex>.
func (r *HookRegistry) mint(name, addr, paneID string) (*hookEntry, map[string]string, error) {
	tok, err := randHex(32)
	if err != nil {
		return nil, nil, err
	}
	if paneID == "" {
		id, err := randHex(8)
		if err != nil {
			return nil, nil, err
		}
		paneID = "term_" + id
	}
	e := &hookEntry{name: name, token: tok, paneID: paneID, policy: policyNone}
	env := map[string]string{
		"YMUX_SOCKET_ADDR":  addr,
		"YMUX_TUNNEL_TOKEN": tok,
		"YMUX_PANE_ID":      e.paneID,
	}
	return e, env, nil
}

// hasSession reports whether name is registered (Phase 111).
func (r *HookRegistry) hasSession(name string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	_, ok := r.byName[name]
	return ok
}

// runState returns the hook state of session name and whether a turn is in
// flight, for the scheduled prompts' overlap rule. A name that is not
// registered, or a released session (its hooks no longer update it), is
// StateUnknown. A hibernated session (or one being stopped) is StateDone:
// hibernation stops only a finished claude, and its session-end hook resets
// the run to unknown, which would block the schedule forever.
func (r *HookRegistry) runState(name string) (agent.State, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.byName[name]
	if !ok || e.released {
		return agent.StateUnknown, false
	}
	if e.hib != nil || e.hibBusy {
		return agent.StateDone, false
	}
	return e.run.CurrentState(), !e.run.TurnStartedAt.IsZero()
}

// paneInUse reports whether a live session already carries paneID.
func (r *HookRegistry) paneInUse(paneID string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.byName {
		if e.paneID == paneID && !e.released {
			return true
		}
	}
	return false
}

// releasePane hands paneID over: whatever live session carried it stops
// speaking for it (see hookEntry.released). Returns how many were released.
//
// The release is also written into the session's own tmux environment
// (YMUX_RELEASED=1, like YMUX_POLICY), so RecoverHooks after a daemon restart
// does not hand the pane back to the stale session. Best-effort.
func (r *HookRegistry) releasePane(paneID string) int {
	r.mu.Lock()
	var names []string
	for _, e := range r.byName {
		if e.paneID == paneID && !e.released {
			e.released = true
			names = append(names, e.name)
		}
	}
	tm := r.tmux
	r.mu.Unlock()
	if tm != nil {
		for _, name := range names {
			if err := tm.SetEnv(name, "YMUX_RELEASED", "1"); err != nil {
				logger.Warn("could not record the release in the session", "pane", paneID, "err", err)
			}
		}
	}
	return len(names)
}

// add registers a session that tmux has just created.
func (r *HookRegistry) add(e *hookEntry) {
	r.mu.Lock()
	r.byName[e.name] = e
	r.mu.Unlock()
}

// Rename follows a tmux rename. The session's environment (and therefore its
// token and pane id) is unchanged by a rename; only the key moves.
func (r *HookRegistry) Rename(from, to string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if e, ok := r.byName[from]; ok {
		delete(r.byName, from)
		e.name = to
		r.byName[to] = e
	}
}

// Remove forgets a killed session, denying any approval it left pending —
// the desktop's "sender dropped → deny", rather than a card that sits there
// until it times out for a claude that no longer exists.
func (r *HookRegistry) Remove(name string) {
	r.mu.Lock()
	var gone []*hookEntry
	hadHib := false
	if e, ok := r.byName[name]; ok {
		gone = append(gone, e)
		hadHib = e.hib != nil
		delete(r.byName, name)
	}
	r.mu.Unlock()
	r.denyPendingOf(gone)
	if hadHib {
		r.persistHibernated()
	}
}

// denyPendingOf denies the gates the given sessions left pending — theirs
// only, matched by entry, never by pane id (see feedStore.pendingFor).
func (r *HookRegistry) denyPendingOf(gone []*hookEntry) {
	for _, e := range gone {
		for _, id := range r.feed.pendingFor(e) {
			r.decide(id, "deny", "session-gone")
		}
	}
}

// SetPolicy changes a session's hook policy. False when the session is not
// one this registry knows (not created through the API, or already gone).
func (r *HookRegistry) SetPolicy(name, policy string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	e, ok := r.byName[name]
	if !ok {
		return false
	}
	e.policy = policy
	logger.Info("hook policy set", "pane", e.paneID, "policy", policy)
	// Phase 111: keep the session's own copy current, so a restart recovers
	// the policy the user chose (RecoverHooks). Best-effort.
	if r.tmux != nil {
		if err := r.tmux.SetEnv(name, "YMUX_POLICY", policy); err != nil {
			logger.Warn("could not record the policy in the session", "pane", e.paneID, "err", err)
		}
	}
	return true
}

// decide resolves a pending card and tells every subscriber. by is who
// answered, for the log only. False when there was nothing pending to decide.
func (r *HookRegistry) decide(requestID, decision, by string) bool {
	return r.decideFeed(requestID, decision, by) == decideApplied
}

// decideFeed is decide with the reason a decision was not applied. Only an
// applied decision is logged and announced: a late or invalid one changes
// nothing, so subscribers hear nothing.
func (r *HookRegistry) decideFeed(requestID, decision, by string) decideOutcome {
	out := r.feed.decide(requestID, decision)
	if out != decideApplied {
		return out
	}
	logger.Info("feed decided", "request", requestID, "decision", decision, "by", by)
	r.hub.publish("feed:item-resolved", same(map[string]string{"request_id": requestID, "decision": decision}))
	return out
}

// Retain drops every entry whose session tmux no longer reports — a session
// that exited or was killed outside this API. Called with each list.
func (r *HookRegistry) Retain(live []Session) {
	keep := make(map[string]bool, len(live))
	for _, s := range live {
		keep[s.Name] = true
	}
	r.mu.Lock()
	var gone []*hookEntry
	hadHib := false
	for name, e := range r.byName {
		if !keep[name] {
			gone = append(gone, e)
			hadHib = hadHib || e.hib != nil
			delete(r.byName, name)
		}
	}
	r.mu.Unlock()
	r.denyPendingOf(gone)
	if hadHib {
		r.persistHibernated()
	}
}

// MatchHookHMAC implements core.HookResolver. O(hook-enabled sessions),
// constant-time compare.
func (r *HookRegistry) MatchHookHMAC(nonce, mac []byte) (core.HookTarget, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.byName {
		h := hmac.New(sha256.New, []byte(e.token))
		h.Write(nonce)
		if hmac.Equal(h.Sum(nil), mac) {
			return termHookTarget{r: r, e: e}, true
		}
	}
	return nil, false
}

// PaneSnapshot is what the daemon knows about one hook-enabled pane: the
// `pane:agent-run` and `pane:brief` payloads the desktop would emit.
type PaneSnapshot struct {
	Session  string              `json:"session"`
	AgentRun agent.AgentRunEvent `json:"agent_run"`
	Brief    agent.BriefEntry    `json:"brief"`
	// Hibernated: claude in this pane is stopped (hibernate.go).
	Hibernated bool `json:"hibernated"`
}

// Snapshot returns every hook-enabled pane's state, keyed by pane id. The
// events socket's hello (events.go) is the served form of the same data.
func (r *HookRegistry) Snapshot() map[string]PaneSnapshot {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make(map[string]PaneSnapshot, len(r.byName))
	for _, e := range r.byName {
		if e.released {
			continue
		}
		out[e.paneID] = PaneSnapshot{Session: e.name, AgentRun: e.run.Event(e.paneID), Brief: e.brief,
			Hibernated: e.hib != nil}
	}
	return out
}

func randHex(n int) (string, error) {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
