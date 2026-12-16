package agent

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func writeFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSubagentMessages(t *testing.T) {
	root := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", root)
	session := filepath.Join(root, "sessions", "-work-proj", "2026-01-01T00-00-00-000Z_abc.jsonl")
	writeFile(t, session, `{"type":"session","id":"abc"}`+"\n")
	writeFile(t, filepath.Join(root, "sessions", "-work-proj", "2026-01-01T00-00-00-000Z_abc", "MapRoutes.jsonl"),
		`{"type":"session","version":3,"id":"sub","cwd":"/work/proj"}
{"type":"model_change","model":"fake/fake-model"}
{"type":"message","id":"1","message":{"role":"user","content":[{"type":"text","text":"List the routes."}]}}
{"type":"message","id":"2","message":{"role":"assistant","content":[{"type":"text","text":"Done."}],"stopReason":"stop"}}
{"type":"message","id":"3","message":{"role":"assis`)

	msgs, err := SubagentMessages(session, "MapRoutes")
	if err != nil {
		t.Fatal(err)
	}
	if len(msgs) != 2 || string(msgs[0]) != `{"role":"user","content":[{"type":"text","text":"List the routes."}]}` {
		t.Fatalf("unexpected messages %s", msgs)
	}

	msgs, err = SubagentMessages(session, "Unknown")
	if err != nil || len(msgs) != 0 || msgs == nil {
		t.Fatalf("missing transcript: want an empty list, got %s %v", msgs, err)
	}
}

func TestSubagentMessagesStaysInSessionFolder(t *testing.T) {
	root := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", root)
	session := filepath.Join(root, "sessions", "abc.jsonl")
	writeFile(t, session, "")
	writeFile(t, filepath.Join(root, "sessions", "secret.jsonl"), `{"type":"message","message":{"role":"user","content":"x"}}`+"\n")
	writeFile(t, filepath.Join(root, "sessions", "abc", "nested", "x.jsonl"), "")

	for _, id := range []string{"", ".", "..", "../secret", `..\secret`, "nested/x", `nested\x`, "/etc/passwd", `C:\secret`, "C:secret"} {
		if _, err := SubagentMessages(session, id); err == nil {
			t.Errorf("id %q: want an error", id)
		}
	}
	for _, s := range []string{"relative/abc.jsonl", filepath.Join(root, "sessions", "abc.txt")} {
		if _, err := SubagentMessages(s, "MapRoutes"); err == nil {
			t.Errorf("session %q: want an error", s)
		}
	}
}

func TestSubagentMessagesRejectsSymlinkOut(t *testing.T) {
	root := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", root)
	session := filepath.Join(root, "sessions", "abc.jsonl")
	writeFile(t, session, "")
	outside := filepath.Join(root, "outside.jsonl")
	writeFile(t, outside, `{"type":"message","message":{"role":"user","content":"x"}}`+"\n")
	if err := os.MkdirAll(filepath.Join(root, "sessions", "abc"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(root, "sessions", "abc", "Evil.jsonl")); err != nil {
		if runtime.GOOS == "windows" {
			t.Skip("creating symlinks needs developer mode on Windows:", err)
		}
		t.Fatal(err)
	}
	if _, err := SubagentMessages(session, "Evil"); err == nil {
		t.Fatal("a symlink out of the session folder must be refused")
	}
}
