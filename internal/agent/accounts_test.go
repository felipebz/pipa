package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// loginUI collects a login's requests and answers its input with code.
type loginUI struct {
	t        *testing.T
	code     string
	requests chan map[string]any
	acc      *Accounts
}

func startAccounts(t *testing.T, profile, code string, env ...string) (*Accounts, *loginUI, string) {
	t.Helper()
	opts, dir := fakeOptions(t, env...)
	opts.Profile = profile
	ui := &loginUI{t: t, code: code, requests: make(chan map[string]any, 16)}
	acc, err := StartAccounts(context.Background(), opts, func(raw json.RawMessage) {
		var req map[string]any
		if err := json.Unmarshal(raw, &req); err != nil {
			t.Errorf("request %s: %v", raw, err)
			return
		}
		ui.requests <- req
		if req["method"] == "input" && ui.code != "" {
			if err := ui.acc.Respond(map[string]any{"id": req["id"], "value": ui.code}); err != nil {
				t.Errorf("respond: %v", err)
			}
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	ui.acc = acc
	t.Cleanup(acc.Close)
	return acc, ui, dir
}

func (u *loginUI) methods() []string {
	var out []string
	for {
		select {
		case req := <-u.requests:
			out = append(out, fmt.Sprint(req["method"]))
		default:
			return out
		}
	}
}

func provider(t *testing.T, acc *Accounts, id string) LoginProvider {
	t.Helper()
	providers, err := acc.Providers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range providers {
		if p.ID == id {
			return p
		}
	}
	t.Fatalf("no provider %s in %+v", id, providers)
	return LoginProvider{}
}

func TestAccountsLogInAndOutInTheirProfile(t *testing.T) {
	acc, ui, dir := startAccounts(t, "work", "code-123")
	// Its own process, with no session to save, in the profile asked for.
	if got := launchedProfile(t, dir, 1); got != fmt.Sprintf("true %q %q", "work", []string{"--mode", "rpc", "--no-session", "--no-ui"}) {
		t.Errorf("fake omp saw %s", got)
	}
	if p := provider(t, acc, "alpha"); p.Authenticated || !p.Available || p.Name != "Alpha" {
		t.Errorf("alpha before login: %+v", p)
	}
	if p := provider(t, acc, "gamma"); p.Available {
		t.Errorf("gamma: %+v", p)
	}

	if err := acc.Login(context.Background(), "alpha"); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(ui.methods(), " "); got != "open_url notify input" {
		t.Errorf("login requests: %s", got)
	}
	if p := provider(t, acc, "alpha"); !p.Authenticated {
		t.Errorf("alpha after login: %+v", p)
	}
	accounts, err := acc.Accounts(context.Background(), "alpha")
	if err != nil || len(accounts) != 1 || accounts[0].Label != "user1@example.test" || accounts[0].Type != "oauth" || !accounts[0].Active {
		t.Fatalf("accounts %+v, %v", accounts, err)
	}

	res, err := acc.Logout(context.Background(), "alpha", accounts[0].CredentialID)
	if err != nil || res.RemainingSource != "" {
		t.Fatalf("logout: %+v, %v", res, err)
	}
	if p := provider(t, acc, "alpha"); p.Authenticated {
		t.Errorf("alpha after logout: %+v", p)
	}
	if _, err := acc.Logout(context.Background(), "alpha", accounts[0].CredentialID); err == nil || err.Error() != "Credential 1 is not stored for alpha" {
		t.Errorf("second logout: %v", err)
	}
}

func TestAccountsLogoutSaysWhatStillAuthenticates(t *testing.T) {
	acc, _, _ := startAccounts(t, "", "code-123", "PIPA_FAKE_ALPHA_KEY=1")
	if err := acc.Login(context.Background(), "alpha"); err != nil {
		t.Fatal(err)
	}
	res, err := acc.Logout(context.Background(), "alpha", 1)
	if err != nil || res.RemainingSource != "ALPHA_API_KEY" {
		t.Errorf("logout: %+v, %v", res, err)
	}
}

func TestAccountsLoginFailuresKeepOmpsMessage(t *testing.T) {
	acc, ui, _ := startAccounts(t, "", "wrong")
	err := acc.Login(context.Background(), "beta")
	want := "Provider 'beta' requires secret input, which is not supported in RPC mode. Use the terminal UI to log in."
	if err == nil || err.Error() != want {
		t.Errorf("secret input: %v", err)
	}
	if got := ui.methods(); len(got) != 0 {
		t.Errorf("requests before the refusal: %v", got)
	}
	if err := acc.Login(context.Background(), "alpha"); err == nil || err.Error() != "Invalid authorization code" {
		t.Errorf("wrong code: %v", err)
	}
	// The process still serves after a failed login.
	if p := provider(t, acc, "alpha"); p.Authenticated {
		t.Errorf("alpha: %+v", p)
	}
}

// After a login elsewhere, a tab's omp starts again on its session, with
// the approval mode it had, to read the profile's credentials.
func TestTabReloadKeepsItsSessionAndMode(t *testing.T) {
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	opts, dir := fakeOptions(t)
	opts.ID, opts.Cwd, opts.Resume, opts.ApprovalMode = "tab-1", dir, session, "write"
	sink := newTestSink()
	tab, err := Start(context.Background(), opts, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	if err := tab.Reload(); err != nil {
		t.Fatal(err)
	}
	if e := sink.next(t, "restarting"); e.reason != "" {
		t.Fatalf("restarting: %+v", e)
	}
	if e := sink.next(t, "restarted"); e.newSession {
		t.Fatalf("restarted: %+v", e)
	}
	if got, want := launchedProfile(t, dir, 2), rpcArgs("--approval-mode", "write"); !strings.HasSuffix(got, want) {
		t.Errorf("reload: %s, want %s", got, want)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "switch-2")); err != nil || string(b) != session {
		t.Fatalf("reload did not reopen the session: %q %v", b, err)
	}
}

func TestAccountsCloseCancelsALogin(t *testing.T) {
	acc, ui, _ := startAccounts(t, "", "")
	done := make(chan error, 1)
	go func() { done <- acc.Login(context.Background(), "alpha") }()
	deadline := time.After(10 * time.Second)
	for waiting := true; waiting; {
		select {
		case req := <-ui.requests:
			waiting = req["method"] != "input"
		case <-deadline:
			t.Fatal("no input request")
		}
	}
	acc.Close()
	select {
	case err := <-done:
		if err == nil {
			t.Error("the login succeeded")
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the login still waits")
	}
	if acc.Alive() {
		t.Error("the process is alive")
	}
}
