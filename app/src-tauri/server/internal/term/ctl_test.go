package term

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"testing"
	"time"

	"ymux-server/internal/agent"
	"ymux-server/internal/core"
)

type ctlFix struct {
	s      *Service
	calls  *[][]string
	tools  map[string]core.CtlTool
	live   map[string]bool
	screen string
	root   string
	cmd    string // pane_current_command; "" reads as claude
}

// newCtlFix builds a Service with hook routing, a stateful fake tmux and the
// ctl tools on, rooted at a temp dir.
func newCtlFix(t *testing.T, tmuxVersion string) *ctlFix {
	t.Helper()
	f := &ctlFix{live: map[string]bool{}, tools: map[string]core.CtlTool{}}
	s, calls := testService(func(args []string) ([]byte, error) {
		switch args[0] {
		case "-V":
			return []byte(tmuxVersion + "\n"), nil
		case "has-session":
			if f.live[strings.TrimPrefix(args[2], "=")] {
				return nil, nil
			}
			return nil, exitErr()
		case "new-session":
			f.live[args[3]] = true
		case "list-sessions":
			names := make([]string, 0, len(f.live))
			for n := range f.live {
				names = append(names, n)
			}
			sort.Strings(names)
			var sb strings.Builder
			for _, n := range names {
				sb.WriteString(n + "\t1\t1700000000\t0\t/srv\n")
			}
			return []byte(sb.String()), nil
		case "capture-pane":
			return []byte(f.screen), nil
		case "display-message":
			if args[len(args)-1] == "#{pane_current_command}" {
				if f.cmd == "" {
					return []byte("claude\n"), nil
				}
				return []byte(f.cmd + "\n"), nil
			}
		}
		return nil, nil
	})
	f.s, f.calls = s, calls
	s.attachHooks(NewHookRegistry())
	s.hooks.SetHookAddr("127.0.0.1:9")
	s.home = t.TempDir()
	s.claudeBin = "/usr/bin/claude"
	f.root = t.TempDir()
	s.SetCtl(CtlOptions{AllowedRoots: []string{f.root}, PasteDelay: -1, Route: true})
	for _, tl := range s.CtlTools() {
		f.tools[tl.Name] = tl
	}
	return f
}

func (f *ctlFix) run(name string, args any) (map[string]any, error) {
	raw, _ := json.Marshal(args)
	res, err := f.tools[name].Call(context.Background(), raw)
	if err != nil {
		return nil, err
	}
	b, _ := json.Marshal(res)
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	return m, nil
}

func (f *ctlFix) open(t *testing.T, prompt string) string {
	t.Helper()
	res, err := f.run("open_session", map[string]any{"cwd": f.root, "prompt": prompt})
	if err != nil {
		t.Fatalf("open_session: %v", err)
	}
	name, _ := res["session"].(string)
	if name == "" {
		t.Fatalf("open_session returned no session: %v", res)
	}
	return name
}

func (f *ctlFix) setState(name string, st agent.State) {
	f.s.hooks.mu.Lock()
	f.s.hooks.byName[name].run.State = st
	f.s.hooks.mu.Unlock()
}

func (f *ctlFix) addGate(name, id string) chan string {
	r := f.s.hooks
	r.mu.Lock()
	e := r.byName[name]
	pane := e.paneID
	r.mu.Unlock()
	_, ch := r.addCard(feedPushParams{
		RequestID: id, Kind: "permission_request", Subkind: "pre-tool-use",
		Title: "Allow `Bash` ?", Summary: "ls", Payload: json.RawMessage(`{"secret":"x"}`),
	}, e, pane, name, nil, true)
	return ch
}

func (f *ctlFix) sends() [][]string {
	var out [][]string
	for _, c := range *f.calls {
		if len(c) > 1 && c[1] == "send-keys" {
			out = append(out, c)
		}
	}
	return out
}

func ctlErrHas(err error, sub string) bool {
	var ce *core.CtlError
	return errors.As(err, &ce) && strings.Contains(ce.Msg, sub)
}

func hexOf(s string) string {
	parts := make([]string, 0, len(s))
	for _, c := range []byte(s) {
		parts = append(parts, strconv.FormatUint(uint64(c), 16))
	}
	return strings.Join(parts, " ")
}

func TestCtlToolSet(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	want := []string{"decide_gate", "get_summary", "list_gates", "list_sessions", "open_session",
		"read_screen", "read_transcript", "send_prompt"}
	var got []string
	for name, tl := range f.tools {
		got = append(got, name)
		if !json.Valid(tl.InputSchema) || tl.Scopes == nil || tl.Call == nil || tl.Description == "" {
			t.Errorf("tool %s is incomplete", name)
		}
		if tl.ReadOnly && tl.Destructive {
			t.Errorf("tool %s is both read-only and destructive", name)
		}
	}
	sort.Strings(got)
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("tools = %v, want %v", got, want)
	}
	if !f.tools["decide_gate"].Destructive {
		t.Error("decide_gate must carry the destructive hint")
	}
	for _, n := range []string{"list_sessions", "read_screen", "read_transcript", "get_summary", "list_gates"} {
		if !f.tools[n].ReadOnly {
			t.Errorf("%s must be read-only", n)
		}
	}
}

func TestCtlRouteOffByDefault(t *testing.T) {
	s, calls := testService(ok(""))
	if w := do(s, "POST", "/api/v2/ctl/list_sessions", "owner-token", "{}"); w.Code != http.StatusNotFound {
		t.Errorf("route with ctl off → %d, want 404", w.Code)
	}
	if len(*calls) != 0 {
		t.Errorf("an off route reached tmux: %v", *calls)
	}
}

func TestCtlRouteGateAndScopes(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	f.s.SetScopeResolver(func(tok string) (string, bool, bool) {
		switch tok {
		case "dev-deny":
			return `["shell:attach","hook:deny"]`, false, true
		case "dev-shell":
			return `["shell:attach"]`, false, true
		case "dev-all":
			return "all", false, true
		}
		return "", false, false
	})
	cases := []struct {
		token, tool, body string
		want              int
		why               string
	}{
		{"", "list_sessions", "{}", http.StatusUnauthorized, "no token"},
		{"dev-all", "list_sessions", "{}", http.StatusForbidden, `"all" does not imply shell:attach`},
		{"dev-shell", "list_sessions", "{}", http.StatusOK, "shell:attach is enough for a read tool"},
		{"dev-shell", "decide_gate", `{"request_id":"r","decision":"deny"}`, http.StatusForbidden, "deny needs hook:deny"},
		{"dev-deny", "decide_gate", `{"request_id":"r","decision":"allow"}`, http.StatusForbidden, "allow needs hook:approve"},
		{"dev-deny", "decide_gate", `{"request_id":"r","decision":"deny"}`, http.StatusUnprocessableEntity, "scope passes, request unknown"},
		{"owner-token", "decide_gate", `{"request_id":"r","decision":"allow"}`, http.StatusUnprocessableEntity, "owner holds every scope"},
		{"owner-token", "nope", "{}", http.StatusNotFound, "unknown tool"},
		{"owner-token", "list_sessions", "{", http.StatusUnprocessableEntity, "bad JSON is a tool error"},
	}
	for _, c := range cases {
		w := do(f.s, "POST", "/api/v2/ctl/"+c.tool, c.token, c.body)
		if w.Code != c.want {
			t.Errorf("%s %q → %d, want %d (%s) body=%s", c.tool, c.token, w.Code, c.want, c.why, w.Body)
		}
	}
	w := do(f.s, "POST", "/api/v2/ctl/list_sessions", "owner-token", "{}")
	var env struct {
		Result map[string]any `json:"result"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil || env.Result["count"] != float64(0) {
		t.Errorf("list_sessions envelope = %s (%v)", w.Body, err)
	}
}

func TestOpenSessionIsGatedAndBounded(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	other := t.TempDir()
	rel := map[string]any{"cwd": "relative/dir"}
	bad := []struct {
		args map[string]any
		sub  string
	}{
		{rel, "absolute"},
		{map[string]any{"cwd": other}, "outside the allowed roots"},
		{map[string]any{"cwd": filepath.Join(f.root, "missing")}, "not found"},
		{map[string]any{"cwd": f.root, "prompt": "-x"}, "'-'"},
		{map[string]any{"cwd": f.root, "prompt": " --help"}, "'-'"},
		{map[string]any{"cwd": f.root, "prompt": "!ls"}, "shell escape"},
		{map[string]any{"cwd": f.root, "prompt": "a\x1bb"}, "control"},
		{map[string]any{"cwd": f.root, "prompt": strings.Repeat("a", ctlOpenPromptMax+1)}, "longer"},
	}
	for _, c := range bad {
		if _, err := f.run("open_session", c.args); !ctlErrHas(err, c.sub) {
			t.Errorf("open_session(%v) err = %v, want %q", c.args, err, c.sub)
		}
	}
	for _, c := range *f.calls {
		if len(c) > 1 && c[1] == "new-session" {
			t.Fatalf("a refused open_session still created a session: %v", c)
		}
	}

	name := f.open(t, "/compact")
	var create []string
	for _, c := range *f.calls {
		if len(c) > 1 && c[1] == "new-session" {
			create = c
		}
	}
	joined := strings.Join(create, " ")
	for _, want := range []string{"-s " + name, "-c " + f.root, "-e YMUX_POLICY=gate",
		"-e YMUX_GATE_WAIT=600", "-- /usr/bin/claude /compact"} {
		if !strings.Contains(joined, want) {
			t.Errorf("new-session argv %q lacks %q", joined, want)
		}
	}
	if !strings.HasPrefix(name, "mcp-") {
		t.Errorf("name = %q, want mcp-<hex>", name)
	}
	f.s.hooks.mu.Lock()
	e := f.s.hooks.byName[name]
	pol, wait := e.policy, e.gateWait
	f.s.hooks.mu.Unlock()
	if pol != policyGate || wait != 600*time.Second {
		t.Errorf("entry policy=%q gateWait=%v, want gate / 600s", pol, wait)
	}

	// "!" is allowed once the host opts in; "/" never needed the opt-in.
	f.s.ctl.allowShell = true
	if _, err := f.run("open_session", map[string]any{"cwd": f.root, "prompt": "!ls"}); err != nil {
		t.Errorf("open_session with allow_shell_escape: %v", err)
	}
}

func TestOpenSessionRefusesWithoutHookRouting(t *testing.T) {
	f := newCtlFix(t, "tmux 3.0") // too old for new-session -e
	if _, err := f.run("open_session", map[string]any{"cwd": f.root}); !ctlErrHas(err, "cannot gate") {
		t.Errorf("err = %v, want a refusal", err)
	}
	for _, c := range *f.calls {
		if len(c) > 1 && c[1] == "new-session" {
			t.Fatalf("claude was started without hook routing: %v", c)
		}
	}
}

func TestSendPromptRules(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	name := f.open(t, "")
	send := func(text string) error {
		_, err := f.run("send_prompt", map[string]any{"session": name, "text": text})
		return err
	}

	// A fresh session has had no hook yet: state unknown, refused.
	if err := send("hi"); !ctlErrHas(err, "unknown") {
		t.Errorf("unknown state → %v", err)
	}
	f.setState(name, agent.StateRunning)
	if err := send("hi"); !ctlErrHas(err, "running") {
		t.Errorf("running → %v", err)
	}
	f.s.hooks.mu.Lock()
	f.s.hooks.byName[name].run.State = agent.StateNeedsInput
	f.s.hooks.byName[name].run.TurnStartedAt = time.Now()
	f.s.hooks.mu.Unlock()
	if err := send("hi"); !ctlErrHas(err, "not idle") {
		t.Errorf("needs-input with a turn open → %v", err)
	}
	f.s.hooks.mu.Lock()
	f.s.hooks.byName[name].run.TurnStartedAt = time.Time{}
	f.s.hooks.mu.Unlock()

	// Text rules (state is idle now).
	for text, sub := range map[string]string{
		"a\x1bb": "control", "bell\x07": "control", "\u0085": "control", "": "empty",
		strings.Repeat("a", ctlPromptMax+1): "longer", "!ls": "shell escape",
	} {
		if err := send(text); !ctlErrHas(err, sub) {
			t.Errorf("send(%q) → %v, want %q", text, err, sub)
		}
	}
	if len(f.sends()) != 0 {
		t.Fatalf("a refused prompt reached tmux: %v", f.sends())
	}
	// Invalid UTF-8 cannot arrive through JSON (it decodes to U+FFFD), so it
	// is checked on ctlText itself.
	if _, err := ctlText("\xff", ctlPromptMax); !ctlErrHas(err, "UTF-8") {
		t.Errorf("ctlText(\\xff) → %v", err)
	}

	// A pending gate blocks the prompt: typed text could answer the dialog.
	ch := f.addGate(name, "req_1")
	if err := send("hi"); !ctlErrHas(err, "gate is pending") {
		t.Errorf("pending gate → %v", err)
	}
	if _, err := f.run("decide_gate", map[string]any{"request_id": "req_1", "decision": "deny"}); err != nil {
		t.Fatalf("decide: %v", err)
	}
	if d := <-ch; d != "deny" {
		t.Errorf("waiter got %q", d)
	}

	// Done: the prompt goes in as one bracketed paste, then Enter alone.
	f.setState(name, agent.StateDone)
	if err := send("hi\nthere"); err != nil {
		t.Fatalf("send: %v", err)
	}
	sends := f.sends()
	if len(sends) != 2 {
		t.Fatalf("send-keys calls = %v, want paste + enter", sends)
	}
	if sends[0][3] != "="+name+":" || strings.Join(sends[0][4:], " ") != "-H "+hexOf("\x15"+ctlPasteStart+"hi\nthere"+ctlPasteEnd) {
		t.Errorf("paste argv = %v", sends[0])
	}
	if strings.Join(sends[1][4:], " ") != "-H d" {
		t.Errorf("enter argv = %v", sends[1])
	}
	// "/" is always allowed; "!" only when the host opts in.
	if err := send("/compact"); err != nil {
		t.Errorf("slash command refused: %v", err)
	}
	f.s.ctl.allowShell = true
	if err := send("!ls"); err != nil {
		t.Errorf("shell escape with the opt-in refused: %v", err)
	}
	// submit=false pastes only.
	before := len(f.sends())
	if _, err := f.run("send_prompt", map[string]any{"session": name, "text": "draft", "submit": false}); err != nil {
		t.Fatalf("send submit=false: %v", err)
	}
	if got := len(f.sends()) - before; got != 1 {
		t.Errorf("submit=false made %d send-keys calls, want 1", got)
	}
	// A shell left in the pane (claude died without SessionEnd): refused.
	f.cmd = "bash"
	before = len(f.sends())
	if err := send("hi"); !ctlErrHas(err, "not running claude") {
		t.Errorf("send into a shell → %v", err)
	}
	if len(f.sends()) != before {
		t.Error("text was typed into a shell")
	}
	f.cmd = "node"
	if err := send("hi"); err != nil {
		t.Errorf("claude shown as node refused: %v", err)
	}
}

func TestSendPromptRefusesUngatedSessions(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	// Created through the ordinary create route: policy none.
	if w := do(f.s, "POST", "/api/v2/term/sessions", "owner-token", `{"name":"plain"}`); w.Code != http.StatusCreated {
		t.Fatalf("create → %d %s", w.Code, w.Body)
	}
	f.setState("plain", agent.StateDone)
	_, err := f.run("send_prompt", map[string]any{"session": "plain", "text": "hi"})
	if !ctlErrHas(err, "policy is not gate") {
		t.Errorf("policy none → %v", err)
	}
	// A tmux session no hook ever reached.
	f.live["bare"] = true
	_, err = f.run("send_prompt", map[string]any{"session": "bare", "text": "hi"})
	if !ctlErrHas(err, "no hook routing") {
		t.Errorf("unregistered session → %v", err)
	}
	if _, err := f.run("send_prompt", map[string]any{"session": "a:b", "text": "hi"}); !ctlErrHas(err, "invalid session name") {
		t.Errorf("bad name → %v", err)
	}
	if len(f.sends()) != 0 {
		t.Errorf("a refused prompt reached tmux: %v", f.sends())
	}
}

func TestListSessionsShowsStateAndSendBlock(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	name := f.open(t, "")
	f.live["bare"] = true
	res, err := f.run("list_sessions", map[string]any{})
	if err != nil || res["count"] != float64(2) {
		t.Fatalf("list_sessions = %v %v", res, err)
	}
	rows := map[string]map[string]any{}
	for _, r := range res["sessions"].([]any) {
		m := r.(map[string]any)
		rows[m["name"].(string)] = m
	}
	if m := rows[name]; m["state"] != "unknown" || m["policy"] != "gate" || m["agent_known"] != true ||
		!strings.Contains(m["send_blocked"].(string), "unknown") {
		t.Errorf("hooked row = %v", m)
	}
	if m := rows["bare"]; m["agent_known"] != false || !strings.Contains(m["send_blocked"].(string), "no hook routing") {
		t.Errorf("bare row = %v", m)
	}
	f.setState(name, agent.StateDone)
	res, _ = f.run("list_sessions", map[string]any{"state": "done"})
	if res["count"] != float64(1) {
		t.Errorf("state filter done → %v", res)
	}
	row := res["sessions"].([]any)[0].(map[string]any)
	if _, blocked := row["send_blocked"]; blocked {
		t.Errorf("an idle gated session reports send_blocked: %v", row)
	}
	if res, _ = f.run("list_sessions", map[string]any{"state": "running"}); res["count"] != float64(0) {
		t.Errorf("state filter running → %v", res)
	}
}

func TestGatesListAndDecide(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	name := f.open(t, "")
	ch := f.addGate(name, "req_7")
	res, err := f.run("list_gates", map[string]any{})
	if err != nil || res["count"] != float64(1) {
		t.Fatalf("list_gates = %v %v", res, err)
	}
	g := res["gates"].([]any)[0].(map[string]any)
	if g["request_id"] != "req_7" || g["session"] != name {
		t.Errorf("gate = %v", g)
	}
	if _, has := g["payload"]; has || strings.Contains(mustJSON(res), "secret") {
		t.Errorf("list_gates leaked the hook payload: %v", g)
	}
	if _, err := f.run("decide_gate", map[string]any{"request_id": "req_7", "decision": "maybe"}); !ctlErrHas(err, "allow") {
		t.Errorf("bad decision → %v", err)
	}
	if _, err := f.run("decide_gate", map[string]any{"request_id": "", "decision": "allow"}); !ctlErrHas(err, "invalid request_id") {
		t.Errorf("empty id → %v", err)
	}
	if _, err := f.run("decide_gate", map[string]any{"request_id": "req_7", "decision": "allow"}); err != nil {
		t.Fatalf("allow: %v", err)
	}
	select {
	case d := <-ch:
		if d != "allow" {
			t.Errorf("waiter got %q", d)
		}
	default:
		t.Error("the waiting hook was not answered")
	}
	if _, err := f.run("decide_gate", map[string]any{"request_id": "req_7", "decision": "deny"}); !ctlErrHas(err, "already decided") {
		t.Errorf("second decision → %v", err)
	}
	if _, err := f.run("decide_gate", map[string]any{"request_id": "req_none", "decision": "deny"}); !ctlErrHas(err, "no pending request") {
		t.Errorf("unknown id → %v", err)
	}
	if res, _ = f.run("list_gates", map[string]any{}); res["count"] != float64(0) {
		t.Errorf("decided gate still listed: %v", res)
	}
}

func TestReadScreen(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	f.live["work"] = true
	f.screen = "line1\nline2\n\n  \n"
	res, err := f.run("read_screen", map[string]any{"session": "work"})
	if err != nil || res["untrusted_terminal_text"] != "line1\nline2" {
		t.Fatalf("read_screen = %v %v", res, err)
	}
	if _, err := f.run("read_screen", map[string]any{"session": "work", "lines": 9999}); err != nil {
		t.Fatal(err)
	}
	var capture []string
	for _, c := range *f.calls {
		if len(c) > 1 && c[1] == "capture-pane" {
			capture = c
		}
	}
	if !strings.Contains(strings.Join(capture, " "), "-S -300") {
		t.Errorf("lines were not clamped to 300: %v", capture)
	}
	f.screen = strings.Repeat("x", ctlScreenMax+500)
	if res, _ = f.run("read_screen", map[string]any{"session": "work"}); res["truncated"] != true ||
		len(res["untrusted_terminal_text"].(string)) != ctlScreenMax {
		t.Errorf("long screen not cut to the cap: truncated=%v", res["truncated"])
	}
	if _, err := f.run("read_screen", map[string]any{"session": "ghost"}); !ctlErrHas(err, "no such session") {
		t.Errorf("unknown session → %v", err)
	}
	if _, err := f.run("read_screen", map[string]any{"session": "a:b"}); !ctlErrHas(err, "invalid session name") {
		t.Errorf("bad name → %v", err)
	}
}

func TestReadTranscriptTailAndPaging(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	id := "4f51e2fc-a5e6-4510-9565-b390290a09c1"
	dir := filepath.Join(f.s.home, ".claude", "projects", "proj")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	lines := []string{
		`{"type":"user","timestamp":"t1","message":{"content":"one"}}`,
		`{"type":"assistant","timestamp":"t2","message":{"content":[{"type":"text","text":"two"}]}}`,
		`{"type":"user","timestamp":"t3","message":{"content":"three"}}`,
		`{"type":"assistant","timestamp":"t4","message":{"content":[{"type":"text","text":"four"}]}}`,
	}
	if err := os.WriteFile(filepath.Join(dir, id+".jsonl"), []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	text := func(res map[string]any, i int) any {
		return res["turns"].([]any)[i].(map[string]any)["text"]
	}
	res, err := f.run("read_transcript", map[string]any{"claude_session_id": id, "limit": 2})
	if err != nil || res["total"] != float64(4) || len(res["turns"].([]any)) != 2 ||
		text(res, 0) != "three" || text(res, 1) != "four" || res["untrusted_text"] != true {
		t.Fatalf("tail = %v %v", res, err)
	}
	res, err = f.run("read_transcript", map[string]any{"claude_session_id": id, "offset": 0, "limit": 1})
	if err != nil || text(res, 0) != "one" {
		t.Fatalf("offset 0 = %v %v", res, err)
	}
	// By session name, through session-meta.
	meta := `{"sessions":{"work":{"claude_session_id":"` + id + `"}}}`
	if err := os.MkdirAll(filepath.Dir(MetaPath(f.s.home)), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(MetaPath(f.s.home), []byte(meta), 0o600); err != nil {
		t.Fatal(err)
	}
	if res, err = f.run("read_transcript", map[string]any{"session": "work", "limit": 1}); err != nil || text(res, 0) != "four" {
		t.Fatalf("by session = %v %v", res, err)
	}
	if _, err := f.run("read_transcript", map[string]any{"claude_session_id": "../x"}); !ctlErrHas(err, "invalid") {
		t.Errorf("bad id → %v", err)
	}
	if _, err := f.run("read_transcript", map[string]any{"claude_session_id": "00000000-0000-0000-0000-000000000000"}); !ctlErrHas(err, "no transcript") {
		t.Errorf("unknown id → %v", err)
	}
	if _, err := f.run("read_transcript", map[string]any{"session": "nobody"}); !ctlErrHas(err, "no conversation") {
		t.Errorf("session without a conversation → %v", err)
	}
	if _, err := f.run("read_transcript", map[string]any{}); !ctlErrHas(err, "give session") {
		t.Errorf("no target → %v", err)
	}
}

func TestGetSummaryJoinsBriefAndContext(t *testing.T) {
	f := newCtlFix(t, "tmux 3.4")
	name := f.open(t, "")
	f.s.hooks.mu.Lock()
	e := f.s.hooks.byName[name]
	e.run.SessionID = "0f8e2a10-1b2c-4d3e-8f90-123456789abc"
	e.brief.Brief = &agent.Brief{Task: ptr("Fix the bug"), Status: agent.BriefWorking}
	f.s.hooks.mu.Unlock()
	f.s.hooks.context.mu.Lock()
	f.s.hooks.context.sessions["0f8e2a10-1b2c-4d3e-8f90-123456789abc"] = &SessionContext{SessionID: "0f8e2a10-1b2c-4d3e-8f90-123456789abc", Goal: ptr("ship it")}
	f.s.hooks.context.mu.Unlock()
	res, err := f.run("get_summary", map[string]any{"session": name})
	if err != nil {
		t.Fatal(err)
	}
	brief, _ := res["brief"].(map[string]any)
	ctx, _ := res["context"].(map[string]any)
	if brief["task"] != "Fix the bug" || ctx["goal"] != "ship it" || res["agent_known"] != true {
		t.Errorf("summary = %v", res)
	}
	if _, err := f.run("get_summary", map[string]any{"session": "ghost"}); !ctlErrHas(err, "no such session") {
		t.Errorf("unknown session → %v", err)
	}
}

func TestGateTimeoutFloor(t *testing.T) {
	n30, n600, n900 := int64(30), int64(600), int64(900)
	cases := []struct {
		secs  *int64
		floor time.Duration
		want  time.Duration
	}{
		{nil, 0, 120 * time.Second},
		{&n30, 0, 30 * time.Second},
		{&n900, 0, 600 * time.Second},
		{nil, 600 * time.Second, 270 * time.Second},  // an old CLI: only what it still waits for
		{&n30, 600 * time.Second, 270 * time.Second},
		{&n600, 600 * time.Second, 600 * time.Second}, // a CLI that read YMUX_GATE_WAIT
		{&n900, 900 * time.Second, 600 * time.Second}, // never above the clamp
	}
	for i, c := range cases {
		if got := gateTimeout(c.secs, c.floor); got != c.want {
			t.Errorf("case %d: gateTimeout = %v, want %v", i, got, c.want)
		}
	}
}

func TestRecoverKeepsGateWait(t *testing.T) {
	s, _ := testService(func(args []string) ([]byte, error) {
		switch args[0] {
		case "-V":
			return []byte("tmux 3.4\n"), nil
		case "list-sessions":
			return []byte("mcp-1\t1\t1700000000\t0\t/srv\n"), nil
		case "show-environment":
			return []byte("YMUX_SOCKET_ADDR=127.0.0.1:9\nYMUX_TUNNEL_TOKEN=" + strings.Repeat("a", 64) +
				"\nYMUX_PANE_ID=term_1\nYMUX_POLICY=gate\nYMUX_GATE_WAIT=600\n"), nil
		}
		return nil, nil
	})
	s.attachHooks(NewHookRegistry())
	s.hooks.SetHookAddr("127.0.0.1:9")
	s.RecoverHooks()
	e, ok := s.hooks.byName["mcp-1"]
	if !ok || e.policy != policyGate || e.gateWait != 600*time.Second {
		t.Errorf("recovered entry = %+v, ok=%v", e, ok)
	}
}

func TestPromptRefusalStates(t *testing.T) {
	g := func(st agent.State, started, turn bool) ctlHook {
		return ctlHook{Policy: policyGate, State: st, Started: started, TurnInFlight: turn}
	}
	cases := []struct {
		h       ctlHook
		pending int
		ok      bool
	}{
		{g(agent.StateDone, true, false), 0, true},
		{g(agent.StateUnknown, true, false), 0, true},   // opened without a prompt
		{g(agent.StateUnknown, false, false), 0, false}, // still booting / trust dialog
		{g(agent.StateUnknown, true, true), 0, false},
		{g(agent.StateDone, true, false), 1, false},
		{ctlHook{Policy: policyNone, State: agent.StateDone}, 0, false},
	}
	for i, c := range cases {
		if got := promptRefusal(c.h, true, c.pending) == ""; got != c.ok {
			t.Errorf("case %d: allowed=%v, want %v (%q)", i, got, c.ok, promptRefusal(c.h, true, c.pending))
		}
	}
	if promptRefusal(ctlHook{}, false, 0) == "" {
		t.Error("an unrouted session was allowed")
	}
}
