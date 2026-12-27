package main

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
)

// families keeps what omp said of which folders are checkouts of one
// repository. Each question starts an omp, so its answer serves every folder
// in it, until there are conversations somewhere new.
type families struct {
	// asking is held by the one omp asked at a time.
	asking sync.Mutex
	mu     sync.Mutex
	known  []family
}

// family is an answer of omp's: the sessions folders of a repository's checkouts.
type family struct {
	profile string
	// cwd is the folder asked about.
	cwd  string
	dirs []string
	// seen are the sessions folders there were then.
	seen map[string]bool
}

func (f family) has(dir string) bool {
	return slices.ContainsFunc(f.dirs, func(d string) bool { return samePath(d, dir) })
}

// SessionFamily returns the folders omp keeps the conversations of cwd in, and
// those of the other checkouts of its repository: bucket is the one of cwd, by
// its tab. None when omp cannot tell. It starts an omp only for a folder in no
// answer yet, or when sessions folders in no answer appeared since: a worktree
// may be one of them.
func (s *OmpService) SessionFamily(profile, cwd, bucket string) []string {
	if cwd == "" || bucket == "" {
		return nil
	}
	root := filepath.Dir(bucket)
	if dirs, ok := s.families.find(profile, cwd, bucket, sessionDirs(root)); ok {
		return dirs
	}
	s.families.asking.Lock()
	defer s.families.asking.Unlock()
	now := sessionDirs(root)
	// The one before may have answered for this folder too.
	if dirs, ok := s.families.find(profile, cwd, bucket, now); ok {
		return dirs
	}
	opts := agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile}
	// A failure is kept as no family: it would fail again at each change of the list.
	dirs, _ := agent.FamilySessionDirs(context.Background(), opts, cwd)
	s.families.keep(family{profile: profile, cwd: cwd, dirs: dirs, seen: now})
	return dirs
}

// find is the answer that has bucket, or that was for cwd, unless one of the
// sessions folders of now is news to them all.
func (f *families) find(profile, cwd, bucket string, now map[string]bool) ([]string, bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	at := slices.IndexFunc(f.known, func(k family) bool { return k.profile == profile && k.has(bucket) })
	if at < 0 {
		at = slices.IndexFunc(f.known, func(k family) bool { return k.profile == profile && samePath(k.cwd, cwd) })
	}
	if at < 0 {
		return nil, false
	}
	for dir := range now {
		if !f.known[at].seen[dir] && !slices.ContainsFunc(f.known, func(k family) bool { return k.has(dir) }) {
			return nil, false
		}
	}
	return f.known[at].dirs, true
}

// keep takes an answer in the place of those it renews.
func (f *families) keep(k family) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.known = append(slices.DeleteFunc(f.known, func(old family) bool {
		return old.profile == k.profile && (samePath(old.cwd, k.cwd) || slices.ContainsFunc(k.dirs, old.has))
	}), k)
}

// sessionDirs are the folders in root, the one omp keeps a profile's conversations in.
func sessionDirs(root string) map[string]bool {
	entries, _ := os.ReadDir(root)
	out := make(map[string]bool, len(entries))
	for _, e := range entries {
		out[filepath.Join(root, e.Name())] = true
	}
	return out
}
