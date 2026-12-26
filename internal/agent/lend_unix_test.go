//go:build unix

package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

const lentToken = "pipa-T0KEN"

// lendingSSH is fakeSSH with a tunnel: message is what ssh says of it, before
// the command runs.
func lendingSSH(t *testing.T, message string) (ssh, args string) {
	t.Helper()
	args = filepath.Join(t.TempDir(), "args")
	return script(t, filepath.Join(t.TempDir(), "ssh"), `echo "$*" > '`+args+`'; echo '`+message+`' >&2; exec '`+fakeSSH(t)+`' "$@"`), args
}

func lendingTab(t *testing.T, ssh, plan string, env ...string) (*Tab, string, error) {
	t.Helper()
	dir := t.TempDir()
	t.Setenv("TMPDIR", t.TempDir())
	opts := Options{ID: "tab-1", Host: "box", Cwd: "/", Executable: ssh, RecordDir: filepath.Join(dir, "rec"),
		Gateway: &Gateway{Port: 99, Token: lentToken, Providers: []string{"a"}},
		Env:     append([]string{"PIPA_FAKE_OMP=" + plan, "PIPA_FAKE_OMP_DIR=" + dir, "TMPDIR=" + os.Getenv("TMPDIR"), "XDG_RUNTIME_DIR=/nowhere"}, env...)}
	tab, err := Start(context.Background(), opts, newTestSink())
	if err == nil {
		t.Cleanup(tab.Close)
	}
	return tab, dir, err
}

var lentFilesRe = regexp.MustCompile(`"-e" "([^"]*)/lend\.ts" "--config" "([^"]*)/config\.yml"`)

func TestLendingToAHost(t *testing.T) {
	ssh, args := lendingSSH(t, "Allocated port 4321 for remote forward to 127.0.0.1:99")
	tab, dir, err := lendingTab(t, ssh, "ok")
	if err != nil {
		t.Fatal(err)
	}
	launched, _ := os.ReadFile(filepath.Join(dir, "profile-1"))
	m := lentFilesRe.FindStringSubmatch(string(launched))
	if m == nil || m[1] != m[2] {
		t.Fatalf("omp's arguments: %s", launched)
	}
	folder := m[1]
	if st, err := os.Stat(folder); err != nil || st.Mode().Perm() != 0o700 {
		t.Errorf("its folder: %v, %v", st, err)
	}
	secret, err := os.ReadFile(filepath.Join(folder, "gateway.json"))
	if err != nil {
		t.Fatal(err)
	}
	if st, _ := os.Stat(filepath.Join(folder, "gateway.json")); st.Mode().Perm() != 0o600 {
		t.Errorf("others can read the token: %v", st.Mode())
	}
	var g struct {
		Port      int
		Token     string
		Providers []string
	}
	if json.Unmarshal(secret, &g) != nil || g.Port != 4321 || g.Token != lentToken || len(g.Providers) != 1 {
		t.Errorf("given %s", secret)
	}
	if ext, _ := os.ReadFile(filepath.Join(folder, "lend.ts")); string(ext) != lendExtension {
		t.Error("the extension did not arrive whole")
	}
	// The host's accounts are off, but for the providers lent, beside what it had off.
	var config map[string]any
	b, _ := os.ReadFile(filepath.Join(folder, "config.yml"))
	if err := json.Unmarshal(b, &config); err != nil || !reflect.DeepEqual(config, map[string]any{
		"enabledModels":     []any{},
		"disabledProviders": []any{"ollama", map[string]any{"path": "/x", "providers": []any{"z"}}, "b"},
	}) {
		t.Errorf("config %s, %v", b, err)
	}
	// What follows the files is omp's.
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Error(err)
	}

	tab.Close()
	if _, err := os.Stat(folder); err == nil {
		t.Error("the files are left")
	}
	asked, _ := os.ReadFile(args)
	if !strings.Contains(string(asked), "-R 127.0.0.1:0:127.0.0.1:99") || !strings.Contains(string(asked), "ControlPath=none") {
		t.Errorf("ssh's arguments: %s", asked)
	}
	recorded, _ := filepath.Glob(filepath.Join(dir, "rec", "*"))
	for _, f := range append(recorded, args, filepath.Join(dir, "profile-1")) {
		if b, err := os.ReadFile(f); err != nil || strings.Contains(string(b), lentToken) {
			t.Errorf("%s has the token (%v)", f, err)
		}
	}
}

func TestLendingRefused(t *testing.T) {
	for _, c := range []struct{ kind, tunnel, words, detail string }{
		{HostNoTunnel, "Warning: remote port forwarding failed for listen port 0", "", "Warning: remote port forwarding failed for listen port 0"},
		{HostExposed, "Allocated port 4321 for remote forward to 127.0.0.1:99", "pipa: the tunnel is open to other machines", ""},
		{HostAccounts, "Allocated port 4321 for remote forward to 127.0.0.1:99", "pipa: the gateway cannot be used: Error: it answered 401", "the gateway cannot be used: Error: it answered 401"},
		{HostNoAccounts, "Allocated port 4321 for remote forward to 127.0.0.1:99", "No default model selected.", "No default model selected."},
		{HostFailed, "Allocated port 4321 for remote forward to 127.0.0.1:99", "error: token " + lentToken, "error: token …"},
	} {
		ssh, _ := lendingSSH(t, c.tunnel)
		_, dir, err := lendingTab(t, ssh, "dead", "PIPA_FAKE_LAST_WORDS="+c.words)
		if hostKind(err) != c.kind || !strings.HasSuffix(err.Error(), "): "+c.detail) {
			t.Errorf("%s: %v", c.kind, err)
		}
		if _, err := os.Stat(filepath.Join(dir, "launch-1")); (err == nil) != (c.kind != HostNoTunnel) {
			t.Errorf("%s: omp ran: %v", c.kind, err == nil)
		}
		if left, _ := filepath.Glob(filepath.Join(os.Getenv("TMPDIR"), "*")); len(left) != 0 {
			t.Errorf("%s: left %v", c.kind, left)
		}
	}
}

// Without the host's own list, its accounts could not be told from those lent.
func TestLendingNeedsTheHostsProviders(t *testing.T) {
	g := &Gateway{Providers: []string{"a"}}
	if _, err := g.config(" {}"); hostKind(err) != HostFailed {
		t.Errorf("%v", err)
	}
	b, err := g.config(`"provider":"a""provider": "web""provider":"local" `)
	if err != nil || string(b) != `{"disabledProviders":[],"enabledModels":[]}` {
		t.Errorf("%s, %v", b, err)
	}
}

// omp gets the conversation of the tab, not the one it starts with.
func TestLendingTabStartsAgainOnItsSession(t *testing.T) {
	ssh, _ := lendingSSH(t, "Allocated port 4321 for remote forward to 127.0.0.1:99")
	const session = "/nowhere/here/a.jsonl"
	tab, dir, err := lendingTab(t, ssh, "ok", "PIPA_FAKE_SESSION=/nowhere/here/new.jsonl", `PIPA_FAKE_MODEL={"provider":"a","id":"one"}`)
	if err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "set_model-1")); !strings.Contains(string(b), `"modelId":"one"`) {
		t.Errorf("the model is not given again: %s", b)
	}
	if _, err := tab.Call(context.Background(), "switch_session", map[string]any{"sessionPath": session}); err != nil {
		t.Fatal(err)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	sink := tab.sink.(*testSink)
	if err := tab.Reload(); err != nil {
		t.Fatal(err)
	}
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	if b, _ := os.ReadFile(filepath.Join(dir, "switch-2")); string(b) != session {
		t.Errorf("went on with %q", b)
	}
}
