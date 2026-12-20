package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// The gateway is off unless mcp.json enables it: none of its routes exist.
func TestMCPRoutesAbsentByDefault(t *testing.T) {
	h := NewServer("secret", 0, Deps{}).Handler()
	for _, c := range []struct{ method, path string }{
		{"POST", "/mcp"}, {"GET", "/mcp"},
		{"GET", "/.well-known/oauth-protected-resource"},
		{"GET", "/.well-known/oauth-authorization-server"},
		{"POST", "/oauth/register"}, {"GET", "/oauth/authorize"}, {"POST", "/oauth/token"},
	} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(c.method, c.path, nil))
		if rec.Code != http.StatusNotFound {
			t.Errorf("%s %s → %d, want 404", c.method, c.path, rec.Code)
		}
	}
}
