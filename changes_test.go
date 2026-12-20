package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
)

func gitIn(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func writeIn(t *testing.T, dir, name, content string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// A repository holding another one untracked: the inner one is a group of its
// own, not an entry of the outer one's.
func TestDiscoverReadsARepositoryInsideAnotherAsItsOwn(t *testing.T) {
	ws := t.TempDir()
	outer := filepath.Join(ws, "atlas")
	writeIn(t, outer, "base.txt", "a\n")
	gitIn(t, outer, "init", "-q", "-b", "main")
	gitIn(t, outer, "add", "-A")
	gitIn(t, outer, "commit", "-q", "-m", "base")
	writeIn(t, outer, "AGENTS.md", "x\n")
	inner := filepath.Join(outer, "readers", "xfmb")
	writeIn(t, inner, "src/A.kt", "y\n")
	gitIn(t, inner, "init", "-q", "-b", "dev")

	s := &OmpService{}
	repos := s.discover("tab", ws)
	if len(repos) != 2 {
		t.Fatalf("repos %+v", repos)
	}
	if r := repos[0]; r.Dir != "atlas" || r.Branch != "main" || len(r.Files) != 1 || r.Files[0].Path != "AGENTS.md" {
		t.Errorf("outer %+v", r)
	}
	if r := repos[1]; r.Dir != "atlas/readers/xfmb" || r.Branch != "dev" || len(r.Files) != 1 || r.Files[0].Path != "src/A.kt" {
		t.Errorf("inner %+v", r)
	}
	if !s.nested.has("tab", "atlas/readers/xfmb") {
		t.Error("the inner repository is not kept for the tab: its diff and revert would be refused")
	}
}

// A repository whose config runs a command is listed as untrusted until the
// user trusts what was listed; a change of those commands asks again.
func TestTrustRepoTrustsWhatWasListed(t *testing.T) {
	dir := t.TempDir()
	writeIn(t, dir, "a.txt", "a\n")
	gitIn(t, dir, "init", "-q")
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "-q", "-m", "base")
	gitIn(t, dir, "config", "core.fsmonitor", "./hook")
	s := &OmpService{state: &persisted{path: filepath.Join(t.TempDir(), "state.json")}, tabs: map[string]*agent.Tab{"tab": {Cwd: dir}}}

	list, err := s.Changes("tab")
	if err != nil || !slices.Equal(list.Untrusted, []string{"core.fsmonitor=./hook"}) {
		t.Fatalf("untrusted %q, %v", list.Untrusted, err)
	}
	if err := s.TrustRepo("tab", "", []string{"core.fsmonitor=./other"}); err == nil {
		t.Fatal("trusted commands the user was not shown")
	}
	if err := s.TrustRepo("tab", "", list.Untrusted); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.Changes("tab"); list.Untrusted != nil {
		t.Fatalf("still untrusted once trusted: %q", list.Untrusted)
	}
	gitIn(t, dir, "config", "core.fsmonitor", "./other")
	if list, _ := s.Changes("tab"); !slices.Equal(list.Untrusted, []string{"core.fsmonitor=./other"}) {
		t.Fatalf("a changed command was trusted: %q", list.Untrusted)
	}
}
