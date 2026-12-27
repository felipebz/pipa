package main

import (
	"context"
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/changes"
	"github.com/felipebz/pipa/internal/fileindex"
)

func gitIn(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	// Not the user's own config: it may sign commits, which asks for a key.
	cmd.Env = append(os.Environ(), "GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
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

	s := openIn(t, ws)
	list, err := s.Changes("tab", nil)
	if err != nil {
		t.Fatal(err)
	}
	repos := list.Repos
	if len(repos) != 2 {
		t.Fatalf("repos %+v", repos)
	}
	if r := repos[0]; r.Dir != "atlas" || r.Branch != "main" || len(r.Files) != 1 || r.Files[0].Path != "AGENTS.md" {
		t.Errorf("outer %+v", r)
	}
	if r := repos[1]; r.Dir != "atlas/readers/xfmb" || r.Branch != "dev" || len(r.Files) != 1 || r.Files[0].Path != "src/A.kt" {
		t.Errorf("inner %+v", r)
	}
	if _, ok := s.nested.root("tab", "atlas/readers/xfmb"); !ok {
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
	s := openIn(t, dir)
	s.state.path = filepath.Join(t.TempDir(), "state.json")

	list, err := s.Changes("tab", nil)
	if err != nil || !slices.Equal(list.Untrusted, []string{"core.fsmonitor=./hook"}) {
		t.Fatalf("untrusted %q, %v", list.Untrusted, err)
	}
	if err := s.TrustRepo("tab", "", []string{"core.fsmonitor=./other"}); err == nil {
		t.Fatal("trusted commands the user was not shown")
	}
	if err := s.TrustRepo("tab", "", list.Untrusted); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.Changes("tab", nil); list.Untrusted != nil {
		t.Fatalf("still untrusted once trusted: %q", list.Untrusted)
	}
	gitIn(t, dir, "config", "core.fsmonitor", "./other")
	if list, _ := s.Changes("tab", nil); !slices.Equal(list.Untrusted, []string{"core.fsmonitor=./other"}) {
		t.Fatalf("a changed command was trusted: %q", list.Untrusted)
	}
}

// repoIn makes a repository with one committed file, changed since, on branch.
func repoIn(t *testing.T, dir, branch string) {
	t.Helper()
	writeIn(t, dir, "src/a.txt", "one\n")
	gitIn(t, dir, "init", "-q", "-b", branch)
	// Files keep their line endings whatever the machine's git says.
	gitIn(t, dir, "config", "core.autocrlf", "false")
	gitIn(t, dir, "add", "-A")
	gitIn(t, dir, "commit", "-q", "-m", "base")
	writeIn(t, dir, "src/a.txt", "two\n")
}

// openIn is a service with a tab, "tab", open in cwd.
func openIn(t *testing.T, cwd string) *OmpService {
	t.Helper()
	s := &OmpService{state: &persisted{}, tabs: map[string]*agent.Tab{}, indexes: map[string][]*fileindex.Index{"tab": {fileindex.New(cwd)}}}
	startIn(t, s, cwd, filepath.Join(t.TempDir(), "session.jsonl"))
	return s
}

// startIn starts the omp of the tab "tab" in cwd, on session (TestMain).
func startIn(t *testing.T, s *OmpService, cwd, session string) *agent.Tab {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	tab, err := agent.Start(context.Background(), agent.Options{ID: "tab", Cwd: cwd, Executable: exe, Env: []string{"PIPA_FAKE_OMP=" + session}}, eventSink{s: s})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	s.mu.Lock()
	s.tabs["tab"] = tab
	s.mu.Unlock()
	return tab
}

// listed sums up a list: "." for the tab's own repository, then each other's
// key, one outside the tab's folder as + and its folder from ws, with its
// branch and files.
func listed(t *testing.T, ws string, list ChangeList) []string {
	t.Helper()
	paths := func(files []changes.File) string {
		var p []string
		for _, f := range files {
			p = append(p, f.Path)
		}
		return strings.Join(p, ",")
	}
	out := []string{}
	if list.Repo {
		out = append(out, strings.TrimSpace(". "+list.Branch+" "+paths(list.Files)))
	}
	for _, r := range list.Repos {
		key := r.Dir
		if r.Outside {
			rel, err := filepath.Rel(realPath(ws), filepath.FromSlash(r.Dir))
			if err != nil || filepath.ToSlash(r.Root) != r.Dir {
				t.Errorf("an outside repository is not known by its root: %+v", r)
			}
			key = "+" + filepath.ToSlash(rel)
		}
		out = append(out, strings.TrimSpace(key+" "+r.Branch+" "+paths(r.Files)+r.Error))
	}
	return out
}

// The folders added to a conversation bring their repositories, found as the
// tab's are, each listed once whatever folders lead to it.
func TestChangesListsTheRepositoriesOfAddedFolders(t *testing.T) {
	ws := t.TempDir()
	at := func(name string) string { return filepath.Join(ws, filepath.FromSlash(name)) }
	repoIn(t, at("app"), "main")
	repoIn(t, at("lib"), "dev")
	repoIn(t, at("many/x"), "x")
	repoIn(t, at("many/deep/y"), "y")
	// Clean but for a repository of its own inside it.
	repoIn(t, at("outer"), "main")
	gitIn(t, at("outer"), "checkout", "-q", "--", ".")
	repoIn(t, at("outer/inner"), "in")
	writeIn(t, at("plain"), "notes.txt", "x\n")
	if err := os.Symlink(at("lib"), at("link")); err != nil {
		t.Skip(err)
	}

	const app, lib = ". main src/a.txt", "+lib dev src/a.txt"
	for _, c := range []struct {
		name string
		cwd  string
		dirs []string
		want []string
	}{
		{"none", "app", nil, []string{app}},
		{"a repository's top", "app", []string{"lib"}, []string{app, lib}},
		{"a folder inside one", "app", []string{"lib/src"}, []string{app, lib}},
		{"a folder of several", "app", []string{"many"}, []string{app, "+many/deep/y y src/a.txt", "+many/x x src/a.txt"}},
		{"no git", "app", []string{"plain"}, []string{app}},
		{"the tab's own repository", "app", []string{"app/src"}, []string{app}},
		{"the same one twice, once through a link", "app", []string{"lib/src", "link", "lib"}, []string{app, lib}},
		{"one also under another added folder", "app", []string{"many/x", "many"}, []string{app, "+many/x x src/a.txt", "+many/deep/y y src/a.txt"}},
		{"gone since", "app", []string{"nowhere", "lib"}, []string{app, lib}},
		{"one holding another, as the tab's own would list it", "app", []string{"outer"}, []string{app, "+outer main inner"}},
		{"one holding another that is added too", "app", []string{"outer", "outer/inner"}, []string{app, "+outer main", "+outer/inner in src/a.txt"}},
		{"one holding the tab's", "outer/inner", []string{"outer"}, []string{". in src/a.txt", "+outer main"}},
		{"one inside the tab's", "outer", []string{"outer/inner"}, []string{". main", "+outer/inner in src/a.txt"}},
		{"a tab without git", "plain", []string{"lib"}, []string{lib}},
		{"one the tab's folder already has", "many", []string{"many/x", "lib"}, []string{"deep/y y src/a.txt", "x x src/a.txt", lib}},
	} {
		var dirs []string
		for _, d := range c.dirs {
			dirs = append(dirs, at(d))
		}
		list, err := openIn(t, at(c.cwd)).Changes("tab", dirs)
		if err != nil {
			t.Errorf("%s: %v", c.name, err)
		} else if got := listed(t, ws, list); !slices.Equal(got, c.want) {
			t.Errorf("%s:\n got %q\nwant %q", c.name, got, c.want)
		}
	}

	list, err := openIn(t, at("app")).Changes("tab", []string{at("link")})
	if want := map[string]string{filepath.ToSlash(at("link")): filepath.ToSlash(realPath(at("lib")))}; err != nil || !maps.Equal(list.Links, want) {
		t.Errorf("where a link leads: %v, %v", list.Links, err)
	}
	if runtime.GOOS != "windows" {
		// Written as a folder on another machine: never looked at, though here it is there.
		if list, err := openIn(t, at("app")).Changes("tab", []string{"/" + at("lib")}); err != nil || len(list.Repos) != 0 {
			t.Errorf("a network folder was read: %+v, %v", list.Repos, err)
		}
	}
}

// A repository out of the tab's folder is read, copied and undone by its key,
// and only while the last Changes listed it.
func TestARepositoryOfAnAddedFolder(t *testing.T) {
	ws := t.TempDir()
	app, lib := filepath.Join(ws, "app"), filepath.Join(ws, "my lib")
	repoIn(t, app, "main")
	repoIn(t, lib, "dev")
	writeIn(t, lib, "new file.txt", "new\n")
	key := filepath.ToSlash(realPath(lib))
	s := openIn(t, app)

	if _, err := s.FileDiff("tab", key, "src/a.txt"); err == nil {
		t.Fatal("a repository no Changes listed was read")
	}
	list, err := s.Changes("tab", []string{lib})
	if err != nil || len(list.Repos) != 1 {
		t.Fatalf("%+v, %v", list, err)
	}
	d, err := s.FileDiff("tab", key, "src/a.txt")
	if err != nil || !strings.Contains(d.Text, "+two") {
		t.Fatalf("diff %+v, %v", d, err)
	}

	// Its patch applies at its root, on a clean copy of it.
	patch, err := s.patch("tab", []RepoFiles{{Repo: key, Paths: []string{"new file.txt", "src/a.txt"}}})
	if err != nil {
		t.Fatal(err)
	}
	copied := filepath.Join(ws, "copy")
	gitIn(t, ws, "clone", "-q", "-c", "core.autocrlf=false", lib, copied)
	writeIn(t, ws, "lib.patch", patch)
	gitIn(t, copied, "apply", filepath.Join(ws, "lib.patch"))
	for name, want := range map[string]string{"src/a.txt": "two\n", "new file.txt": "new\n"} {
		if b, err := os.ReadFile(filepath.Join(copied, filepath.FromSlash(name))); err != nil || string(b) != want {
			t.Errorf("%s after the patch: %q, %v", name, b, err)
		}
	}
	// Beside the tab's own files no folder would take both.
	if _, err := s.patch("tab", []RepoFiles{{Paths: []string{"src/a.txt"}}, {Repo: key, Paths: []string{"src/a.txt"}}}); err == nil {
		t.Error("a patch of two folders apart was made")
	}

	r, err := s.repo("tab", key)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.Revert(context.Background(), "src/a.txt", d.Print, func(string) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(lib, "src", "a.txt")); string(b) != "one\n" {
		t.Errorf("after the revert: %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(app, "src", "a.txt")); string(b) != "two\n" {
		t.Errorf("the tab's own file was touched: %q", b)
	}

	// The folder removed, the repository is refused again.
	if _, err := s.Changes("tab", nil); err != nil {
		t.Fatal(err)
	}
	if _, err := s.FileDiff("tab", key, "new file.txt"); err == nil {
		t.Error("a repository of a removed folder was read")
	}
}

// A repository of an added folder whose config runs a command asks for trust by its key.
func TestTrustARepositoryOfAnAddedFolder(t *testing.T) {
	ws := t.TempDir()
	app, lib := filepath.Join(ws, "app"), filepath.Join(ws, "lib")
	repoIn(t, app, "main")
	repoIn(t, lib, "dev")
	gitIn(t, lib, "config", "core.fsmonitor", "./hook")
	s := openIn(t, app)
	s.state.path = filepath.Join(ws, "state.json")
	list, err := s.Changes("tab", []string{lib})
	if err != nil || len(list.Repos) != 1 || !slices.Equal(list.Repos[0].Untrusted, []string{"core.fsmonitor=./hook"}) || list.Untrusted != nil {
		t.Fatalf("%+v, %v", list, err)
	}
	if err := s.TrustRepo("tab", list.Repos[0].Dir, list.Repos[0].Untrusted); err != nil {
		t.Fatal(err)
	}
	if list, _ := s.Changes("tab", []string{lib}); list.Repos[0].Untrusted != nil {
		t.Errorf("still untrusted once trusted: %q", list.Repos[0].Untrusted)
	}
}

// A read that started earlier and ends later does not take the place of what a later one listed.
func TestALateReadKeepsTheLaterList(t *testing.T) {
	var n nestedRepos
	early, late := n.begin(), n.begin()
	n.set("tab", late, map[string]string{"/lib": "/lib"})
	n.set("tab", early, nil)
	if _, ok := n.root("tab", "/lib"); !ok {
		t.Error("the earlier read took its place")
	}
}
