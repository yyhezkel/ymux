package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fakeDaemon struct {
	issueBody  map[string]any
	issueAuth  string
	redeemBody map[string]string
}

func (f *fakeDaemon) handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/api/pairing/issue", func(w http.ResponseWriter, r *http.Request) {
		f.issueAuth = r.Header.Get("Authorization")
		_ = json.NewDecoder(r.Body).Decode(&f.issueBody)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"device_id": "dev_x", "one_shot_token": "aa11", "expires_at": time.Now().Add(5 * time.Minute).Unix()})
	})
	mux.HandleFunc("/api/pairing/redeem", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&f.redeemBody)
		_ = json.NewEncoder(w).Encode(map[string]any{"device_id": "dev_x", "long_term_token": "device-secret"})
	})
	return mux
}

func TestMCPCodePrintsOnlyTheCode(t *testing.T) {
	f := &fakeDaemon{}
	ts := httptest.NewServer(f.handler())
	defer ts.Close()
	var out, errOut bytes.Buffer
	if err := mcpCode(ts.URL, "owner-tok", "claude.ai connector", false, &out, &errOut); err != nil {
		t.Fatal(err)
	}
	if out.String() != "aa11\n" {
		t.Errorf("stdout = %q, want the code only", out.String())
	}
	if f.issueAuth != "Bearer owner-tok" || f.issueBody["device_name"] != "claude.ai connector" || f.issueBody["scopes"] != nil {
		t.Errorf("issue request: auth=%q body=%v", f.issueAuth, f.issueBody)
	}
	if strings.Contains(errOut.String(), "owner-tok") || f.redeemBody != nil {
		t.Errorf("owner token printed or code redeemed: %q %v", errOut.String(), f.redeemBody)
	}
}

func TestMCPCodePeerPrintsTheDeviceToken(t *testing.T) {
	f := &fakeDaemon{}
	ts := httptest.NewServer(f.handler())
	defer ts.Close()
	var out, errOut bytes.Buffer
	if err := mcpCode(ts.URL, "owner-tok", "gateway s5", true, &out, &errOut); err != nil {
		t.Fatal(err)
	}
	if out.String() != "device-secret\n" {
		t.Errorf("stdout = %q", out.String())
	}
	scopes, _ := f.issueBody["scopes"].([]any)
	if len(scopes) != 3 || scopes[0] != "shell:attach" || scopes[1] != "hook:approve" || scopes[2] != "hook:deny" {
		t.Errorf("peer scopes = %v", f.issueBody["scopes"])
	}
	if f.redeemBody["one_shot_token"] != "aa11" {
		t.Errorf("redeem body = %v", f.redeemBody)
	}
	if strings.Contains(errOut.String(), "device-secret") {
		t.Error("the device token went to stderr")
	}
}

func TestMCPCodeErrors(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "secret detail", http.StatusForbidden)
	}))
	defer ts.Close()
	err := mcpCode(ts.URL, "t", "n", false, &bytes.Buffer{}, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "HTTP 403") || strings.Contains(err.Error(), "secret detail") {
		t.Errorf("err = %v", err)
	}
	if err := mcpCode("http://127.0.0.1:1", "t", "n", false, &bytes.Buffer{}, &bytes.Buffer{}); err == nil ||
		!strings.Contains(err.Error(), "not reachable") {
		t.Errorf("unreachable daemon: %v", err)
	}
}
