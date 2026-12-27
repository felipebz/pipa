package main

import (
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
)

// worktreeTab is a tab, "tab", in a subfolder of a clean worktree of a
// repository, on a conversation of that file name.
func worktreeTab(t *testing.T, file string) (s *OmpService, main, dir string) {
	t.Helper()
	ownHome(t)
	return tabInWorktree(t, file)
}

func ownHome(t *testing.T) {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("PI_CODING_AGENT_DIR", filepath.Join(home, "agent"))
}

// tabInWorktree is worktreeTab for tests in parallel, under one that has a home of its own.
func tabInWorktree(t *testing.T, file string) (s *OmpService, main, dir string) {
	t.Helper()
	ws := realPath(t.TempDir())
	main, dir = filepath.Join(ws, "main"), filepath.Join(ws, "w t")
	repoIn(t, main, "trunk")
	writeIn(t, main, ".gitignore", "*.log\n")
	gitIn(t, main, "add", "-A")
	gitIn(t, main, "commit", "-q", "-m", "more")
	gitIn(t, main, "worktree", "add", "-q", "-b", "one", dir)
	s = openIn(t, main)
	s.tabs["tab"].Close()
	startIn(t, s, filepath.Join(dir, "src"), session(t, t.TempDir(), file))
	s.sessions = agent.NewSessionIndex()
	return s, main, dir
}

func there(p string) bool {
	_, err := os.Lstat(p)
	return err == nil
}

func TestRemoveWorktreeTakesTheConversationHomeFirst(t *testing.T) {
	// omp tells of the move with a message, but for a conversation without any.
	ownHome(t)
	for _, file := range []string{"a.jsonl", "empty.jsonl"} {
		t.Run(file, func(t *testing.T) {
			t.Parallel()
			s, main, dir := tabInWorktree(t, file)
			list, err := s.Changes("tab", nil)
			if err != nil || !samePath(list.Main, main) {
				t.Fatalf("main %q, %v", list.Main, err)
			}
			state, err := s.Worktree("tab", nil)
			if err != nil || state.blocked() {
				t.Fatalf("%+v, %v", state, err)
			}
			got, err := s.RemoveWorktree("tab", state.Tree.Print, nil)
			if err != nil || got.State != nil || got.Error != "" || got.Left != "" || !samePath(got.Cwd, main) {
				t.Fatalf("%+v, %v", got, err)
			}
			if there(dir) || !samePath(s.tabs["tab"].Cwd(), main) || filepath.Dir(s.tabs["tab"].SessionFile()) != main {
				t.Errorf("folder there: %t, tab in %s on %s", there(dir), s.tabs["tab"].Cwd(), s.tabs["tab"].SessionFile())
			}
			gitIn(t, main, "rev-parse", "--verify", "one")
			if list, err := s.Changes("tab", nil); err != nil || list.Main != "" || list.Branch != "trunk" {
				t.Errorf("then main %q, branch %s, %v", list.Main, list.Branch, err)
			}
		})
	}
}

// What changed since the user looked, and what keeps the worktree, stops it
// before anything is done.
func TestRemoveWorktreeOnlyAsShown(t *testing.T) {
	ownHome(t)
	for name, do := range map[string]func(t *testing.T, s *OmpService, dir string){
		"an ignored file": func(t *testing.T, _ *OmpService, dir string) { writeIn(t, dir, "new.log", "x") },
		"a change":        func(t *testing.T, _ *OmpService, dir string) { writeIn(t, dir, "src/a.txt", "x") },
		"a commit": func(t *testing.T, _ *OmpService, dir string) {
			gitIn(t, dir, "commit", "-q", "--allow-empty", "-m", "x")
		},
		"another tab in a subfolder": func(t *testing.T, s *OmpService, dir string) {
			first := s.tabs["tab"]
			startIn(t, s, filepath.Join(dir, "src"), session(t, t.TempDir(), "b.jsonl"))
			s.tabs["other"], s.tabs["tab"] = s.tabs["tab"], first
		},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			s, _, dir := tabInWorktree(t, "a.jsonl")
			state, err := s.Worktree("tab", nil)
			if err != nil {
				t.Fatal(err)
			}
			do(t, s, dir)
			got, err := s.RemoveWorktree("tab", state.Tree.Print, nil)
			if err != nil || got.State == nil || got.Cwd != "" {
				t.Fatalf("%+v, %v", got, err)
			}
			if !there(filepath.Join(dir, "src", "a.txt")) || !samePath(s.tabs["tab"].Cwd(), filepath.Join(dir, "src")) {
				t.Errorf("something was done: the tab is in %s", s.tabs["tab"].Cwd())
			}
			if name == "an ignored file" && !slices.Equal(got.State.Tree.Ignored.First, []string{"new.log"}) {
				t.Errorf("not told: %+v", got.State.Tree.Ignored)
			}
			// Shown again, only what keeps it still does.
			again, err := s.RemoveWorktree("tab", got.State.Tree.Print, nil)
			if err != nil || (again.State != nil) != got.State.blocked() {
				t.Errorf("then %+v, %v", again, err)
			}
		})
	}
}

func TestTabsAndConversationsOfAWorktree(t *testing.T) {
	s, main, dir := worktreeTab(t, "a.jsonl")
	sessions := filepath.Join(os.Getenv("PI_CODING_AGENT_DIR"), "sessions", "x")
	for name, cwd := range map[string]string{"1": dir, "2": filepath.Join(dir, "src"), "3": main} {
		writeIn(t, sessions, name+".jsonl", `{"type":"session","id":"`+name+`","cwd":"`+filepath.ToSlash(cwd)+`"}`+"\n"+`{"type":"message","id":"m","message":{"role":"user","content":"hi"}}`+"\n")
	}
	waiting := []WaitingTab{{"saved-0", filepath.Join(dir, "src")}, {"saved-1", main}, {"saved-2", dir}, {"saved-3", dir + "-other"}}
	if runtime.GOOS != "windows" {
		link := filepath.Join(t.TempDir(), "link")
		if err := os.Symlink(dir, link); err != nil {
			t.Fatal(err)
		}
		waiting = append(waiting, WaitingTab{"linked", link})
	}
	state, err := s.Worktree("tab", waiting)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"saved-0", "saved-2"}
	if runtime.GOOS != "windows" {
		want = append(want, "linked")
	}
	if !slices.Equal(state.Tabs, want) || !state.blocked() || state.Conversations != 2 {
		t.Errorf("tabs %q, %d conversations", state.Tabs, state.Conversations)
	}
}

// A tab that sleeps is as much there as the others, and stays asleep for what
// only asks about it.
func TestATabThatSleepsKeepsItsWorktreeAndConversation(t *testing.T) {
	s, _, dir := worktreeTab(t, "a.jsonl")
	sessions := filepath.Join(os.Getenv("PI_CODING_AGENT_DIR"), "sessions", "x")
	writeIn(t, sessions, "b.jsonl", "{}\n")
	file := filepath.Join(sessions, "b.jsonl")
	here := s.tabs["tab"]
	other := startIn(t, s, dir, file)
	s.tabs["other"], s.tabs["tab"] = other, here
	if _, err := s.Call("other", "get_state", nil); err != nil {
		t.Fatal(err)
	}
	if slept, err := s.SleepTab("other"); !slept || err != nil {
		t.Fatalf("it did not sleep: %v", err)
	}
	if state, err := s.Worktree("tab", nil); err != nil || !slices.Equal(state.Tabs, []string{other.ID}) || !state.blocked() {
		t.Errorf("%+v, %v", state, err)
	}
	if err := s.DeleteSessions([]string{file}, false); err == nil || !there(file) {
		t.Errorf("its conversation was deleted: %v", err)
	}
	if !other.Asleep() {
		t.Error("it woke")
	}
	if err := s.WakeTab("other"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Call("other", "get_state", nil); err != nil {
		t.Errorf("awake: %v", err)
	}
}

// The folders of the conversations are compared as they are written: one that
// leads to the worktree through a link would count if the disk were looked at.
func TestTheFoldersOfConversationsAreNotLookedAt(t *testing.T) {
	s, _, dir := worktreeTab(t, "a.jsonl")
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(dir, link); err != nil {
		t.Skip("no links here:", err)
	}
	sessions := filepath.Join(os.Getenv("PI_CODING_AGENT_DIR"), "sessions", "x")
	for name, cwd := range map[string]string{"1": link, "2": filepath.Join(link, "src"), "3": dir} {
		writeIn(t, sessions, name+".jsonl", `{"type":"session","id":"`+name+`","cwd":"`+filepath.ToSlash(cwd)+`"}`+"\n"+`{"type":"message","id":"m","message":{"role":"user","content":"hi"}}`+"\n")
	}
	state, err := s.Worktree("tab", []WaitingTab{{"linked", link}})
	if err != nil {
		t.Fatal(err)
	}
	// A tab does keep the worktree, through a link too.
	if state.Conversations != 1 || !slices.Equal(state.Tabs, []string{"linked"}) {
		t.Errorf("%d conversations, tabs %q", state.Conversations, state.Tabs)
	}
}

func TestUnderPath(t *testing.T) {
	root := filepath.FromSlash("/w/One")
	for p, want := range map[string]bool{
		"/w/One": true, "/w/One/": true, "/w/One/sub/x": true, "/w/One/../One/sub": true,
		"/w/One-other": false, "/w": false, "/w/One/../two": false, "": false,
		"/w/one/sub": runtime.GOOS == "windows",
	} {
		if got := underPath(root, filepath.FromSlash(p)); got != want {
			t.Errorf("%q: %t", p, got)
		}
	}
	if !underPath(string(filepath.Separator), filepath.FromSlash("/a")) {
		t.Error("nothing is under the root")
	}
}

func TestAConversationThatStaysKeepsItsWorktree(t *testing.T) {
	t.Setenv("PIPA_FAKE_NO_MOVE", "Move failed: it is taken")
	s, _, dir := worktreeTab(t, "a.jsonl")
	state, err := s.Worktree("tab", nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.RemoveWorktree("tab", state.Tree.Print, nil); err == nil || !strings.Contains(err.Error(), "it is taken") {
		t.Errorf("error %v", err)
	}
	if !there(filepath.Join(dir, "src", "a.txt")) || !samePath(s.tabs["tab"].Cwd(), filepath.Join(dir, "src")) {
		t.Error("something was done")
	}
}

// git cannot delete the folder: the conversation is home all the same, and
// what stayed is told.
func TestAFolderGitCannotDelete(t *testing.T) {
	if runtime.GOOS == "windows" || os.Getuid() == 0 {
		t.Skip("folder permissions do not stop it")
	}
	s, main, dir := worktreeTab(t, "a.jsonl")
	writeIn(t, dir, "keep.log", "x")
	state, err := s.Worktree("tab", nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Join(dir, "src"), 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(filepath.Join(dir, "src"), 0o755) })
	got, err := s.RemoveWorktree("tab", state.Tree.Print, nil)
	if err != nil || got.State != nil {
		t.Fatalf("%+v, %v", got, err)
	}
	if !strings.Contains(got.Error, "failed to delete") || !samePath(got.Left, dir) || got.Listed || !samePath(got.Cwd, main) || !samePath(s.tabs["tab"].Cwd(), main) {
		t.Errorf("%+v", got)
	}
}
