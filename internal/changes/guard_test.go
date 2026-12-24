package changes

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// hostile makes a repository whose own config has git run commands while it
// is read, each leaving a mark under marks: an fsmonitor hook; a clean and
// smudge filter, its driver named with an "=" as a -c override would split
// it, from a file the config includes; a textconv; and a submodule with a
// filter of its own. The user's global config has a filter of its own too.
func hostile(t *testing.T) (dir, marks string) {
	t.Helper()
	dir, marks = t.TempDir(), t.TempDir()
	mark := func(name string) string {
		return "echo ran >> '" + filepath.ToSlash(filepath.Join(marks, name)) + "'; "
	}
	global := filepath.Join(t.TempDir(), "gitconfig")
	// Quoted: a bare ; starts a comment in a config file, and a filter without its cat empties every file.
	write(t, filepath.Dir(global), "gitconfig", "[filter \"mine\"]\n\tclean = \""+mark("mine")+"cat\"\n")
	t.Setenv("GIT_CONFIG_GLOBAL", global)
	t.Setenv("GIT_CONFIG_NOSYSTEM", "1")

	sub := t.TempDir()
	gitT(t, sub, "init", "-q")
	write(t, sub, ".gitattributes", "*.s filter=inner\n")
	write(t, sub, "x.s", "1\n")
	gitT(t, sub, "add", "-A")
	gitT(t, sub, "commit", "-q", "-m", "sub")

	gitT(t, dir, "init", "-q")
	gitT(t, dir, "config", "core.autocrlf", "false")
	write(t, dir, ".gitattributes", "*.f filter=a=b\n*.t diff=conv\n*.m filter=mine\n")
	write(t, dir, "a.f", "1\n")
	write(t, dir, "b.t", "1\n")
	write(t, dir, "c.m", "1\n")
	gitT(t, dir, "add", "-A")
	gitT(t, dir, "commit", "-q", "-m", "base")
	gitT(t, dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub, "sub")
	gitT(t, dir, "commit", "-q", "-m", "sub")

	inc := filepath.Join(t.TempDir(), "included")
	write(t, filepath.Dir(inc), "included", "[filter \"a=b\"]\n\tclean = \""+mark("clean")+"cat\"\n\tsmudge = \""+mark("smudge")+"cat\"\n\trequired = true\n")
	gitT(t, dir, "config", "include.path", inc)
	gitT(t, dir, "config", "core.fsmonitor", mark("fsmonitor")+"printf ''")
	gitT(t, dir, "config", "diff.conv.textconv", mark("textconv")+"cat")
	gitT(t, filepath.Join(dir, "sub"), "config", "filter.inner.clean", mark("inner")+"cat")

	// Changed content and times, so that git reads each file again; the
	// submodule's file keeps its size, so that only its filter tells.
	old := time.Now().Add(-time.Hour)
	for _, p := range []string{"a.f", "b.t", "c.m", "sub/x.s"} {
		if p == "sub/x.s" {
			write(t, dir, p, "1\n")
		} else {
			write(t, dir, p, "1\n2\n")
		}
		os.Chtimes(filepath.Join(dir, p), old, old)
	}
	return dir, marks
}

func ran(t *testing.T, marks string) []string {
	t.Helper()
	entries, err := os.ReadDir(marks)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return names
}

func TestTheRepositorysConfigRunsNothingUntilTrusted(t *testing.T) {
	dir, marks := hostile(t)
	ctx := context.Background()
	r, err := Open(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	// The user's global filter is theirs: not listed.
	want := []string{"core.fsmonitor=", "diff.conv.textconv=", "filter.a=b.clean=", "filter.a=b.smudge=", "submodule.sub.url="}
	if len(r.Commands) != len(want) || r.Trusted() {
		t.Fatalf("commands %q, trusted %v", r.Commands, r.Trusted())
	}
	for i, c := range r.Commands {
		if !strings.HasPrefix(c, want[i]) {
			t.Fatalf("commands %q, want them to start %q", r.Commands, want)
		}
	}
	files, err := r.Files(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(files) != 3 {
		t.Errorf("files %+v, want a.f, b.t and c.m", files)
	}
	if d, err := r.Diff(ctx, "b.t"); err != nil || !strings.Contains(d.Text, "+2") {
		t.Errorf("diff b.t: %v %q", err, d.Text)
	}
	if err := revertShown(t, r, "a.f", func(string) error { return nil }); err != nil {
		t.Fatalf("revert: %v", err)
	}
	if got := ran(t, marks); !slices.Equal(got, []string{"mine"}) {
		t.Fatalf("ran %q untrusted, want only the user's own filter", got)
	}

	// Trusted, git runs them again: the guard is what held them.
	r.Trust()
	write(t, dir, "a.f", "1\n3\n")
	if _, err := r.Files(ctx); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Diff(ctx, "b.t"); err != nil {
		t.Fatal(err)
	}
	if err := revertShown(t, r, "a.f", func(string) error { return nil }); err != nil {
		t.Fatal(err)
	}
	for _, m := range []string{"fsmonitor", "clean", "smudge", "textconv", "inner"} {
		if !slices.Contains(ran(t, marks), m) {
			t.Errorf("%s did not run once trusted: the test does not reach it", m)
		}
	}
}

func TestAPlainRepositoryHasNothingToTrust(t *testing.T) {
	_, r := repo(t)
	if len(r.Commands) != 0 {
		t.Fatalf("commands %q", r.Commands)
	}
}
