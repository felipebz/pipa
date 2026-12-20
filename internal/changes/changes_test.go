package changes

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func gitT(t *testing.T, dir string, args ...string) {
	t.Helper()
	cmd := exec.Command("git", args...)
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func write(t *testing.T, dir, name, content string) {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// repo makes a repository with one commit and then a change of every kind.
func repo(t *testing.T) (string, *Repo) {
	t.Helper()
	dir := t.TempDir()
	gitT(t, dir, "init", "-q")
	// Files keep their line endings whatever the machine's git says.
	gitT(t, dir, "config", "core.autocrlf", "false")
	write(t, dir, "keep.txt", "one\ntwo\nthree\n")
	write(t, dir, "crlf.txt", "a\r\nb\r\n")
	write(t, dir, "gone.txt", "bye\n")
	write(t, dir, "old name.txt", "same content\nfor the rename\nso git sees it\n")
	write(t, dir, "img.bin", "\x00\x01\x02")
	gitT(t, dir, "add", "-A")
	gitT(t, dir, "commit", "-q", "-m", "base")

	write(t, dir, "keep.txt", "one\n2\nthree\nfour\n")
	write(t, dir, "crlf.txt", "a\r\nB\r\n")
	os.Remove(filepath.Join(dir, "gone.txt"))
	os.MkdirAll(filepath.Join(dir, "src"), 0o755)
	gitT(t, dir, "mv", "old name.txt", "src/ação nova.txt")
	write(t, dir, "img.bin", "\x00\x01\x02\x03")
	write(t, dir, "staged new.txt", "a\nb\n")
	gitT(t, dir, "add", "staged new.txt")
	write(t, dir, "notes/não rastreado.md", "x\ny\nz")

	r, err := Open(context.Background(), filepath.Join(dir, "src"))
	if err != nil {
		t.Fatal(err)
	}
	return dir, r
}

func byPath(files []File) map[string]File {
	m := map[string]File{}
	for _, f := range files {
		m[f.Path] = f
	}
	return m
}

func TestFiles(t *testing.T) {
	dir, r := repo(t)
	if r.Root != dir {
		// The temp dir may sit behind a symlink (macOS /var); compare the real paths.
		real, _ := filepath.EvalSymlinks(dir)
		if r.Root != real {
			t.Fatalf("root %s, want %s", r.Root, dir)
		}
	}
	files, err := r.Files(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	got := byPath(files)
	want := map[string]File{
		"crlf.txt":               {Path: "crlf.txt", Status: "modified", Unstaged: true, Added: 1, Deleted: 1},
		"keep.txt":               {Path: "keep.txt", Status: "modified", Unstaged: true, Added: 2, Deleted: 1},
		"gone.txt":               {Path: "gone.txt", Status: "deleted", Unstaged: true, Deleted: 1},
		"src/ação nova.txt":      {Path: "src/ação nova.txt", OldPath: "old name.txt", Status: "renamed", Staged: true},
		"img.bin":                {Path: "img.bin", Status: "modified", Unstaged: true, Binary: true},
		"staged new.txt":         {Path: "staged new.txt", Status: "added", Staged: true, Added: 2},
		"notes/não rastreado.md": {Path: "notes/não rastreado.md", Status: "untracked", Unstaged: true, Added: 3},
	}
	if len(got) != len(want) {
		t.Fatalf("files %+v", files)
	}
	for path, w := range want {
		g := got[path]
		if (g.Stamp == "") != (w.Status == "deleted") {
			t.Errorf("%s: stamp %q", path, g.Stamp)
		}
		g.Stamp = ""
		if g != w {
			t.Errorf("%s: got %+v, want %+v", path, g, w)
		}
	}
	for i := 1; i < len(files); i++ {
		if files[i-1].Path > files[i].Path {
			t.Fatalf("not sorted: %v", files)
		}
	}
}

func TestDiff(t *testing.T) {
	_, r := repo(t)
	ctx := context.Background()

	d, err := r.Diff(ctx, "keep.txt")
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range []string{"-two", "+2", "+four", "@@ "} {
		if !strings.Contains(d.Text, line) {
			t.Errorf("keep.txt diff lacks %q:\n%s", line, d.Text)
		}
	}

	d, err = r.Diff(ctx, "crlf.txt")
	if err != nil || !strings.Contains(d.Text, "-b\r\n+B\r\n") {
		t.Errorf("crlf diff %v:\n%q", err, d.Text)
	}

	d, err = r.Diff(ctx, "notes/não rastreado.md")
	if err != nil {
		t.Fatal(err)
	}
	if d.Text != "@@ -0,0 +1,3 @@\n+x\n+y\n+z\n\\ No newline at end of file\n" {
		t.Errorf("untracked diff:\n%q", d.Text)
	}

	d, err = r.Diff(ctx, "src/ação nova.txt")
	if err != nil || !strings.Contains(d.Text, "rename from old name.txt") {
		t.Errorf("rename diff %v:\n%s", err, d.Text)
	}

	d, err = r.Diff(ctx, "img.bin")
	if err != nil || !d.Binary || d.Text != "" {
		t.Errorf("binary diff %v %+v", err, d)
	}

	big := strings.Repeat("0123456789abcdef\n", MaxDiffBytes/16)
	write(t, r.Root, "big.txt", big)
	d, err = r.Diff(ctx, "big.txt")
	if err != nil || !d.TooLarge {
		t.Errorf("big file %v %+v", err, d)
	}
}

func TestOutsidePathsAreRefused(t *testing.T) {
	_, r := repo(t)
	ctx := context.Background()
	for _, p := range []string{"../escape.txt", "notes/../../escape.txt", `..\escape.txt`, `notes\..\..\escape.txt`, `C:\Windows\win.ini`, "/etc/passwd", "", "."} {
		if _, err := r.Diff(ctx, p); err == nil {
			t.Errorf("Diff(%q) accepted", p)
		}
		if err := r.Revert(ctx, p, "", func(string) error { return nil }); err == nil {
			t.Errorf("Revert(%q) accepted", p)
		}
	}
	if _, err := r.Diff(ctx, "unchanged.txt"); err == nil {
		t.Error("Diff of a file without changes accepted")
	}
}

func TestNotARepository(t *testing.T) {
	if _, err := Open(context.Background(), t.TempDir()); !errors.Is(err, ErrNotRepo) {
		t.Fatalf("got %v", err)
	}
}

// revertShown reverts a file as the panel does: with the print of the diff it shows.
func revertShown(t *testing.T, r *Repo, path string, trash func(string) error) error {
	t.Helper()
	d, err := r.Diff(context.Background(), path)
	if err != nil {
		t.Fatalf("diff %s: %v", path, err)
	}
	return r.Revert(context.Background(), path, d.Print, trash)
}

func TestRevert(t *testing.T) {
	dir, r := repo(t)
	ctx := context.Background()
	// What the trash is given: the name, and for a copy what it holds, read before the file goes.
	type kept struct{ name, text string }
	var trashed []kept
	trash := func(p string) error {
		b, _ := os.ReadFile(p)
		trashed = append(trashed, kept{filepath.Base(p), string(b)})
		return os.Remove(p)
	}
	current := map[string]string{}
	for _, p := range []string{"crlf.txt", "keep.txt", "src/ação nova.txt"} {
		b, _ := os.ReadFile(filepath.Join(dir, filepath.FromSlash(p)))
		current[filepath.Base(p)] = string(b)
	}
	for _, p := range []string{"crlf.txt", "keep.txt", "gone.txt", "src/ação nova.txt", "img.bin", "staged new.txt", "notes/não rastreado.md"} {
		if err := revertShown(t, r, p, trash); err != nil {
			t.Fatalf("revert %s: %v", p, err)
		}
	}
	files, err := r.Files(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 0 {
		t.Fatalf("left after revert: %+v", files)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "keep.txt")); string(b) != "one\ntwo\nthree\n" {
		t.Errorf("keep.txt = %q", b)
	}
	if _, err := os.Stat(filepath.Join(dir, "old name.txt")); err != nil {
		t.Errorf("rename not undone: %v", err)
	}
	// A modified or renamed file leaves a copy of what it held, under its name; a deleted one has none to leave.
	for _, name := range []string{"crlf.txt", "keep.txt", "ação nova.txt"} {
		found := false
		for _, k := range trashed {
			if k.name == name && k.text == current[name] {
				found = true
			}
		}
		if !found {
			t.Errorf("no copy of %s with what it held in %+v", name, trashed)
		}
	}
	for _, k := range trashed {
		if k.name == "gone.txt" {
			t.Error("a deleted file was copied")
		}
	}
	// The files the base does not have go themselves, in the repository's long-name path (on Windows t.TempDir() can be an 8.3 short name, RUNNER~1).
	if _, err := os.Stat(filepath.Join(r.Root, "staged new.txt")); err == nil {
		t.Error("staged new.txt stayed")
	}
}

func TestRevertOnlyWhatWasShown(t *testing.T) {
	dir, r := repo(t)
	ctx := context.Background()
	shown, err := r.Diff(ctx, "keep.txt")
	if err != nil {
		t.Fatal(err)
	}
	before, _ := os.ReadFile(filepath.Join(dir, "keep.txt"))
	write(t, dir, "keep.txt", string(before)+"added after it was shown\n")
	called := false
	err = r.Revert(ctx, "keep.txt", shown.Print, func(string) error { called = true; return nil })
	if !errors.Is(err, ErrChanged) || called {
		t.Fatalf("err %v, trash called %v", err, called)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "keep.txt")); string(b) != string(before)+"added after it was shown\n" {
		t.Errorf("the file was touched: %q", b)
	}
	// An empty print is no print: it matches nothing.
	if err := r.Revert(ctx, "keep.txt", "", func(string) error { return nil }); !errors.Is(err, ErrChanged) {
		t.Errorf("empty print: %v", err)
	}
	// The same file, shown again, is reverted.
	if err := revertShown(t, r, "keep.txt", func(string) error { return nil }); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "keep.txt")); string(b) != "one\ntwo\nthree\n" {
		t.Errorf("keep.txt = %q", b)
	}
}

func TestRevertNeedsTheCopy(t *testing.T) {
	dir, r := repo(t)
	before, _ := os.ReadFile(filepath.Join(dir, "keep.txt"))
	err := revertShown(t, r, "keep.txt", func(string) error { return errors.New("no trash here") })
	if err == nil {
		t.Fatal("reverted without the copy")
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "keep.txt")); string(b) != string(before) {
		t.Errorf("the file was touched: %q", b)
	}
	files, _ := r.Files(context.Background())
	found := false
	for _, f := range files {
		found = found || f.Path == "keep.txt"
	}
	if !found {
		t.Error("keep.txt no longer shows as changed")
	}
}

func TestBeforeTheFirstCommit(t *testing.T) {
	dir := t.TempDir()
	gitT(t, dir, "init", "-q")
	write(t, dir, "a.txt", "1\n")
	gitT(t, dir, "add", "a.txt")
	r, err := Open(context.Background(), dir)
	if err != nil {
		t.Fatal(err)
	}
	files, err := r.Files(context.Background())
	if err != nil || len(files) != 1 || files[0].Status != "added" || files[0].Added != 1 {
		t.Fatalf("%v %+v", err, files)
	}
	d, err := r.Diff(context.Background(), "a.txt")
	if err != nil || !strings.Contains(d.Text, "+1") {
		t.Fatalf("%v %q", err, d.Text)
	}
}

func TestPatchApplies(t *testing.T) {
	dir, r := repo(t)
	ctx := context.Background()
	before, err := r.Files(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var paths []string
	for _, f := range before {
		paths = append(paths, f.Path)
	}
	patch, err := r.Patch(ctx, paths, "")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{"GIT binary patch", "rename to src/ação nova.txt", "new file mode", "+++ b/notes/não rastreado.md"} {
		if !strings.Contains(patch, want) {
			t.Errorf("patch lacks %q", want)
		}
	}

	// Back to HEAD, then the patch brings every change back.
	gitT(t, dir, "reset", "-q", "--hard")
	gitT(t, dir, "clean", "-qfd")
	write(t, dir, "../all.patch", patch)
	gitT(t, dir, "apply", "--binary", "--index", filepath.Join(dir, "..", "all.patch"))
	after, err := r.Files(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(after) != len(before) {
		t.Fatalf("after apply %+v", after)
	}
	for i := range before {
		if after[i].Path != before[i].Path || after[i].Added != before[i].Added || after[i].Deleted != before[i].Deleted {
			t.Errorf("after apply %+v, before %+v", after[i], before[i])
		}
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "crlf.txt")); string(b) != "a\r\nB\r\n" {
		t.Errorf("crlf.txt = %q", b)
	}

	if _, err := r.Patch(ctx, []string{"../x"}, ""); err == nil {
		t.Error("a path outside the repository was accepted")
	}
	if _, err := r.Patch(ctx, []string{"unchanged.txt"}, ""); err == nil {
		t.Error("a file without changes was accepted")
	}
}

// A patch made under a folder applies from the folder that holds the
// repository, which need not be one: a workspace of several.
func TestPatchUnderAFolderAppliesFromItsParent(t *testing.T) {
	_, r := repo(t)
	ctx := context.Background()
	patch, err := r.Patch(ctx, []string{"keep.txt", "notes/não rastreado.md"}, "sub/repo/")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(patch, "+++ b/sub/repo/keep.txt") || !strings.Contains(patch, "+++ b/sub/repo/notes/não rastreado.md") {
		t.Fatalf("patch paths:\n%s", patch)
	}
	ws := t.TempDir()
	write(t, ws, "sub/repo/keep.txt", "one\ntwo\nthree\n")
	write(t, ws, "all.patch", patch)
	// Outside a repository git apply follows the machine's core.autocrlf (true on Windows runners): the lines are compared as written.
	gitT(t, ws, "-c", "core.autocrlf=false", "apply", "all.patch")
	if b, _ := os.ReadFile(filepath.Join(ws, "sub/repo/keep.txt")); string(b) != "one\n2\nthree\nfour\n" {
		t.Errorf("keep.txt = %q", b)
	}
	if b, _ := os.ReadFile(filepath.Join(ws, "sub/repo/notes/não rastreado.md")); string(b) != "x\ny\nz" {
		t.Errorf("new file = %q", b)
	}
}

func TestStatusTellsTheBranch(t *testing.T) {
	dir, r := repo(t)
	ctx := context.Background()
	gitT(t, dir, "switch", "-q", "-c", "feature/x")
	branch, files, err := r.Status(ctx)
	if err != nil || branch != "feature/x" || len(files) == 0 {
		t.Fatalf("branch %q, %d files, %v", branch, len(files), err)
	}
	gitT(t, dir, "switch", "-q", "--detach")
	if branch, _, _ := r.Status(ctx); len(branch) != 7 {
		t.Errorf("detached: %q, want a short hash", branch)
	}
}

func TestGitUnavailableIsNotNoRepository(t *testing.T) {
	t.Setenv("PATH", t.TempDir())
	_, err := Open(context.Background(), t.TempDir())
	if err == nil || errors.Is(err, ErrNotRepo) {
		t.Fatalf("got %v, want git's own error", err)
	}
}

// An untracked folder that is a repository of its own: git lists the folder,
// which is shown as one entry, refused for a diff, a patch or a revert.
func TestARepositoryInsideIsOneEntry(t *testing.T) {
	dir, r := repo(t)
	ctx := context.Background()
	inner := filepath.Join(dir, "readers", "inner")
	if err := os.MkdirAll(inner, 0o755); err != nil {
		t.Fatal(err)
	}
	gitT(t, inner, "init", "-q")
	write(t, inner, "x.kt", "x\n")
	files, err := r.Files(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var got *File
	for i := range files {
		if strings.HasPrefix(files[i].Path, "readers/") {
			if got != nil {
				t.Fatalf("listed twice: %+v", files)
			}
			got = &files[i]
		}
	}
	if got == nil || got.Path != "readers/inner" || !got.Nested || got.Status != "untracked" || got.Added != 0 {
		t.Fatalf("got %+v", got)
	}
	if _, err := r.Diff(ctx, got.Path); err == nil {
		t.Error("diff of a repository inside")
	}
	if _, err := r.Patch(ctx, []string{got.Path}, ""); err == nil {
		t.Error("patch of a repository inside")
	}
	trashed := false
	if err := r.Revert(ctx, got.Path, "x", func(string) error { trashed = true; return nil }); err == nil || trashed {
		t.Errorf("revert of a repository inside: %v, trashed %v", err, trashed)
	}
}
