package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func session(t *testing.T, dir, name string) string {
	t.Helper()
	f := filepath.Join(dir, name)
	if err := os.WriteFile(f, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	return f
}

func savedApprovals(t *testing.T, path string) map[string]string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var p struct {
		SessionApprovals map[string]string `json:"sessionApprovals"`
	}
	if err := json.Unmarshal(b, &p); err != nil {
		t.Fatal(err)
	}
	return p.SessionApprovals
}

func TestChosenApprovalStaysWithItsConversationUntilBackToTheProfile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "state.json")
	p := &persisted{path: path}
	a := session(t, dir, "a.jsonl")
	b := session(t, dir, "b.jsonl")

	p.setSessionApproval(a, "write")
	if got := p.sessionApproval(a); got != "write" {
		t.Fatalf("a: %q", got)
	}
	// Another conversation, never chosen for: its profile's.
	if got := p.sessionApproval(b); got != "" {
		t.Fatalf("b: %q", got)
	}
	if got := savedApprovals(t, path); got[a] != "write" || len(got) != 1 {
		t.Fatalf("state.json: %v", got)
	}
	// Back to the profile's mode: the entry goes.
	p.setSessionApproval(a, "")
	if got := p.sessionApproval(a); got != "" {
		t.Fatalf("a after going back: %q", got)
	}
	if got := savedApprovals(t, path); len(got) != 0 {
		t.Fatalf("state.json keeps %v", got)
	}
}

func TestApprovalOfAGoneConversationGoes(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "state.json")
	p := &persisted{path: path}
	a := session(t, dir, "a.jsonl")
	b := session(t, dir, "b.jsonl")
	p.setSessionApproval(a, "yolo")
	p.setSessionApproval(b, "write")

	// Deleted outside pipa: the next look finds nothing and drops the entry.
	_ = os.Remove(a)
	if got := p.sessionApproval(a); got != "" {
		t.Fatalf("gone a: %q", got)
	}
	if got := savedApprovals(t, path); len(got) != 1 || got[b] != "write" {
		t.Fatalf("state.json: %v", got)
	}

	// At the next start, entries of files gone meanwhile are dropped too.
	_ = os.Remove(b)
	// Point the user config directory at dir on every OS: XDG_CONFIG_HOME on Linux,
	// HOME on macOS, AppData on Windows.
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("HOME", dir)
	t.Setenv("AppData", dir)
	cfg, err := os.UserConfigDir()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(cfg, "pipa"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(path, filepath.Join(cfg, "pipa", "state.json")); err != nil {
		t.Fatal(err)
	}
	loaded := loadPersisted()
	if len(loaded.SessionApprovals) != 0 {
		t.Fatalf("after a start: %v", loaded.SessionApprovals)
	}
	if got := savedApprovals(t, loaded.path); len(got) != 0 {
		t.Fatalf("state.json after a start: %v", got)
	}
}

func TestAChosenApprovalFollowsItsConversationsFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "state.json")
	p := &persisted{path: path}
	a, b, plain := session(t, dir, "a.jsonl"), session(t, dir, "b.jsonl"), session(t, dir, "plain.jsonl")
	p.setSessionApproval(a, "write")
	p.setSessionApproval(b, "yolo")
	moved := filepath.Join(dir, "wt", "a.jsonl")
	p.moveSessionApproval(a, moved)
	// One that follows its profile's still does.
	p.moveSessionApproval(plain, filepath.Join(dir, "wt", "plain.jsonl"))
	p.moveSessionApproval("ssh://box/s/c.jsonl", "ssh://box/wt/c.jsonl")
	if got := savedApprovals(t, path); len(got) != 2 || got[moved] != "write" || got[b] != "yolo" {
		t.Fatalf("state.json: %v", got)
	}
}

func TestDeletingAConversationDropsItsApproval(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("PI_CODING_AGENT_DIR", filepath.Join(home, ".omp", "agent"))
	dir := filepath.Join(home, ".omp", "agent", "sessions", "-proj")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	s := &OmpService{state: &persisted{path: filepath.Join(home, "state.json")}}
	a := session(t, dir, "a.jsonl")
	s.state.setSessionApproval(a, "write")
	if err := s.DeleteSessions([]string{a}, true); err != nil {
		t.Fatal(err)
	}
	if len(s.state.SessionApprovals) != 0 {
		t.Fatalf("left: %v", s.state.SessionApprovals)
	}
}
