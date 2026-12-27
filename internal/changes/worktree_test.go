package changes

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func gitOut(t *testing.T, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("git %v: %v", args, err)
	}
	return strings.TrimSpace(string(out))
}

// linked makes a repository and a worktree of it, on the branch "wt/one" with
// a commit of its own, in a folder of that name.
func linked(t *testing.T, name string) (main, dir string) {
	t.Helper()
	ws, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	main, dir = filepath.Join(ws, "main"), filepath.Join(ws, name)
	write(t, main, "a.txt", "one\n")
	write(t, main, ".gitignore", "*.log\nnode_modules/\n.env\n")
	gitT(t, main, "init", "-q", "-b", "trunk")
	gitT(t, main, "config", "core.autocrlf", "false")
	gitT(t, main, "add", "-A")
	gitT(t, main, "commit", "-q", "-m", "base")
	gitT(t, main, "worktree", "add", "-q", "-b", "wt/one", dir)
	write(t, dir, "b.txt", "two\n")
	gitT(t, dir, "add", "-A")
	gitT(t, dir, "commit", "-q", "-m", "work")
	return main, dir
}

func readTree(t *testing.T, dir string) (*Repo, Worktree) {
	t.Helper()
	r, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	w, err := r.Worktree(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return r, w
}

// The branch and its commits stay; the folder goes, whatever its name, seen from a folder inside.
func TestRemoveAWorktree(t *testing.T) {
	t.Parallel()
	name := `w t's "q" ação`
	if runtime.GOOS == "windows" {
		name = `w t's ação`
	}
	main, dir := linked(t, name)
	write(t, dir, "sub/c.txt", "3\n")
	gitT(t, dir, "add", "-A")
	gitT(t, dir, "commit", "-q", "-m", "more")
	head := gitOut(t, dir, "rev-parse", "HEAD")
	r, w := readTree(t, filepath.Join(dir, "sub"))
	if !sameFile(w.Root, dir) || !sameFile(w.Main, main) || w.Branch != "wt/one" || w.Head != head || w.Blocked() || w.Ignored.Count != 0 {
		t.Fatalf("%+v", w)
	}
	if _, err := r.Remove(context.Background(), w); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(dir); !os.IsNotExist(err) {
		t.Errorf("the folder stays: %v", err)
	}
	if got := gitOut(t, main, "rev-parse", "wt/one"); got != head {
		t.Errorf("the branch is at %s, want %s", got, head)
	}
	if got := gitOut(t, main, "worktree", "list", "--porcelain"); strings.Count(got, "worktree ") != 1 {
		t.Errorf("git still lists it:\n%s", got)
	}
}

func TestWhatKeepsAWorktree(t *testing.T) {
	t.Parallel()
	for _, c := range []struct {
		name string
		do   func(t *testing.T, main, dir string)
		want func(w Worktree) bool
		// git itself lets it go: only pipa keeps it.
		unseen bool
	}{
		{"a change", func(t *testing.T, _, dir string) { write(t, dir, "a.txt", "changed\n") }, func(w Worktree) bool { return slices.Equal(w.Changed.First, []string{"a.txt"}) }, false},
		{"a new file", func(t *testing.T, _, dir string) { write(t, dir, "new/n.txt", "1\n") }, func(w Worktree) bool { return slices.Equal(w.Changed.First, []string{"new/"}) }, false},
		{"a staged file", func(t *testing.T, _, dir string) {
			write(t, dir, "s.txt", "1\n")
			gitT(t, dir, "add", "s.txt")
		}, func(w Worktree) bool { return w.Changed.Count == 1 }, false},
		{"a change git was told not to look at", func(t *testing.T, _, dir string) {
			gitT(t, dir, "update-index", "--skip-worktree", "a.txt")
			gitT(t, dir, "update-index", "--assume-unchanged", "b.txt")
			write(t, dir, "a.txt", "mine\n")
			write(t, dir, "b.txt", "mine\n")
		}, func(w Worktree) bool {
			return w.Changed.Count == 0 && slices.Equal(w.Hidden.First, []string{"a.txt", "b.txt"})
		}, true},
		{"a detached HEAD", func(t *testing.T, _, dir string) { gitT(t, dir, "checkout", "-q", "--detach") }, func(w Worktree) bool { return w.Detached && w.Branch == "" }, true},
		{"a lock", func(t *testing.T, main, dir string) {
			gitT(t, main, "worktree", "lock", "--reason", "on the \"usb\"\ndisk", dir)
		}, func(w Worktree) bool { return w.Locked && w.LockReason == "on the \"usb\"\ndisk" }, false},
		{"another worktree inside", func(t *testing.T, main, dir string) {
			gitT(t, main, "worktree", "add", "-q", "-b", "inner", filepath.Join(dir, "node_modules", "in"))
		}, func(w Worktree) bool { return len(w.Inner) == 1 && w.Changed.Count == 0 }, true},
		{"a submodule", func(t *testing.T, main, dir string) {
			gitT(t, dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", main, "m")
			gitT(t, dir, "commit", "-q", "-m", "sub")
		}, func(w Worktree) bool { return w.Submodules && w.Changed.Count == 0 }, false},
	} {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			main, dir := linked(t, "wt")
			_, before := readTree(t, dir)
			c.do(t, main, dir)
			r, w := readTree(t, dir)
			if !c.want(w) || !w.Blocked() || w.Print == before.Print {
				t.Fatalf("blocked %t, same print %t: %+v", w.Blocked(), w.Print == before.Print, w)
			}
			if c.unseen {
				return
			}
			if listed, err := r.Remove(context.Background(), w); err == nil || !listed {
				t.Errorf("listed %t, %v", listed, err)
			}
			if _, err := os.Stat(filepath.Join(dir, "b.txt")); err != nil {
				t.Error(err)
			}
		})
	}
}

// Marked for git not to look at, and as committed: nothing to lose. As in a
// sparse checkout, where they are not on disk.
func TestMarkedFilesAsCommittedKeepNothing(t *testing.T) {
	t.Parallel()
	_, dir := linked(t, "wt")
	gitT(t, dir, "update-index", "--skip-worktree", "a.txt")
	gitT(t, dir, "update-index", "--skip-worktree", "b.txt")
	if err := os.Remove(filepath.Join(dir, "b.txt")); err != nil {
		t.Fatal(err)
	}
	if _, w := readTree(t, dir); w.Blocked() {
		t.Errorf("%+v", w)
	}
}

func TestIgnoredFilesAreToldByFolder(t *testing.T) {
	t.Parallel()
	_, dir := linked(t, "wt")
	write(t, dir, ".env", "K=1\n")
	write(t, dir, "node_modules/x/index.js", "1\n")
	write(t, dir, "node_modules/y/index.js", "1\n")
	for _, n := range []string{"1", "2", "3", "4", "5", "6"} {
		write(t, dir, n+".log", "x")
	}
	_, w := readTree(t, dir)
	if w.Blocked() || w.Ignored.Count != 8 || !slices.Equal(w.Ignored.First, []string{".env", "1.log", "2.log", "3.log", "4.log", "5.log"}) {
		t.Fatalf("%+v", w)
	}
	// What is inside a folder already told is no news; another entry is.
	write(t, dir, "node_modules/z/index.js", "1\n")
	if _, again := readTree(t, dir); again.Print != w.Print {
		t.Error("another print for a file in a folder that was told")
	}
	write(t, dir, "z.log", "x")
	if _, again := readTree(t, dir); again.Print == w.Print {
		t.Error("the same print with one more ignored file")
	}
}

func TestOnlyALinkedWorktreeHasAMain(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	main, dir := linked(t, "wt")
	ws := filepath.Dir(main)
	super := filepath.Join(ws, "super")
	write(t, super, "s.txt", "1\n")
	gitT(t, super, "init", "-q")
	gitT(t, super, "-c", "protocol.file.allow=always", "submodule", "add", "-q", main, "m")
	gitT(t, super, "add", "-A")
	gitT(t, super, "commit", "-q", "-m", "s")
	gitT(t, filepath.Join(super, "m"), "worktree", "add", "-q", "-b", "of-sub", filepath.Join(ws, "of-sub"))
	gitT(t, ws, "clone", "-q", "--bare", main, "bare")
	gitT(t, filepath.Join(ws, "bare"), "worktree", "add", "-q", "-b", "of-bare", filepath.Join(ws, "of-bare"))
	// A repository named as omp's worktrees are is none.
	lookalike := filepath.Join(ws, ".omp", "wt", "x-1234567")
	write(t, lookalike, "a", "1\n")
	gitT(t, lookalike, "init", "-q")
	for d, want := range map[string]string{
		dir:                          main,
		main:                         "",
		filepath.Join(super, "m"):    "",
		filepath.Join(ws, "of-sub"):  filepath.Join(super, "m"),
		filepath.Join(ws, "of-bare"): "",
		lookalike:                    "",
	} {
		r, err := Open(ctx, d)
		if err != nil {
			t.Fatal(err)
		}
		got, err := r.Main(ctx)
		if err != nil || got != want {
			t.Errorf("%s: main %q, %v; want %q", d, got, err, want)
		}
		if _, err := r.Worktree(ctx); (want == "") != errors.Is(err, ErrNotLinked) {
			t.Errorf("%s: %v", d, err)
		}
	}
}

// Neither looking nor removing runs what the repository's config names, nor
// what the worktree's own does.
func TestAWorktreesConfigRunsNothing(t *testing.T) {
	t.Parallel()
	main, dir := linked(t, "wt")
	marks := t.TempDir()
	mark := func(name string) string {
		return "echo ran >> '" + filepath.ToSlash(filepath.Join(marks, name)) + "'; "
	}
	write(t, dir, ".gitattributes", "*.txt filter=f\n")
	gitT(t, dir, "add", "-A")
	gitT(t, dir, "commit", "-q", "-m", "attributes")
	gitT(t, main, "config", "extensions.worktreeConfig", "true")
	gitT(t, main, "config", "filter.f.clean", mark("clean")+"cat")
	gitT(t, dir, "config", "--worktree", "core.fsmonitor", mark("fsmonitor")+"printf ''")
	// New times have git read the files again.
	old := time.Now().Add(-time.Hour)
	for _, f := range []string{"a.txt", "b.txt"} {
		if err := os.Chtimes(filepath.Join(dir, f), old, old); err != nil {
			t.Fatal(err)
		}
	}
	r, w := readTree(t, dir)
	if len(r.Commands) != 2 || w.Blocked() {
		t.Fatalf("commands %q, %+v", r.Commands, w)
	}
	if _, err := r.Remove(context.Background(), w); err != nil {
		t.Fatal(err)
	}
	if got := ran(t, marks); len(got) != 0 {
		t.Errorf("ran %q", got)
	}
}
