// Package fileindex lists a folder's files and folders for @ mentions and
// ranks them against what the user typed.
package fileindex

import (
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

// Entry is a file or folder, its path relative to the index root with forward slashes.
type Entry struct {
	Path string
	Dir  bool
}

// Match is an entry a search found.
type Match struct {
	// Root is the folder Path is relative to, with forward slashes; "" for the first one searched.
	Root string `json:"root,omitempty"`
	Path string `json:"path"`
	Dir  bool   `json:"dir"`
}

const (
	// MaxEntries caps a folder's index; beyond it the rest is left out.
	MaxEntries = 50_000
	// staleAfter is how old an index may be before a search refreshes it.
	staleAfter = 5 * time.Second
	// freshWait is how long a search waits for a refresh before using the old index.
	freshWait = 250 * time.Millisecond
	// firstWait is how long a search waits for the first build of the index.
	firstWait = 3 * time.Second
)

// skipped are folders never indexed, ignored or not.
var skipped = map[string]bool{".git": true, "node_modules": true}

type item struct {
	Entry
	lower string // lowercased path
	base  int    // index in lower where the name starts
}

// Index is one folder's files and folders, built in the background.
type Index struct {
	root string

	mu       sync.Mutex
	items    []item
	built    time.Time
	building chan struct{} // closed when the running build ends; nil when none runs
}

// New starts indexing root in the background.
func New(root string) *Index {
	ix := &Index{root: root}
	ix.mu.Lock()
	ix.refreshLocked()
	ix.mu.Unlock()
	return ix
}

// refreshLocked starts a build unless one runs, and returns its done channel.
func (ix *Index) refreshLocked() chan struct{} {
	if ix.building != nil {
		return ix.building
	}
	done := make(chan struct{})
	ix.building = done
	go func() {
		items := build(ix.root)
		ix.mu.Lock()
		ix.items, ix.built, ix.building = items, time.Now(), nil
		ix.mu.Unlock()
		close(done)
	}()
	return done
}

// current returns the items to search, refreshing a stale index first: it waits
// for the first build, and briefly for a refresh, else uses what it has.
func (ix *Index) current() []item {
	ix.mu.Lock()
	var done chan struct{}
	wait := freshWait
	switch {
	case ix.built.IsZero():
		done, wait = ix.refreshLocked(), firstWait
	case time.Since(ix.built) > staleAfter:
		done = ix.refreshLocked()
	}
	ix.mu.Unlock()
	if done != nil {
		select {
		case <-done:
		case <-time.After(wait):
		}
	}
	ix.mu.Lock()
	defer ix.mu.Unlock()
	return ix.items
}

// Root is the folder indexed, as New took it.
func (ix *Index) Root() string { return ix.root }

// Search returns up to limit entries matching query, best first, from several
// folders: the first is the one paths are relative to, and of entries that
// match as well its own come first, then the others' in their order.
func Search(indexes []*Index, query string, limit int) []Match {
	folders := make([]folder, len(indexes))
	var wg sync.WaitGroup
	for i, ix := range indexes {
		// Side by side: each may wait for its folder to be read.
		wg.Go(func() { folders[i] = folder{filepath.ToSlash(ix.root), ix.current()} })
	}
	wg.Wait()
	return rank(folders, query, limit)
}

// build walks root, honouring .gitignore files (the repository's above root
// too) and skipping .git and node_modules, up to MaxEntries.
func build(root string) []item {
	top, prefix := repoTop(root)
	var rules []rule
	if top != "" {
		rules = append(rules, parseIgnore(filepath.Join(top, ".git", "info", "exclude"), "")...)
		// .gitignore files from the repository's top down to root's parent.
		dir, rel := top, ""
		for _, seg := range splitRel(prefix) {
			rules = append(rules, parseIgnore(filepath.Join(dir, ".gitignore"), rel)...)
			dir, rel = filepath.Join(dir, seg), path.Join(rel, seg)
		}
	}
	var items []item
	var walk func(dir, rel string, rules []rule)
	walk = func(dir, rel string, rules []rule) {
		rules = append(slices.Clip(rules), parseIgnore(filepath.Join(dir, ".gitignore"), path.Join(prefix, rel))...)
		entries, err := os.ReadDir(dir)
		if err != nil {
			return
		}
		for _, e := range entries {
			if len(items) >= MaxEntries {
				return
			}
			name := e.Name()
			isDir := e.IsDir() // a symlink is listed, never followed
			if isDir && skipped[name] {
				continue
			}
			p := path.Join(rel, name)
			if ignored(rules, path.Join(prefix, p), isDir) {
				continue
			}
			lower := strings.ToLower(p)
			items = append(items, item{Entry: Entry{Path: p, Dir: isDir}, lower: lower, base: strings.LastIndex(lower, "/") + 1})
			if isDir {
				walk(filepath.Join(dir, name), p, rules)
			}
		}
	}
	walk(root, "", rules)
	return items
}

// repoTop finds the git repository holding root: its top folder and root's
// path inside it ("" at the top). Outside a repository both are "".
func repoTop(root string) (top, prefix string) {
	abs, err := filepath.Abs(root)
	if err != nil {
		return "", ""
	}
	for dir := abs; ; {
		if _, err := os.Stat(filepath.Join(dir, ".git")); err == nil {
			rel, err := filepath.Rel(dir, abs)
			if err != nil || rel == "." {
				rel = ""
			}
			return dir, filepath.ToSlash(rel)
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", ""
		}
		dir = parent
	}
}

func splitRel(rel string) []string {
	if rel == "" {
		return nil
	}
	return strings.Split(rel, "/")
}

// Scores: the name weighs more than the folder, a prefix more than a substring,
// and a substring more than letters in order.
const (
	nameExact  = 1000
	namePrefix = 800
	nameSub    = 600
	pathPrefix = 500
	pathSub    = 400
	nameFuzzy  = 200
	pathFuzzy  = 100
)

func score(it item, q string) int {
	name := it.lower[it.base:]
	switch {
	case q == "":
		return 1
	case name == q:
		return nameExact
	case strings.HasPrefix(name, q):
		return namePrefix
	case strings.Contains(name, q):
		return nameSub
	case strings.HasPrefix(it.lower, q):
		return pathPrefix
	case strings.Contains(it.lower, q):
		return pathSub
	}
	if gap, ok := subsequence(name, q); ok {
		return nameFuzzy - min(gap, 99)
	}
	if gap, ok := subsequence(it.lower, q); ok {
		return pathFuzzy - min(gap, 99)
	}
	return 0
}

// subsequence reports whether q's letters appear in s in order, and how many
// letters of s lie between the first and last of them.
func subsequence(s, q string) (gap int, ok bool) {
	first, j := -1, 0
	for i := 0; i < len(s) && j < len(q); i++ {
		if s[i] == q[j] {
			if first < 0 {
				first = i
			}
			j++
			if j == len(q) {
				return i - first + 1 - len(q), true
			}
		}
	}
	return 0, false
}

// folder is one index's items, for a search over several.
type folder struct {
	root  string // with forward slashes
	items []item
}

func rank(folders []folder, query string, limit int) []Match {
	q := strings.ToLower(strings.TrimPrefix(strings.ReplaceAll(strings.TrimSpace(query), `\`, "/"), "./"))
	type hit struct {
		it    item
		from  int // the folder's place in folders
		score int
	}
	var hits []hit
	for from, f := range folders {
		// A whole path, as a choice in an added folder writes it, is of the folder it leads into.
		q := strings.TrimPrefix(q, strings.ToLower(strings.TrimSuffix(f.root, "/"))+"/")
		for _, it := range f.items {
			// With nothing typed, the folder's top level.
			if q == "" && it.base > 0 {
				continue
			}
			if s := score(it, q); s > 0 {
				hits = append(hits, hit{it, from, s})
			}
		}
	}
	sort.Slice(hits, func(i, j int) bool {
		a, b := hits[i], hits[j]
		if a.score != b.score {
			return a.score > b.score
		}
		if a.from != b.from {
			return a.from < b.from
		}
		if da, db := strings.Count(a.it.Path, "/"), strings.Count(b.it.Path, "/"); da != db {
			return da < db
		}
		if len(a.it.Path) != len(b.it.Path) {
			return len(a.it.Path) < len(b.it.Path)
		}
		return a.it.Path < b.it.Path
	})
	out := make([]Match, 0, min(limit, len(hits)))
	// A folder inside another has its files in both: each is listed once.
	seen := map[string]bool{}
	for _, h := range hits {
		if len(out) == limit {
			break
		}
		m := Match{Path: h.it.Path, Dir: h.it.Dir}
		if len(folders) > 1 {
			full := path.Join(folders[h.from].root, h.it.Path)
			if seen[full] {
				continue
			}
			seen[full] = true
			if h.from > 0 {
				m.Root = folders[h.from].root
			}
		}
		out = append(out, m)
	}
	return out
}
