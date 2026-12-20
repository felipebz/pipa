package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestListSessions(t *testing.T) {
	dir := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	proj := filepath.Join(dir, "sessions", "-tmp-proj")
	if err := os.MkdirAll(filepath.Join(proj, "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(name, body string) {
		if err := os.WriteFile(filepath.Join(proj, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("a.jsonl", `{"type":"title","v":1,"title":"Refatorar parser"}
{"type":"session","version":3,"id":"aaa","timestamp":"2026-12-15T00:49:18.020Z","cwd":"/tmp/proj"}
{"type":"message","message":{"role":"user","content":[{"type":"text","text":"olá\nmundo"}]}}
`)
	write("empty.jsonl", `{"type":"title","v":1,"title":""}
{"type":"session","version":3,"id":"bbb","timestamp":"2026-12-15T00:49:18.020Z","cwd":"/tmp/proj"}
`)
	write("x/sub.jsonl", `{"type":"session","id":"ccc"}`)

	got := NewSessionIndex().List(10)
	if len(got) != 1 {
		t.Fatalf("want 1 session, got %+v", got)
	}
	s := got[0]
	if s.ID != "aaa" || s.Title != "Refatorar parser" || s.Preview != "olá" || s.Cwd != "/tmp/proj" {
		t.Fatalf("unexpected summary %+v", s)
	}
}

func TestListSessionsFoldsBranches(t *testing.T) {
	dir := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	proj := filepath.Join(dir, "sessions", "-tmp-proj")
	if err := os.MkdirAll(proj, 0o755); err != nil {
		t.Fatal(err)
	}
	base := time.Now().Add(-time.Hour)
	write := func(name, header, reply string, age int) {
		p := filepath.Join(proj, name)
		body := `{"type":"title","v":1,"title":"Parser"}
` + header + `
{"type":"model_change","model":"anthropic/claude-sonnet-5-5"}
{"type":"message","message":{"role":"user","content":"oi"}}
` + reply
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		mt := base.Add(time.Duration(age) * time.Minute)
		_ = os.Chtimes(p, mt, mt)
	}
	// Escaped for JSON: Windows paths have backslashes.
	rootJSON, _ := json.Marshal(filepath.Join(proj, "root.jsonl"))
	root := string(rootJSON[1 : len(rootJSON)-1])
	write("root.jsonl", `{"type":"session","id":"r","cwd":"/tmp/proj"}`,
		`{"type":"message","message":{"role":"assistant","provider":"anthropic","model":"claude-opus-5-5","content":[]}}`, 1)
	write("retry.jsonl", `{"type":"session","id":"b","cwd":"/tmp/proj","parentSession":"`+root+`","forkTrigger":"retry","branchOf":"r"}`, "", 3)
	write("fork.jsonl", `{"type":"session","id":"f","cwd":"/tmp/proj","parentSession":"`+root+`","forkTrigger":"fork"}`, "", 2)

	got := NewSessionIndex().List(10)
	if len(got) != 2 {
		t.Fatalf("want 2 rows, got %+v", got)
	}
	if got[0].ID != "b" || got[0].Branches != 2 || got[0].Model != "anthropic/claude-sonnet-5-5" {
		t.Fatalf("unexpected family row %+v", got[0])
	}
	if len(got[0].Family) != 1 || got[0].Family[0] != filepath.Join(proj, "root.jsonl") {
		t.Fatalf("family of the row: %q", got[0].Family)
	}
	if got[1].ID != "f" || got[1].Branches != 1 || got[1].Size == 0 || got[1].Family != nil {
		t.Fatalf("unexpected fork row %+v", got[1])
	}
}

func TestListSessionsWindowsHeader(t *testing.T) {
	dir := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	proj := filepath.Join(dir, "sessions", "--C--proj--")
	if err := os.MkdirAll(proj, 0o755); err != nil {
		t.Fatal(err)
	}
	body := `{"type":"title","v":1,"title":"Hide console","source":"auto","updatedAt":"2026-12-15T11:22:56.864Z"}
{"type":"session","version":3,"id":"01a27970-1819-748a-a6a5-37f302bfea18","timestamp":"2026-12-15T11:21:59.065Z","cwd":"C:\\proj"}
{"type":"message","message":{"role":"user","content":"oi"}}
`
	if err := os.WriteFile(filepath.Join(proj, "2026-12-15T11-21-59-065Z_01a27970-1819-748a-a6a5-37f302bfea18.jsonl"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	got := NewSessionIndex().List(10)
	if len(got) != 1 || got[0].Cwd != `C:\proj` || got[0].Title != "Hide console" ||
		got[0].Started.IsZero() {
		t.Fatalf("unexpected sessions %+v", got)
	}
}

func TestListSessionsKeepsUnusualStarts(t *testing.T) {
	dir := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", dir)
	proj := filepath.Join(dir, "sessions", "-dev-zpa")
	if err := os.MkdirAll(proj, 0o755); err != nil {
		t.Fatal(err)
	}
	filler := strings.Repeat(`{"type":"custom","customType":"noise","data":{}}`+"\n", 500)
	files := map[string]string{
		// first prompt far from the top
		"late.jsonl": `{"type":"title","v":1,"title":"ZPA: Late prompt"}
{"type":"session","id":"late","cwd":"/dev/zpa"}
` + filler + `{"type":"message","message":{"role":"user","content":"oi"}}
`,
		// started with /skill:name
		"skill.jsonl": `{"type":"title","v":1,"title":""}
{"type":"session","id":"skill","cwd":"/dev/zpa"}
{"type":"custom_message","customType":"skill-prompt","content":"Revise o PR"}
`,
		// opened and never used
		"unused.jsonl": `{"type":"title","v":1,"title":""}
{"type":"session","id":"unused","cwd":"/dev/zpa"}
`,
	}
	for name, body := range files {
		if err := os.WriteFile(filepath.Join(proj, name), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got := NewSessionIndex().List(10)
	ids := map[string]SessionSummary{}
	for _, s := range got {
		ids[s.ID] = s
	}
	if len(got) != 2 || ids["late"].Preview != "oi" || ids["skill"].Preview != "Revise o PR" {
		t.Fatalf("unexpected sessions %+v", got)
	}
}

func TestSessionTitle(t *testing.T) {
	dir := t.TempDir()
	write := func(name, body string) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	head := `{"type":"title","v":1,"title":"%s"}` + "\n" + `{"type":"session","version":3,"id":"aaa","timestamp":"2026-12-15T00:49:18.020Z","cwd":"/tmp/proj"}` + "\n"
	first := `{"type":"message","message":{"role":"user","content":[{"type":"text","text":"the first prompt\nsecond line"}]}}` + "\n"
	later := `{"type":"message","message":{"role":"user","content":[{"type":"text","text":"a later one"}]}}` + "\n"

	// Without a saved title the list names it by its first message, whatever came after.
	if got := SessionTitle(write("a.jsonl", strings.Replace(head, "%s", "", 1)+first+later)); got != "the first prompt" {
		t.Fatalf("unnamed session: %q", got)
	}
	if got := SessionTitle(write("b.jsonl", strings.Replace(head, "%s", "Saved name", 1)+first)); got != "Saved name" {
		t.Fatalf("named session: %q", got)
	}
	// No file, or one nothing was said in: no name.
	if got := SessionTitle(filepath.Join(dir, "missing.jsonl")); got != "" {
		t.Fatalf("missing file: %q", got)
	}
	if got := SessionTitle(write("c.jsonl", strings.Replace(head, "%s", "", 1))); got != "" {
		t.Fatalf("empty session: %q", got)
	}
}
