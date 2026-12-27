package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

// omp took the conversation to another folder: the changes, the @ mentions and
// the mode chosen for it are looked for there; the folders added to it stay.
func TestWhatATabHasFollowsItsConversation(t *testing.T) {
	ws, state := t.TempDir(), t.TempDir()
	from, to, added := filepath.Join(ws, "from"), filepath.Join(ws, "to"), filepath.Join(ws, "added")
	repoIn(t, from, "main")
	repoIn(t, to, "wt/one")
	writeIn(t, from, "only-from.txt", "x\n")
	writeIn(t, to, "only-to.txt", "x\n")
	writeIn(t, added, "extra.txt", "x\n")
	s := openIn(t, from)
	s.state.path = filepath.Join(state, "state.json")
	file := session(t, state, "a.jsonl")
	s.tabs["tab"].Close()
	tab := startIn(t, s, from, file)
	if err := s.IndexDirs("tab", []string{added, to}); err != nil {
		t.Fatal(err)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	s.state.setSessionApproval(file, "write")
	// A repository listed in the folder left is no longer one of the tab's.
	old := s.nested.begin()
	s.nested.set("tab", old, map[string]string{"sub": filepath.Join(from, "sub")})

	if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": "/move " + to}); err != nil {
		t.Fatal(err)
	}
	moved := filepath.Join(to, "a.jsonl")
	for deadline := time.Now().Add(10 * time.Second); s.state.sessionApproval(moved) == ""; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("the mode chosen stayed: %v", savedApprovals(t, s.state.path))
		}
	}
	if got := savedApprovals(t, s.state.path); len(got) != 1 || got[moved] != "write" {
		t.Errorf("state.json: %v", got)
	}

	list, err := s.Changes("tab", nil)
	if err != nil || list.Branch != "wt/one" || realPath(list.Root) != realPath(to) {
		t.Errorf("changes of %s on %s, %v", list.Root, list.Branch, err)
	}
	s.nested.set("tab", old, map[string]string{"sub": filepath.Join(from, "sub")})
	if root, ok := s.nested.root("tab", "sub"); ok {
		t.Errorf("a read begun before the move lists %s", root)
	}
	has := func(query string) bool {
		found, err := s.MentionCandidates("tab", query)
		if err != nil {
			t.Fatal(err)
		}
		return len(found) > 0
	}
	if has("only-from") || !has("only-to") || !has("extra") {
		t.Errorf("@: from %t, to %t, added %t", has("only-from"), has("only-to"), has("extra"))
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	var roots []string
	for _, ix := range s.indexes["tab"] {
		roots = append(roots, ix.Root())
	}
	if len(roots) != 2 || roots[0] != to || roots[1] != added {
		t.Errorf("folders %q", roots)
	}
}
