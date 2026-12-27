package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
)

// fakeFamily is an omp asked for a folder's family: it notes the question and
// answers with the line of the file PIPA_FAKE_FAMILY names for that folder.
func fakeFamily(answers string) {
	var ask struct{ Mark, Cwd string }
	_ = json.Unmarshal([]byte(os.Getenv("PIPA_FAMILY")), &ask)
	f, _ := os.OpenFile(answers+".asked", os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	fmt.Fprintln(f, os.Getenv("OMP_PROFILE")+":"+filepath.Base(ask.Cwd))
	f.Close()
	b, _ := os.ReadFile(answers)
	for line := range strings.Lines(string(b)) {
		if cwd, dirs, _ := strings.Cut(strings.TrimSpace(line), " "); cwd == ask.Cwd {
			fmt.Printf("\n%s {\"dirs\":%s}\n", ask.Mark, dirs)
		}
	}
}

// repoFolders is a service whose omp knows folder proj, its worktrees one and
// two, and other; at gives a sessions folder by its name.
func repoFolders(t *testing.T) (s *OmpService, at func(names ...string) []string, asked func() []string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	root, answers := t.TempDir(), filepath.Join(t.TempDir(), "answers")
	at = func(names ...string) []string {
		out := make([]string, len(names))
		for i, n := range names {
			out[i] = filepath.Join(root, n)
			if err := os.MkdirAll(out[i], 0o755); err != nil {
				t.Fatal(err)
			}
		}
		return out
	}
	var b strings.Builder
	for cwd, names := range map[string][]string{"proj": {"proj", "one"}, "one": {"one", "proj"}, "two": {"two", "one", "proj"}, "other": {"other"}} {
		dirs := make([]string, len(names))
		for i, n := range names {
			dirs[i] = filepath.Join(root, n)
		}
		line, _ := json.Marshal(dirs)
		fmt.Fprintf(&b, "/w/%s %s\n", cwd, line)
	}
	if err := os.WriteFile(answers, []byte(b.String()), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PIPA_FAKE_FAMILY", answers)
	t.Setenv("PIPA_OMP", exe)
	asked = func() []string {
		b, _ := os.ReadFile(answers + ".asked")
		return strings.Fields(string(b))
	}
	return &OmpService{state: &persisted{}}, at, asked
}

func TestSessionFamilyAsksOmpOnceForARepository(t *testing.T) {
	s, at, asked := repoFolders(t)
	at("proj", "one", "other")
	has := func(profile, cwd string, want ...string) {
		t.Helper()
		if got := s.SessionFamily(profile, "/w/"+cwd, at(cwd)[0]); !slices.Equal(got, at(want...)) {
			t.Errorf("%s: %q", cwd, got)
		}
	}
	asks := func(want ...string) {
		t.Helper()
		if got := asked(); !slices.Equal(got, want) {
			t.Errorf("omp was asked %q, want %q", got, want)
		}
	}
	for range 3 {
		has("", "proj", "proj", "one")
		has("", "one", "proj", "one")
		has("", "other", "other")
	}
	asks(":proj", ":other")

	// Another profile keeps its conversations elsewhere.
	has("work", "proj", "proj", "one")
	asks(":proj", ":other", "work:proj")

	// A new worktree is in no answer; the one for it serves the project, and is no news to another repository.
	has("", "two", "two", "one", "proj")
	has("", "proj", "two", "one", "proj")
	has("", "other", "other")
	asks(":proj", ":other", "work:proj", ":two")

	// Conversations somewhere new, made out of pipa: it may be a worktree. Once for each repository on show.
	at("unknown")
	for range 2 {
		has("", "other", "other")
	}
	asks(":proj", ":other", "work:proj", ":two", ":other")
}

func TestSessionFamilyThatOmpCannotTell(t *testing.T) {
	s, at, asked := repoFolders(t)
	for range 3 {
		if got := s.SessionFamily("", "/w/gone", at("gone")[0]); len(got) != 0 {
			t.Errorf("%q", got)
		}
	}
	if got := asked(); len(got) != 1 {
		t.Errorf("asked again: %q", got)
	}
	if s.SessionFamily("", "/w/proj", ""); len(asked()) != 1 {
		t.Error("asked for a tab without a sessions folder")
	}
}

func TestSearchScopeCoversTheFamily(t *testing.T) {
	at := func(cwd, dir string) bool {
		sc := SearchScope{Folder: "/w/proj", Bucket: "/s/proj", Family: []string{"/s/one"}, AnyProfile: true}
		return sc.covers(agent.SessionSummary{Cwd: cwd, File: dir + "/a.jsonl"})
	}
	if !at("/w/proj", "/s/x") || !at("/w/y", "/s/proj") || !at("/gone", "/s/one") || at("/w/other", "/s/other") {
		t.Error("the folder's and its worktrees' conversations, and no other")
	}
}
