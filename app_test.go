package main

import (
	"path/filepath"
	"slices"
	"testing"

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
