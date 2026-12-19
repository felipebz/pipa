package changes

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// Discovery limits: how deep under the folder a repository is looked for,
// and how many folders are read before giving up on the rest.
const (
	MaxDepth = 3
	MaxDirs  = 2000
)

// skipped are folders that hold builds, caches or dependencies, never a
// repository worth listing; folders whose name starts with a dot are skipped
// too (.git, .gradle, .venv, .idea…).
var skipped = map[string]bool{
	"node_modules": true, "build": true, "target": true, "dist": true, "out": true,
	"venv": true, "__pycache__": true, "vendor": true, "bin": true, "obj": true,
}

// Discover finds the git working trees under dir, down to MaxDepth levels:
// the folders with a .git folder or file (a worktree or submodule has a
// file). It does not look inside a working tree it found, nor follow links,
// and stops after MaxDirs folders. The roots come back sorted.
func Discover(dir string) []string {
	var roots []string
	level := []string{dir}
	visited := 0
	for depth := 1; depth <= MaxDepth && len(level) > 0; depth++ {
		var next []string
		for _, d := range level {
			if visited >= MaxDirs {
				break
			}
			visited++
			entries, err := os.ReadDir(d)
			if err != nil {
				continue
			}
			for _, e := range entries {
				name := e.Name()
				// A link reports itself, not what it leads to: it is not followed.
				if !e.IsDir() || strings.HasPrefix(name, ".") || skipped[strings.ToLower(name)] {
					continue
				}
				p := filepath.Join(d, name)
				if isWorkTree(p) {
					roots = append(roots, p)
				} else {
					next = append(next, p)
				}
			}
		}
		level = next
	}
	sort.Strings(roots)
	return roots
}

// isWorkTree tells whether dir is a working tree's top: a .git folder with a
// HEAD, or a .git file pointing at one. An empty .git folder is not.
func isWorkTree(dir string) bool {
	git := filepath.Join(dir, ".git")
	info, err := os.Lstat(git)
	if err != nil {
		return false
	}
	if info.IsDir() {
		_, err := os.Stat(filepath.Join(git, "HEAD"))
		return err == nil
	}
	if !info.Mode().IsRegular() {
		return false
	}
	f, err := os.Open(git)
	if err != nil {
		return false
	}
	defer f.Close()
	head := make([]byte, 8)
	n, _ := f.Read(head)
	return string(head[:n]) == "gitdir: "
}
