package changes

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func mkdir(t *testing.T, dir, name string) string {
	t.Helper()
	p := filepath.Join(dir, filepath.FromSlash(name))
	if err := os.MkdirAll(p, 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

// gitDir makes name a working tree's top the cheap way: a .git folder with a HEAD.
func gitDir(t *testing.T, dir, name string) {
	t.Helper()
	write(t, dir, name+"/.git/HEAD", "ref: refs/heads/main\n")
}

func rel(t *testing.T, dir string, roots []string) []string {
	t.Helper()
	out := []string{}
	for _, r := range roots {
		p, err := filepath.Rel(dir, r)
		if err != nil {
			t.Fatal(err)
		}
		out = append(out, filepath.ToSlash(p))
	}
	return out
}

func TestDiscoverFindsNestedRepositories(t *testing.T) {
	ws := t.TempDir()
	gitDir(t, ws, "app")
	gitDir(t, ws, "libs/core")
	gitDir(t, ws, "a/b/deep")
	// Inside a repository found: not looked at.
	gitDir(t, ws, "app/vendored")
	// A worktree or submodule has a .git file.
	write(t, ws, "worktree/.git", "gitdir: /elsewhere/.git/worktrees/w\n")
	// An empty .git folder or a stray .git file is not a repository.
	mkdir(t, ws, "empty/.git")
	write(t, ws, "stray/.git", "not a pointer\n")
	write(t, ws, "notes.md", "x")

	got := rel(t, ws, Discover(ws))
	want := []string{"a/b/deep", "app", "libs/core", "worktree"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestDiscoverSkipsBuildAndDependencyFolders(t *testing.T) {
	ws := t.TempDir()
	for _, d := range []string{"node_modules/pkg", "build/x", "target/x", ".gradle/x", "dist/x", ".venv/x", "web/node_modules/dep"} {
		gitDir(t, ws, d)
	}
	gitDir(t, ws, "web/ui")
	if got := rel(t, ws, Discover(ws)); !reflect.DeepEqual(got, []string{"web/ui"}) {
		t.Fatalf("got %v", got)
	}
}

func TestDiscoverStopsAtTheDepthLimit(t *testing.T) {
	ws := t.TempDir()
	gitDir(t, ws, "1/2/3")
	gitDir(t, ws, "1/2/x/4")
	if got := rel(t, ws, Discover(ws)); !reflect.DeepEqual(got, []string{"1/2/3"}) {
		t.Fatalf("got %v", got)
	}
}

func TestDiscoverStopsAfterTheFolderLimit(t *testing.T) {
	ws := t.TempDir()
	for i := 0; i < MaxDirs+10; i++ {
		mkdir(t, ws, filepath.Join("many", "d"+string(rune('a'+i%26))+string(rune('a'+i/26%26))+string(rune('a'+i/676))))
	}
	// Read after every one of the folders above: past the limit.
	gitDir(t, ws, "zz/deep/repo")
	if got := Discover(ws); len(got) != 0 {
		t.Fatalf("got %v past the folder limit", got)
	}
}
