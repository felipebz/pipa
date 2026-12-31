package main

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/fileindex"
)

// The folders added to a conversation are listed for its mentions while they
// are part of it, one on another machine never.
func TestIndexDirs(t *testing.T) {
	ws := t.TempDir()
	app, lib := filepath.Join(ws, "app"), filepath.Join(ws, "my lib")
	writeIn(t, app, "main.go", "")
	writeIn(t, lib, "main.go", "")
	s := &OmpService{tabs: localTabs(), indexes: map[string][]*fileindex.Index{"tab": {fileindex.New(app)}}}
	roots := func() []string {
		var out []string
		for _, ix := range s.indexes["tab"] {
			out = append(out, ix.Root())
		}
		return out
	}
	found := func() []fileindex.Match {
		got, err := s.MentionCandidates("tab", "main")
		if err != nil {
			t.Fatal(err)
		}
		return got
	}

	s.IndexDirs("tab", []string{lib, `\\host\share`, "//host/share"})
	if got := roots(); !slices.Equal(got, []string{app, lib}) {
		t.Errorf("listed %q", got)
	}
	if got, want := found(), []fileindex.Match{{Path: "main.go"}, {Root: filepath.ToSlash(lib), Path: "main.go"}}; !slices.Equal(got, want) {
		t.Errorf("found %+v", got)
	}
	// One that stays keeps its listing.
	kept := s.indexes["tab"][1]
	s.IndexDirs("tab", []string{ws, lib})
	if got := roots(); !slices.Equal(got, []string{app, ws, lib}) || s.indexes["tab"][2] != kept {
		t.Errorf("listed %q", got)
	}
	s.IndexDirs("tab", nil)
	if got := found(); !slices.Equal(got, []fileindex.Match{{Path: "main.go"}}) {
		t.Errorf("found once removed: %+v", got)
	}
	// Of a tab closed meanwhile, nothing is kept.
	s.tabs["tab"] = nil // it has no omp to end
	s.CloseTab("tab")
	if err := s.IndexDirs("tab", []string{lib}); err == nil {
		t.Error("a closed tab was listed")
	}
	if len(s.indexes) != 0 {
		t.Errorf("a closed tab has %d listings", len(s.indexes))
	}
}

// A conversation opened again right after its tab closed waits for the omp of
// that tab to end, or the new one would find it in use.
func TestOpenWaitsForTheTabBeingClosed(t *testing.T) {
	dir := t.TempDir()
	file := session(t, dir, "a.jsonl")
	s := hostService(t, file)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	tab, err := agent.Start(context.Background(), agent.Options{ID: "t", Cwd: dir, Executable: exe}, eventSink{s: s})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	ended := make(chan struct{})
	s.ending = map[*agent.Tab]chan struct{}{tab: ended}
	defer tab.Close()
	waited := func(ctx context.Context, file string) <-chan struct{} {
		done := make(chan struct{})
		go func() { s.waitEnding(ctx, file); close(done) }()
		return done
	}
	// Another folder's conversation does not wait, nor does one given up.
	<-waited(context.Background(), filepath.Join(t.TempDir(), "b.jsonl"))
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	<-waited(ctx, file)
	done := waited(context.Background(), file)
	select {
	case <-done:
		t.Fatal("it did not wait")
	case <-time.After(50 * time.Millisecond):
	}
	close(ended)
	<-done
}
