package main

import (
	"path/filepath"
	"runtime"
	"testing"
)

func TestResolveLink(t *testing.T) {
	base := t.TempDir()
	abs := filepath.Join(base, "out", "report.html")
	fileURL := "file://" + filepath.ToSlash(abs)
	if runtime.GOOS == "windows" {
		fileURL = "file:///" + filepath.ToSlash(abs)
	}
	for _, c := range []struct{ target, want string }{
		{"artifacts/242508/run/relatorio.html", filepath.Join(base, "artifacts", "242508", "run", "relatorio.html")},
		{"./docs/My%20Notes.md#intro", filepath.Join(base, "docs", "My Notes.md")},
		{"report.html?x=1", filepath.Join(base, "report.html")},
		{"../sibling/a.txt", filepath.Join(filepath.Dir(base), "sibling", "a.txt")},
		{abs, abs},
		{fileURL, abs},
	} {
		got, err := resolveLink(base, c.target)
		if err != nil || got != c.want {
			t.Errorf("resolveLink(%q) = %q, %v; want %q", c.target, got, err, c.want)
		}
	}
	if runtime.GOOS == "windows" {
		if got, _ := resolveLink(base, "file://server/share/a.pdf"); got != `\\server\share\a.pdf` {
			t.Errorf("UNC file URL: %q", got)
		}
	}
	for _, target := range []string{"", "#top", "  "} {
		if got, err := resolveLink(base, target); err == nil {
			t.Errorf("resolveLink(%q) = %q, want an error", target, got)
		}
	}
	if got, err := resolveLink("", "a.txt"); err == nil {
		t.Errorf("relative link without a folder = %q", got)
	}
}
