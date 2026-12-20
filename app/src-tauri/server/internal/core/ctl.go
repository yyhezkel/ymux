package core

import (
	"context"
	"encoding/json"
	"fmt"
)

// CtlTool is one agent-control tool (list sessions, send a prompt, decide a
// gate, ...). internal/term implements the tools; internal/mcp wraps them in
// the MCP protocol and adds the `host` argument; the daemon also serves them
// to a gateway on POST /api/v2/ctl/{name}. It lives in core so mcp never
// imports term.
type CtlTool struct {
	Name        string
	Description string
	// InputSchema is a JSON Schema object WITHOUT the `host` property; the
	// gateway adds that.
	InputSchema json.RawMessage
	// ReadOnly and Destructive become the MCP tool annotations.
	ReadOnly    bool
	Destructive bool
	// Scopes returns the scope names the caller must hold for these
	// arguments (decide_gate needs hook:approve or hook:deny by decision).
	Scopes func(args json.RawMessage) []string
	// Call runs the tool. A *CtlError is shown to the caller as is; any
	// other error is reported as an internal error and logged.
	Call func(ctx context.Context, args json.RawMessage) (any, error)
}

// CtlError is an error a tool wants its caller to read: a bad argument, or an
// action refused on purpose. Its message must not hold terminal content.
type CtlError struct{ Msg string }

func (e *CtlError) Error() string { return e.Msg }

// CtlErrorf builds a CtlError.
func CtlErrorf(format string, a ...any) *CtlError {
	return &CtlError{Msg: fmt.Sprintf(format, a...)}
}
