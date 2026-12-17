package fileindex

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func write(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for p, body := range files {
		full := filepath.Join(root, filepath.FromSlash(p))
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(full, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func paths(entries []Entry) []string {
	out := make([]string, len(entries))
	for i, e := range entries {
		out[i] = e.Path
		if e.Dir {
			out[i] += "/"
		}
	}
	return out
}

func TestBuildHonoursGitignore(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{
		".gitignore":            "*.log\n/build/\ndocs/**/draft.md\n!keep.log\n# comment\n\n",
		"main.go":               "",
		"app.log":               "",
		"keep.log":              "",
		"build/out.bin":         "",
		"src/build/gen.go":      "", // /build/ is anchored to the root
		"docs/a/b/draft.md":     "",
		"docs/a/b/final.md":     "",
		"web/.gitignore":        "dist\n",
		"web/dist/app.js":       "",
		"web/src/dist.go":       "", // "dist" matches that name only
		"node_modules/x/i.js":   "",
		".git/config":           "",
		"web/node_modules/y.js": "",
	})
	all := map[string]bool{}
	for _, it := range build(root) {
		p := it.Path
		if it.Dir {
			p += "/"
		}
		all[p] = true
	}
	for _, want := range []string{"main.go", "keep.log", "src/", "src/build/", "src/build/gen.go", "docs/a/b/final.md", "web/", "web/src/", "web/src/dist.go", ".gitignore", "web/.gitignore"} {
		if !all[want] {
			t.Errorf("missing %s", want)
		}
	}
	for _, gone := range []string{"app.log", "build/", "build/out.bin", "docs/a/b/draft.md", "web/dist/", "web/dist/app.js", "node_modules/", "node_modules/x/i.js", ".git/", ".git/config", "web/node_modules/"} {
		if all[gone] {
			t.Errorf("indexed %s", gone)
		}
	}
}

func TestBuildHonoursParentGitignore(t *testing.T) {
	top := t.TempDir()
	write(t, top, map[string]string{
		".git/HEAD":           "",
		".git/info/exclude":   "secret.txt\n",
		".gitignore":          "frontend/dist/\n*.tmp\n",
		"frontend/a.ts":       "",
		"frontend/b.tmp":      "",
		"frontend/secret.txt": "",
		"frontend/dist/x.js":  "",
	})
	var got []string
	for _, it := range build(filepath.Join(top, "frontend")) {
		got = append(got, it.Path)
	}
	slices.Sort(got)
	if !slices.Equal(got, []string{"a.ts"}) {
		t.Errorf("got %q, want [a.ts]", got)
	}
}

func TestRank(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{
		"app.go":                         "",
		"internal/agent/app_test.go":     "",
		"internal/applet/run.go":         "",
		"frontend/src/App.svelte":        "",
		"frontend/src/lib/tab.svelte.ts": "",
		"docs/mapping.md":                "",
		"docs/my notes.md":               "",
	})
	items := build(root)
	cases := []struct {
		query string
		want  []string // in this order, at the top
	}{
		// exact name; among names starting with it, the shallower first
		{"app.go", []string{"app.go"}},
		{"app", []string{"app.go", "internal/applet/", "frontend/src/App.svelte", "internal/agent/app_test.go"}},
		// a name containing it beats a folder path containing it
		{"pp", []string{"app.go", "docs/mapping.md", "internal/applet/"}},
		// typed path: the folder's contents
		{"frontend/src/", []string{"frontend/src/lib/", "frontend/src/App.svelte"}},
		// letters in order
		{"tbsv", []string{"frontend/src/lib/tab.svelte.ts"}},
		{"my no", []string{"docs/my notes.md"}},
	}
	for _, c := range cases {
		got := paths(rank(items, c.query, 50))
		if len(got) < len(c.want) || !slices.Equal(got[:len(c.want)], c.want) {
			t.Errorf("rank(%q) = %q, want it to start with %q", c.query, got, c.want)
		}
	}
	if got := paths(rank(items, "zzz", 50)); len(got) != 0 {
		t.Errorf("rank(zzz) = %q, want none", got)
	}
	if got := paths(rank(items, "", 50)); !slices.Equal(got, []string{"docs/", "app.go", "frontend/", "internal/"}) {
		t.Errorf("rank(\"\") = %q, want the top level", got)
	}
	if got := rank(items, "a", 2); len(got) != 2 {
		t.Errorf("limit: got %d entries", len(got))
	}
}

func TestSearchRefreshesStaleIndex(t *testing.T) {
	root := t.TempDir()
	write(t, root, map[string]string{"one.txt": ""})
	ix := New(root)
	if got := paths(ix.Search("one", 10)); !slices.Equal(got, []string{"one.txt"}) {
		t.Fatalf("first search: %q", got)
	}
	write(t, root, map[string]string{"two.txt": ""})
	ix.mu.Lock()
	ix.built = ix.built.Add(-2 * staleAfter)
	ix.mu.Unlock()
	if got := paths(ix.Search("two", 10)); !slices.Equal(got, []string{"two.txt"}) {
		t.Errorf("after the index went stale: %q", got)
	}
}
