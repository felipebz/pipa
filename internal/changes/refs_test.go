package changes

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func refsOf(t *testing.T, dir string) Refs {
	t.Helper()
	r, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	refs, err := r.Refs(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	return refs
}

func TestRefs(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitT(t, dir, "init", "-q", "-b", "main")
	write(t, dir, "new.txt", "x\n")
	if refs := refsOf(t, dir); refs.Uncommitted+refs.Staged+len(refs.Branches)+len(refs.Commits) != 0 || refs.Base != "" {
		t.Errorf("before anything = %+v", refs)
	}
	gitT(t, dir, "add", "new.txt")
	if refs := refsOf(t, dir); refs.Uncommitted != 1 || refs.Staged != 1 || len(refs.Commits) != 0 {
		t.Errorf("staged before the first commit = %+v", refs)
	}
	commit := func(date, title string) {
		cmd := exec.Command("git", "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", title+"\n\nbody")
		cmd.Dir, cmd.Env = dir, append(cmd.Environ(), "GIT_COMMITTER_DATE="+date)
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v\n%s", err, out)
		}
	}
	commit("2026-01-01T00:00:00Z", "First: ação")
	for _, name := range []string{"a(b)", "it's", "fix#1", "100%", "wow!", "k]", "old"} {
		gitT(t, dir, "branch", name)
	}
	gitT(t, dir, "checkout", "-q", "-b", "feature/x")
	commit("2026-01-02T00:00:00Z", "Second")

	write(t, dir, "untracked.txt", "u\n")
	refs := refsOf(t, dir)
	if refs.Uncommitted != 0 || refs.Staged != 0 || refs.Base != "main" {
		t.Errorf("clean on a branch = %+v", refs)
	}
	if refs.Branches[0] != "feature/x" || !slices.Equal(slices.Sorted(slices.Values(refs.Branches)), []string{"feature/x", "main", "old"}) {
		t.Errorf("branches = %q", refs.Branches)
	}
	if len(refs.Commits) != 2 || refs.Commits[0].Title != "Second" || refs.Commits[1].Title != "First: ação" || len(refs.Commits[0].Sha) < 7 {
		t.Errorf("commits = %+v", refs.Commits)
	}

	write(t, dir, "new.txt", "y\n")
	if refs := refsOf(t, dir); refs.Uncommitted != 1 || refs.Staged != 0 {
		t.Errorf("changed = %+v", refs)
	}
	gitT(t, dir, "add", "untracked.txt")
	if refs := refsOf(t, dir); refs.Uncommitted != 2 || refs.Staged != 1 {
		t.Errorf("one of two staged = %+v", refs)
	}

	// Without a branch checked out the default one is still another.
	gitT(t, dir, "checkout", "-q", "--detach", "main")
	if refs := refsOf(t, dir); refs.Base != "main" || len(refs.Commits) != 1 {
		t.Errorf("detached = %+v", refs)
	}
	gitT(t, dir, "checkout", "-q", "main")
	if refs := refsOf(t, dir); refs.Base != "" {
		t.Errorf("base on the default branch = %q", refs.Base)
	}
	// origin says which is its default; one that is not here goes by its remote name.
	gitT(t, dir, "update-ref", "refs/remotes/origin/trunk", "HEAD")
	gitT(t, dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk")
	if refs := refsOf(t, dir); refs.Base != "origin/trunk" {
		t.Errorf("base = %q", refs.Base)
	}
	gitT(t, dir, "branch", "trunk")
	if refs := refsOf(t, dir); refs.Base != "trunk" {
		t.Errorf("base = %q", refs.Base)
	}
}

func TestTheLastCommitsOnly(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	gitT(t, dir, "init", "-q")
	for range maxCommits + 2 {
		gitT(t, dir, "commit", "-q", "--allow-empty", "-m", "c")
	}
	if n := len(refsOf(t, dir).Commits); n != maxCommits {
		t.Errorf("%d commits", n)
	}
}

// A signature's check is a program the config names too.
func TestReadingRefsRunsNothing(t *testing.T) {
	dir, marks := hostile(t)
	gpg := filepath.Join(t.TempDir(), "gpg")
	write(t, filepath.Dir(gpg), "gpg", "#!/bin/sh\necho ran >> '"+filepath.ToSlash(filepath.Join(marks, "gpg"))+"'\n")
	if err := os.Chmod(gpg, 0o755); err != nil {
		t.Fatal(err)
	}
	// Only a signed commit has a signature to check.
	head, body, _ := strings.Cut(gitOut(t, dir, "cat-file", "commit", "HEAD"), "\n\n")
	cmd := exec.Command("git", "hash-object", "-t", "commit", "-w", "--stdin")
	cmd.Dir, cmd.Stdin = dir, strings.NewReader(head+"\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n AAAA\n -----END PGP SIGNATURE-----\n\n"+body+"\n")
	signed, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	gitT(t, dir, "update-ref", "HEAD", strings.TrimSpace(string(signed)))
	gitT(t, dir, "config", "log.showSignature", "true")
	gitT(t, dir, "config", "gpg.program", gpg)
	refsOf(t, dir)
	// The user's own filter is not the repository's.
	if got := slices.DeleteFunc(ran(t, marks), func(n string) bool { return n == "mine" }); len(got) != 0 {
		t.Errorf("ran %q", got)
	}
}
