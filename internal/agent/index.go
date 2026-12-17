package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"
)

// SessionIndex keeps the summaries of the saved sessions of every profile in
// memory, each with the size and modification time of the file it was read
// from. A refresh lists the session folders and reads again only the files
// that are new or changed, as omp --resume does.
type SessionIndex struct {
	refreshing sync.Mutex // one refresh at a time

	mu      sync.Mutex
	files   map[string]indexedFile
	list    []SessionSummary // folded, newest first
	dirs    []string         // the folders the last refresh listed
	scanned bool
	// version counts the changes to files, saved the one Save wrote.
	version, saved int

	// read parses a session file: readSummary, or a counting one in tests.
	read func(path string) (SessionSummary, bool)
}

type indexedFile struct {
	size    int64
	mod     time.Time
	profile string
	summary SessionSummary
	ok      bool // a session the list shows
}

func NewSessionIndex() *SessionIndex {
	return &SessionIndex{files: map[string]indexedFile{}, read: readSummary}
}

// List refreshes the index and returns the saved top-level sessions, newest
// first, with the branches omp forked folded into their rows. limit <= 0
// returns them all.
func (x *SessionIndex) List(limit int) []SessionSummary {
	x.Refresh()
	x.mu.Lock()
	defer x.mu.Unlock()
	n := len(x.list)
	if limit > 0 && n > limit {
		n = limit
	}
	return slices.Clone(x.list[:n])
}

// Dirs returns the folders the last refresh listed: each profile's sessions
// folder and its project folders.
func (x *SessionIndex) Dirs() []string {
	x.mu.Lock()
	defer x.mu.Unlock()
	return slices.Clone(x.dirs)
}

// Refresh lists the session folders and reads the files that are new or
// changed since the last refresh. It reports whether the list changed; the
// first refresh always does. A file that cannot be read is left out, and a
// folder that cannot be listed is skipped.
func (x *SessionIndex) Refresh() bool {
	x.refreshing.Lock()
	defer x.refreshing.Unlock()

	type found struct {
		path, profile string
		size          int64
		mod           time.Time
	}
	var files []found
	var dirs []string
	seen := map[string]bool{}
	for _, prof := range Profiles() {
		root := filepath.Join(prof.AgentDir, "sessions")
		// PI_CODING_AGENT_DIR may point the default profile at a named one's folder.
		if seen[root] {
			continue
		}
		seen[root] = true
		projects, err := os.ReadDir(root)
		if err != nil {
			continue
		}
		dirs = append(dirs, root)
		for _, p := range projects {
			if !p.IsDir() {
				continue
			}
			dir := filepath.Join(root, p.Name())
			entries, err := os.ReadDir(dir)
			if err != nil {
				continue
			}
			dirs = append(dirs, dir)
			// Subagent transcripts live in per-session folders and are skipped.
			for _, e := range entries {
				if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") {
					continue
				}
				info, err := e.Info()
				if err != nil {
					continue
				}
				files = append(files, found{filepath.Join(dir, e.Name()), prof.Name, info.Size(), info.ModTime()})
			}
		}
	}

	x.mu.Lock()
	old := x.files
	x.mu.Unlock()
	next := make(map[string]indexedFile, len(files))
	var stale []found
	for _, f := range files {
		if o, ok := old[f.path]; ok && o.size == f.size && o.mod.Equal(f.mod) && o.profile == f.profile {
			next[f.path] = o
			continue
		}
		stale = append(stale, f)
	}
	read := make([]indexedFile, len(stale))
	parallel(len(stale), func(i int) {
		f := stale[i]
		s, ok := x.read(f.path)
		read[i] = indexedFile{size: f.size, mod: f.mod, profile: f.profile, summary: s, ok: ok}
	})
	for i, f := range stale {
		next[f.path] = read[i]
	}
	changed := len(stale) > 0 || len(next) != len(old)

	x.mu.Lock()
	defer x.mu.Unlock()
	x.dirs = dirs
	if !changed && x.scanned {
		return false
	}
	x.scanned = true
	x.files = next
	x.list = buildList(next)
	x.version++
	return true
}

// sessionCacheVersion changes with the cache's format and whenever
// readSummary reads sessions differently: a cache of another version is
// ignored.
const sessionCacheVersion = 1

type sessionCache struct {
	Version int             `json:"version"`
	Files   []cachedSession `json:"files"`
}

type cachedSession struct {
	Path     string         `json:"path"`
	Size     int64          `json:"size"`
	Mod      int64          `json:"mod"`
	Profile  string         `json:"profile"`
	OK       bool           `json:"ok"`
	Summary  SessionSummary `json:"summary"`
	Parent   string         `json:"parent,omitempty"`
	Trigger  string         `json:"trigger,omitempty"`
	BranchOf string         `json:"branchOf,omitempty"`
}

// Load fills the index from what Save wrote to path, so that the first
// refresh reads only the files that changed since. A missing or unreadable
// cache, or one of another version, leaves the index empty.
func (x *SessionIndex) Load(path string) {
	b, err := os.ReadFile(path)
	if err != nil {
		return
	}
	var c sessionCache
	if json.Unmarshal(b, &c) != nil || c.Version != sessionCacheVersion {
		return
	}
	files := make(map[string]indexedFile, len(c.Files))
	for _, f := range c.Files {
		s := f.Summary
		s.parentSession, s.forkTrigger, s.branchOf = f.Parent, f.Trigger, f.BranchOf
		files[f.Path] = indexedFile{size: f.Size, mod: time.Unix(0, f.Mod), profile: f.Profile, summary: s, ok: f.OK}
	}
	x.mu.Lock()
	defer x.mu.Unlock()
	if !x.scanned {
		x.files = files
	}
}

// Save writes the index to path when it changed since the last save.
func (x *SessionIndex) Save(path string) error {
	x.mu.Lock()
	if x.version == x.saved {
		x.mu.Unlock()
		return nil
	}
	c := sessionCache{Version: sessionCacheVersion, Files: make([]cachedSession, 0, len(x.files))}
	for p, f := range x.files {
		s := f.summary
		c.Files = append(c.Files, cachedSession{
			Path: p, Size: f.size, Mod: f.mod.UnixNano(), Profile: f.profile, OK: f.ok, Summary: s,
			Parent: s.parentSession, Trigger: s.forkTrigger, BranchOf: s.branchOf,
		})
	}
	version := x.version
	x.mu.Unlock()
	b, err := json.Marshal(c)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	x.mu.Lock()
	x.saved = max(x.saved, version)
	x.mu.Unlock()
	return nil
}

// buildList sorts the sessions the list shows newest first and folds their
// branches.
func buildList(files map[string]indexedFile) []SessionSummary {
	all := make([]SessionSummary, 0, len(files))
	for _, f := range files {
		if !f.ok {
			continue
		}
		s := f.summary
		s.Modified = f.mod
		s.Profile = f.profile
		all = append(all, s)
	}
	sort.Slice(all, func(i, j int) bool {
		if !all[i].Modified.Equal(all[j].Modified) {
			return all[i].Modified.After(all[j].Modified)
		}
		return all[i].File < all[j].File
	})
	return foldBranches(all)
}

// parallel runs fn(0..n-1) on up to one goroutine per CPU, at most 8.
func parallel(n int, fn func(int)) {
	workers := min(runtime.NumCPU(), 8, n)
	if workers <= 1 {
		for i := range n {
			fn(i)
		}
		return
	}
	next := make(chan int)
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			for i := range next {
				fn(i)
			}
		})
	}
	for i := range n {
		next <- i
	}
	close(next)
	wg.Wait()
}
