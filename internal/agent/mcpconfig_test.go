package agent

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
)

const mcpFile = `{
  "$schema": "https://example.com/mcp-schema.json",
  "mcpServers": {
    "alpha": {
      "type": "stdio",
      "command": "alpha-cmd",
      "args": ["--flag", "a b"],
      "timeout": 30000,
      "x-unknown": {"keep": [1, 2.50, null]}
    },
    "beta": {
      "type": "http",
      "url": "https://example.com/mcp?a=<b>&c",
      "headers": {
        "Authorization": "Bearer t0ken"
      }
    }
  },
  "other": true
}
`

func mcpJSON(t *testing.T, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "mcp.json")
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	return p
}

func readFile(t *testing.T, p string) string {
	t.Helper()
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestWritingEnvTouchesOnlyThatField(t *testing.T) {
	p := mcpJSON(t, mcpFile)
	err := WriteMcpPairs(p, "alpha", "env", []McpPair{{"API_KEY", "MY_KEY_VAR"}, {"TOKEN", "!pass show svc"}, {"MODE", "a<b>&\"q\""}}, false)
	if err != nil {
		t.Fatal(err)
	}
	got := readFile(t, p)
	// Everything that was there stays, in its place, with its values as written; the env is new, after the fields that were there.
	want := strings.Replace(mcpFile, `"x-unknown": {"keep": [1, 2.50, null]}`, `"x-unknown": {"keep": [1, 2.50, null]},
      "env": {"API_KEY": "MY_KEY_VAR", "TOKEN": "!pass show svc", "MODE": "a<b>&\"q\""}`, 1)
	if compactWS(got) != compactWS(want) {
		t.Fatalf("got\n%s\nwant\n%s", got, want)
	}
	pairs, err := ReadMcpPairs(p, "alpha", "env")
	if err != nil || !slices.Equal(pairs, []McpPair{{"API_KEY", "MY_KEY_VAR"}, {"TOKEN", "!pass show svc"}, {"MODE", `a<b>&"q"`}}) {
		t.Fatalf("read back %v, %v", pairs, err)
	}
	if strings.Contains(got, `\u003c`) {
		t.Fatalf("a value was HTML-escaped:\n%s", got)
	}
}

func compactWS(s string) string { return strings.Join(strings.Fields(s), "") }

func TestOtherServersAndTheRestOfTheFileAreUntouched(t *testing.T) {
	p := mcpJSON(t, mcpFile)
	if err := WriteMcpPairs(p, "alpha", "env", []McpPair{{"A", "B"}}, false); err != nil {
		t.Fatal(err)
	}
	beta, err := ReadMcpPairs(p, "beta", "headers")
	if err != nil || !slices.Equal(beta, []McpPair{{"Authorization", "Bearer t0ken"}}) {
		t.Fatalf("beta %v, %v", beta, err)
	}
	got := compactWS(readFile(t, p))
	for _, frag := range []string{`"$schema":"https://example.com/mcp-schema.json"`, `"args":["--flag","ab"]`, `"x-unknown":{"keep":[1,2.50,null]}`, `"other":true`} {
		if !strings.Contains(got, frag) {
			t.Errorf("lost %s in %s", frag, got)
		}
	}
}

func TestMergeKeepsWhatIsThere(t *testing.T) {
	p := mcpJSON(t, mcpFile)
	if err := WriteMcpPairs(p, "beta", "headers", []McpPair{{"X-Team", "TEAM_VAR"}}, true); err != nil {
		t.Fatal(err)
	}
	got, _ := ReadMcpPairs(p, "beta", "headers")
	if !slices.Equal(got, []McpPair{{"Authorization", "Bearer t0ken"}, {"X-Team", "TEAM_VAR"}}) {
		t.Fatalf("got %v", got)
	}
	// Nothing to add changes nothing, not even the file.
	before := readFile(t, p)
	if err := WriteMcpPairs(p, "beta", "headers", nil, true); err != nil || readFile(t, p) != before {
		t.Fatalf("an empty merge wrote: %v", err)
	}
}

func TestReplacingWithNoPairsRemovesTheKey(t *testing.T) {
	p := mcpJSON(t, mcpFile)
	if err := WriteMcpPairs(p, "beta", "headers", nil, false); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, p); strings.Contains(got, "headers") || strings.Contains(got, "Authorization") {
		t.Fatalf("the field stayed:\n%s", got)
	}
	if got, err := ReadMcpPairs(p, "beta", "headers"); err != nil || len(got) != 0 {
		t.Fatalf("read %v, %v", got, err)
	}
	// Still valid, with the rest.
	if _, err := ReadMcpPairs(p, "alpha", "env"); err != nil {
		t.Fatal(err)
	}
}

func TestTheFileIsTheUsersOnly(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows has no such modes")
	}
	p := mcpJSON(t, mcpFile)
	if err := WriteMcpPairs(p, "alpha", "env", []McpPair{{"A", "B"}}, false); err != nil {
		t.Fatal(err)
	}
	st, _ := os.Stat(p)
	if st.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", st.Mode().Perm())
	}
	left, _ := filepath.Glob(filepath.Join(filepath.Dir(p), ".mcp-*"))
	if len(left) != 0 {
		t.Fatalf("temporary files left: %v", left)
	}
}

func TestRefusals(t *testing.T) {
	p := mcpJSON(t, mcpFile)
	before := readFile(t, p)
	for _, c := range []struct {
		name, field string
		pairs       []McpPair
		want        string
	}{
		{"ghost", "env", []McpPair{{"A", "B"}}, `server "ghost" is not in`},
		{"alpha", "args", []McpPair{{"A", "B"}}, `unknown field`},
		{"alpha", "env", []McpPair{{"", "B"}}, `name is empty`},
		{"alpha", "env", []McpPair{{"A", "1"}, {"A", "2"}}, `given twice`},
	} {
		err := WriteMcpPairs(p, c.name, c.field, c.pairs, false)
		if err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s/%s: %v, want %q", c.name, c.field, err, c.want)
		}
	}
	if readFile(t, p) != before {
		t.Fatal("a refused write changed the file")
	}
	bad := mcpJSON(t, `{"mcpServers": {"alpha": {`)
	if err := WriteMcpPairs(bad, "alpha", "env", nil, false); err == nil || !strings.Contains(err.Error(), "not valid JSON") {
		t.Fatalf("invalid JSON: %v", err)
	}
	if readFile(t, bad) != `{"mcpServers": {"alpha": {` {
		t.Fatal("an invalid file was rewritten")
	}
	if _, err := ReadMcpPairs(filepath.Join(t.TempDir(), "none.json"), "a", "env"); err == nil || !strings.Contains(err.Error(), "does not exist") {
		t.Fatalf("missing file: %v", err)
	}
	noServers := mcpJSON(t, `{"other": 1}`)
	if err := WriteMcpPairs(noServers, "alpha", "env", nil, false); err == nil {
		t.Fatal("a file with no servers has no server to change")
	}
	notObject := mcpJSON(t, `{"mcpServers": {"alpha": {"env": ["x"]}}}`)
	if _, err := ReadMcpPairs(notObject, "alpha", "env"); err == nil {
		t.Fatal("an env that is not an object")
	}
}

func TestConfigPathByScope(t *testing.T) {
	tab := &Tab{Cwd: filepath.Join("work", "proj")}
	if got, err := tab.McpConfigPath(t.Context(), "project"); err != nil || got != filepath.Join("work", "proj", ".omp", "mcp.json") {
		t.Fatalf("project: %q, %v", got, err)
	}
	if _, err := tab.McpConfigPath(t.Context(), "elsewhere"); err == nil {
		t.Fatal("an unknown scope")
	}
}

const oauthFile = `{
  "$schema": "https://example.com/mcp-schema.json",
  "mcpServers": {
    "stdio-one": {"type": "stdio", "command": "x"},
    "web": {
      "type": "http",
      "url": "https://example.com/mcp",
      "auth": {"type": "oauth", "credentialId": "cred-1", "clientId": "stored-id"},
      "headers": {"Authorization": "Bearer t0ken"},
      "oauth": {"clientId": "old-id", "x-extra": [1, 2]}
    },
    "bare": {"type": "sse", "url": "https://example.com/sse"}
  }
}
`

func TestWritingOAuthTouchesOnlyThatBlock(t *testing.T) {
	p := mcpJSON(t, oauthFile)
	err := WriteMcpOAuth(p, "web", McpOAuth{ClientID: " new-id ", ClientSecret: "fake-secret", Scope: "read write", RedirectURI: "http://localhost:8765/callback", CallbackPort: 8765, Prompt: "consent"})
	if err != nil {
		t.Fatal(err)
	}
	want := strings.Replace(oauthFile, `"oauth": {"clientId": "old-id", "x-extra": [1, 2]}`,
		`"oauth": {"clientId": "new-id", "x-extra": [1, 2], "clientSecret": "fake-secret", "scope": "read write", "redirectUri": "http://localhost:8765/callback", "callbackPort": 8765, "prompt": "consent"}`, 1)
	if got := readFile(t, p); compactWS(got) != compactWS(want) {
		t.Fatalf("got\n%s\nwant\n%s", got, want)
	}
	o, err := ReadMcpOAuth(p, "web")
	if err != nil || o != (McpOAuth{ClientID: "new-id", ClientSecret: "fake-secret", Scope: "read write", RedirectURI: "http://localhost:8765/callback", CallbackPort: 8765, Prompt: "consent"}) {
		t.Fatalf("read back %+v, %v", o, err)
	}
	st, _ := os.Stat(p)
	if runtime.GOOS != "windows" && st.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", st.Mode().Perm())
	}
}

func TestTheAuthBlockIsNeverTouched(t *testing.T) {
	p := mcpJSON(t, oauthFile)
	for _, o := range []McpOAuth{{ClientID: "a"}, {}} {
		if err := WriteMcpOAuth(p, "web", o); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(compactWS(readFile(t, p)), `"auth":{"type":"oauth","credentialId":"cred-1","clientId":"stored-id"}`) {
			t.Fatalf("auth changed:\n%s", readFile(t, p))
		}
	}
	// And the headers beside it.
	if got, _ := ReadMcpPairs(p, "web", "headers"); !slices.Equal(got, []McpPair{{"Authorization", "Bearer t0ken"}}) {
		t.Fatalf("headers %v", got)
	}
}

func TestEmptyFieldsAreNotWrittenAndNoFieldsRemovesTheKey(t *testing.T) {
	p := mcpJSON(t, oauthFile)
	if err := WriteMcpOAuth(p, "bare", McpOAuth{ClientID: "id-only", Scope: "  "}); err != nil {
		t.Fatal(err)
	}
	if got := compactWS(readFile(t, p)); !strings.Contains(got, `"bare":{"type":"sse","url":"https://example.com/sse","oauth":{"clientId":"id-only"}}`) {
		t.Fatalf("got %s", got)
	}
	// The block holds a field pipa does not know: clearing the known ones leaves it, so omp's file is not cut down.
	if err := WriteMcpOAuth(p, "web", McpOAuth{}); err != nil {
		t.Fatal(err)
	}
	if got := compactWS(readFile(t, p)); !strings.Contains(got, `"oauth":{"x-extra":[1,2]}`) {
		t.Fatalf("got %s", got)
	}
	if err := WriteMcpOAuth(p, "bare", McpOAuth{}); err != nil {
		t.Fatal(err)
	}
	if got := readFile(t, p); strings.Contains(got, `"id-only"`) || strings.Contains(compactWS(got), `"bare":{"type":"sse","url":"https://example.com/sse","oauth"`) {
		t.Fatalf("the key stayed:\n%s", got)
	}
	if o, err := ReadMcpOAuth(p, "bare"); err != nil || o != (McpOAuth{}) {
		t.Fatalf("read %+v, %v", o, err)
	}
}

func TestOAuthRefusals(t *testing.T) {
	p := mcpJSON(t, oauthFile)
	before := readFile(t, p)
	for _, c := range []struct {
		name string
		o    McpOAuth
		want string
	}{
		{"ghost", McpOAuth{ClientID: "a"}, `server "ghost" is not in`},
		{"stdio-one", McpOAuth{ClientID: "a"}, "not an http or sse server"},
		{"web", McpOAuth{ClientID: "a", CallbackPort: 70000}, "from 1 to 65535"},
		{"web", McpOAuth{ClientID: "a", CallbackPort: -1}, "from 1 to 65535"},
		{"web", McpOAuth{ClientSecret: "s"}, "needs a client ID"},
		{"web", McpOAuth{ClientID: "a", RedirectURI: "ftp://example.com/cb"}, "http or https"},
		{"web", McpOAuth{ClientID: "a", RedirectURI: "not a url"}, "not a URL"},
		{"web", McpOAuth{ClientID: "a", RedirectURI: "https://localhost/callback"}, "needs a callback port"},
		{"web", McpOAuth{ClientID: "a", RedirectURI: "https://127.0.0.1:8443/callback", CallbackPort: 8443}, "cannot share"},
		{"web", McpOAuth{ClientID: "a", RedirectURI: "https://localhost/callback", CallbackPort: 443}, "cannot share"},
	} {
		if err := WriteMcpOAuth(p, c.name, c.o); err == nil || !strings.Contains(err.Error(), c.want) {
			t.Errorf("%s %+v: %v, want %q", c.name, c.o, err, c.want)
		}
	}
	if readFile(t, p) != before {
		t.Fatal("a refused write changed the file")
	}
	// The same redirects, valid.
	for _, o := range []McpOAuth{
		{ClientID: "a", RedirectURI: "https://localhost/callback", CallbackPort: 8765},
		{ClientID: "a", RedirectURI: "https://example.com/callback"},
		{ClientID: "a", RedirectURI: "http://localhost:8765/callback"},
	} {
		if err := WriteMcpOAuth(p, "web", o); err != nil {
			t.Errorf("%+v: %v", o, err)
		}
	}
	bad := mcpJSON(t, `{"mcpServers": {"web": {`)
	if err := WriteMcpOAuth(bad, "web", McpOAuth{ClientID: "a"}); err == nil || !strings.Contains(err.Error(), "not valid JSON") {
		t.Fatalf("invalid JSON: %v", err)
	}
	notObject := mcpJSON(t, `{"mcpServers": {"web": {"type": "http", "oauth": "x"}}}`)
	if _, err := ReadMcpOAuth(notObject, "web"); err == nil {
		t.Fatal("an oauth that is not an object")
	}
	wrongType := mcpJSON(t, `{"mcpServers": {"web": {"type": "http", "oauth": {"callbackPort": "80"}}}}`)
	if _, err := ReadMcpOAuth(wrongType, "web"); err == nil {
		t.Fatal("a callback port that is not a number")
	}
}
