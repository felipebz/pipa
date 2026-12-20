package main

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/felipebz/pipa/internal/changes"
	"github.com/felipebz/pipa/internal/trash"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// ChangeList is what changed in the git repository a tab's folder is in, or,
// when the folder is not in one, in the repositories under it.
type ChangeList struct {
	// Repo is false when the folder is not in a git repository; the UI then
	// works from the agent's own edits, and from Repos.
	Repo bool `json:"repo"`
	// Root is the repository's top folder; Prefix is the tab's folder inside
	// it, with forward slashes ("" at the top).
	Root   string         `json:"root"`
	Prefix string         `json:"prefix"`
	Files  []changes.File `json:"files"`
	// Untrusted are the commands the repository's own config has git run
	// while it reads it ("key=value"), which pipa keeps git from running
	// until the user trusts the repository (TrustRepo).
	Untrusted []string `json:"untrusted,omitempty"`
	// Repos are the repositories under a folder that is not in one, clean
	// ones included: what is inside them is theirs, not the agent's edits.
	Repos []NestedRepo `json:"repos,omitempty"`
}

// NestedRepo is a repository under the tab's folder and what changed in it.
type NestedRepo struct {
	// Dir is its folder relative to the tab's, with forward slashes.
	Dir    string         `json:"dir"`
	Root   string         `json:"root"`
	Branch string         `json:"branch"`
	Files  []changes.File `json:"files"`
	// Untrusted is as ChangeList's.
	Untrusted []string `json:"untrusted,omitempty"`
	// Error is git's when it could not read the repository.
	Error string `json:"error,omitempty"`
}

// nestedRepos keeps, per tab, the repositories found under its folder by the
// last Changes: their folders relative to the tab's.
type nestedRepos struct {
	mu   sync.Mutex
	dirs map[string]map[string]bool
}

func (n *nestedRepos) set(id string, dirs map[string]bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.dirs == nil {
		n.dirs = map[string]map[string]bool{}
	}
	n.dirs[id] = dirs
}

func (n *nestedRepos) has(id, dir string) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.dirs[id][dir]
}

func (n *nestedRepos) forget(id string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	delete(n.dirs, id)
}

// Changes lists the files of the tab's repository that differ from HEAD; for
// a folder that is not in a repository, those of each one found under it.
func (s *OmpService) Changes(id string) (ChangeList, error) {
	t, err := s.tab(id)
	if err != nil {
		return ChangeList{}, err
	}
	ctx := context.Background()
	r, err := s.openRepo(ctx, t.Cwd)
	if errors.Is(err, changes.ErrNotRepo) {
		return ChangeList{Files: []changes.File{}, Repos: s.discover(id, t.Cwd)}, nil
	}
	if err != nil {
		return ChangeList{}, err
	}
	files, err := r.Files(ctx)
	if err != nil {
		return ChangeList{}, err
	}
	if files == nil {
		files = []changes.File{}
	}
	list := ChangeList{Repo: true, Root: r.Root, Files: files, Untrusted: untrusted(r)}
	if cwd, err := filepath.EvalSymlinks(t.Cwd); err == nil {
		if rel, err := filepath.Rel(r.Root, cwd); err == nil && rel != "." {
			list.Prefix = filepath.ToSlash(rel)
		}
	}
	return list, nil
}

// discover finds the repositories under a tab's folder, keeps them for the
// tab, and reads each one's changes. A repository of its own that one of them
// holds untracked (git lists only its folder) is read as one more, in its
// place. A folder on another machine is not searched: listing it would reach
// the host.
func (s *OmpService) discover(id, cwd string) []NestedRepo {
	if networkPath(cwd, cwd) {
		s.nested.set(id, nil)
		return nil
	}
	var repos []NestedRepo
	var level []NestedRepo
	for _, root := range changes.Discover(cwd) {
		rel, _ := filepath.Rel(cwd, root)
		level = append(level, NestedRepo{Dir: filepath.ToSlash(rel), Root: root})
	}
	// Each level reads the repositories the one before found inside its own,
	// as deep as discovery looks.
	for depth := 0; depth < changes.MaxDepth && len(level) > 0; depth++ {
		s.readRepos(level)
		var next []NestedRepo
		for i := range level {
			n := &level[i]
			files := n.Files[:0]
			for _, f := range n.Files {
				if !f.Nested {
					files = append(files, f)
					continue
				}
				next = append(next, NestedRepo{Dir: n.Dir + "/" + f.Path, Root: filepath.Join(n.Root, filepath.FromSlash(f.Path))})
			}
			n.Files = files
		}
		repos = append(repos, level...)
		level = next
	}
	sort.Slice(repos, func(i, j int) bool { return repos[i].Dir < repos[j].Dir })
	dirs := make(map[string]bool, len(repos))
	for _, n := range repos {
		dirs[n.Dir] = true
	}
	s.nested.set(id, dirs)
	return repos
}

// readRepos reads each repository's branch and changes, or git's error.
func (s *OmpService) readRepos(repos []NestedRepo) {
	var wg sync.WaitGroup
	// A few at a time: each read runs git twice.
	sem := make(chan struct{}, 4)
	for i := range repos {
		wg.Add(1)
		go func(n *NestedRepo) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			n.Files = []changes.File{}
			ctx := context.Background()
			r, err := s.openRepo(ctx, n.Root)
			if err == nil {
				n.Untrusted = untrusted(r)
				var files []changes.File
				n.Branch, files, err = r.Status(ctx)
				if files != nil {
					n.Files = files
				}
			}
			if err != nil {
				n.Error = err.Error()
			}
		}(&repos[i])
	}
	wg.Wait()
}

// FileDiff is one changed file's diff against HEAD; repo is "" for the tab's
// own repository, else the folder of one under it (NestedRepo.Dir); path is
// relative to that repository's root.
func (s *OmpService) FileDiff(id, repo, path string) (changes.Diff, error) {
	r, err := s.repo(id, repo)
	if err != nil {
		return changes.Diff{}, err
	}
	return r.Diff(context.Background(), path)
}

// RepoFiles are files of one repository: repo as FileDiff takes it, paths
// relative to its root.
type RepoFiles struct {
	Repo  string   `json:"repo"`
	Paths []string `json:"paths"`
}

// CopyPatch puts a patch of the given files' changes against HEAD, binary
// ones included, on the clipboard, for `git apply` from the tab's folder:
// the files of a repository under it have its folder before their paths.
// The clipboard is set natively: the page may only write to it within a
// click, which reading the patch outlasts.
func (s *OmpService) CopyPatch(id string, files []RepoFiles) error {
	var b strings.Builder
	for _, f := range files {
		r, err := s.repo(id, f.Repo)
		if err != nil {
			return err
		}
		under := ""
		if f.Repo != "" {
			under = f.Repo + "/"
		}
		patch, err := r.Patch(context.Background(), f.Paths, under)
		if err != nil {
			return err
		}
		b.WriteString(patch)
	}
	if !application.Get().Clipboard.SetText(b.String()) {
		return errors.New("the clipboard refused the patch")
	}
	return nil
}

// RevertFile undoes a file's changes: back to HEAD, or to the trash for a
// file HEAD does not have; a modified file's current version goes to the trash
// first. repo and path are as FileDiff takes them; print is the Print of the
// diff the panel showed: a file whose diff is another one is left alone.
func (s *OmpService) RevertFile(id, repo, path, print string) error {
	r, err := s.repo(id, repo)
	if err != nil {
		return err
	}
	return r.Revert(context.Background(), path, print, trash.Move)
}

// repo opens the tab's repository, or one under its folder that the last
// Changes found: no other folder is taken.
func (s *OmpService) repo(id, dir string) (*changes.Repo, error) {
	t, err := s.tab(id)
	if err != nil {
		return nil, err
	}
	if dir == "" {
		return s.openRepo(context.Background(), t.Cwd)
	}
	if !s.nested.has(id, dir) {
		return nil, fmt.Errorf("%s is not a repository under the tab's folder", dir)
	}
	return s.openRepo(context.Background(), filepath.Join(t.Cwd, filepath.FromSlash(dir)))
}

// openRepo opens the repository dir is in, letting git run the commands its
// config names when the user trusted them there.
func (s *OmpService) openRepo(ctx context.Context, dir string) (*changes.Repo, error) {
	r, err := changes.Open(ctx, dir)
	if err != nil || len(r.Commands) == 0 {
		return r, err
	}
	s.state.mu.Lock()
	trusted, ok := s.state.TrustedRepos[r.Root]
	s.state.mu.Unlock()
	if ok && trusted == strings.Join(r.Commands, "\n") {
		r.Trust()
	}
	return r, nil
}

// untrusted is what the repository's config would have git run that it
// does not, nil when trusted or there is nothing.
func untrusted(r *changes.Repo) []string {
	if r.Trusted() {
		return nil
	}
	return r.Commands
}

// TrustRepo lets git run the commands the config of the tab's repository,
// or of one under its folder (repo as FileDiff takes it), names: the ones
// Changes listed as untrusted, compared again so that what the user saw is
// what is trusted. Saved until those commands change.
func (s *OmpService) TrustRepo(id, repo string, commands []string) error {
	r, err := s.repo(id, repo)
	if err != nil {
		return err
	}
	want := strings.Join(r.Commands, "\n")
	if len(r.Commands) == 0 || strings.Join(commands, "\n") != want {
		return errors.New("the repository's config changed: look at it again")
	}
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	if s.state.TrustedRepos == nil {
		s.state.TrustedRepos = map[string]string{}
	}
	s.state.TrustedRepos[r.Root] = want
	s.state.save()
	return nil
}
