package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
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
	// Branch is the one checked out, or a short commit hash.
	Branch string `json:"branch,omitempty"`
	// Main is the top folder of the repository's main working tree when this is
	// one linked to it (git worktree), else "".
	Main string `json:"main,omitempty"`
	// Repos are the repositories under a folder that is not in one, then
	// those of the folders added to the conversation, clean ones included:
	// what is inside them is theirs, not the agent's edits.
	Repos []NestedRepo `json:"repos,omitempty"`
	// Links are folders reached through a link, with where each leads (an
	// added one, the top of the tab's repository): git tells real paths, the
	// agent may name either.
	Links map[string]string `json:"links,omitempty"`
}

// NestedRepo is a repository listed beside the tab's own, or in its absence,
// and what changed in it.
type NestedRepo struct {
	// Dir is its key: its folder relative to the tab's, with forward
	// slashes, or its Root so written when it is Outside.
	Dir string `json:"dir"`
	// Outside: it comes from a folder added to the conversation and is not
	// under the tab's folder, or that one is in a repository itself.
	Outside bool           `json:"outside,omitempty"`
	Root    string         `json:"root"`
	Branch  string         `json:"branch"`
	Files   []changes.File `json:"files"`
	// Untrusted is as ChangeList's.
	Untrusted []string `json:"untrusted,omitempty"`
	// Error is git's when it could not read the repository.
	Error string `json:"error,omitempty"`
}

// nestedRepos keeps, per tab, the repositories the last Changes listed beside
// the tab's own: their roots by key (NestedRepo.Dir).
type nestedRepos struct {
	mu   sync.Mutex
	seq  uint64
	tabs map[string]listedRepos
}

type listedRepos struct {
	seq   uint64
	roots map[string]string
}

// begin numbers a read of the changes.
func (n *nestedRepos) begin() uint64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.seq++
	return n.seq
}

// set keeps what a read listed, unless one started later was kept already.
func (n *nestedRepos) set(id string, seq uint64, roots map[string]string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.tabs[id].seq > seq {
		return
	}
	if n.tabs == nil {
		n.tabs = map[string]listedRepos{}
	}
	n.tabs[id] = listedRepos{seq, roots}
}

func (n *nestedRepos) root(id, dir string) (string, bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	root, ok := n.tabs[id].roots[dir]
	return root, ok
}

// clear drops what the reads begun so far list: the tab's folder is another one.
func (n *nestedRepos) clear(id string) {
	n.set(id, n.begin(), nil)
}

func (n *nestedRepos) forget(id string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	delete(n.tabs, id)
}

// Changes lists the files of the tab's repository that differ from HEAD; for
// a folder that is not in a repository, those of each one found under it.
// dirs are the folders added to the conversation: the repositories they are
// in, or have under them, are listed too, each once.
func (s *OmpService) Changes(id string, dirs []string) (ChangeList, error) {
	t, err := s.localTab(id)
	if err != nil {
		return ChangeList{}, err
	}
	ctx := context.Background()
	seq := s.nested.begin()
	// The conversation may move while this reads: all of it is of one folder.
	cwd := t.Cwd()
	list := ChangeList{Files: []changes.File{}}
	others := repoList{s: s, seen: map[string]bool{}}
	r, err := s.openRepo(ctx, cwd)
	switch {
	case errors.Is(err, changes.ErrNotRepo):
		// A folder on another machine is not searched: listing it would reach the host.
		if !networkPath(cwd, cwd) {
			others.cwd = realPath(cwd)
			others.under(cwd)
		}
	case err != nil:
		return ChangeList{}, err
	default:
		branch, files, err := r.Status(ctx)
		if err != nil {
			return ChangeList{}, err
		}
		if files != nil {
			list.Files = files
		}
		list.Repo, list.Root, list.Branch, list.Untrusted = true, r.Root, branch, untrusted(r)
		if rel, err := filepath.Rel(r.Root, realPath(cwd)); err == nil && rel != "." {
			list.Prefix = filepath.ToSlash(rel)
		}
		others.seen[realPath(r.Root)] = true
		// Only an entry of a menu depends on it: git failing there costs no list.
		list.Main, _ = r.Main(ctx)
	}
	link := func(dir, real string) {
		if dir == real {
			return
		}
		if list.Links == nil {
			list.Links = map[string]string{}
		}
		list.Links[filepath.ToSlash(dir)] = filepath.ToSlash(real)
	}
	if list.Prefix != "" {
		// The tab's folder reached through a link: so is the rest of its repository.
		if top, ok := strings.CutSuffix(filepath.ToSlash(filepath.Clean(cwd)), "/"+list.Prefix); ok {
			if top := filepath.FromSlash(top); realPath(top) == realPath(r.Root) {
				link(top, r.Root)
			}
		}
	}
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) || networkPath(dir, dir) {
			continue
		}
		others.added(ctx, dir)
		link(filepath.Clean(dir), realPath(dir))
	}
	// A repository inside another that is listed itself is not an entry of that one too.
	list.Files = others.withoutListed(list.Root, list.Files)
	roots := make(map[string]string, len(others.repos))
	for i := range others.repos {
		n := &others.repos[i]
		n.Files = others.withoutListed(n.Root, n.Files)
		roots[n.Dir] = n.Root
	}
	list.Repos = others.repos
	s.nested.set(id, seq, roots)
	return list, nil
}

// repoList gathers the repositories Changes lists beside the tab's own, each once.
type repoList struct {
	s *OmpService
	// cwd is the tab's folder when it is not in a repository, else "": then
	// no other repository counts as under it.
	cwd string
	// seen are the roots listed, the tab's own included, as realPath has them.
	seen  map[string]bool
	repos []NestedRepo
}

// entries are the repositories of these roots not listed yet, to be read.
func (l *repoList) entries(roots ...string) []NestedRepo {
	var out []NestedRepo
	for _, root := range roots {
		root = realPath(root)
		if l.seen[root] {
			continue
		}
		l.seen[root] = true
		n := NestedRepo{Dir: filepath.ToSlash(root), Root: root, Outside: true}
		if l.cwd != "" {
			if rel, err := filepath.Rel(l.cwd, root); err == nil && filepath.IsLocal(rel) {
				n.Dir, n.Outside = filepath.ToSlash(rel), false
			}
		}
		out = append(out, n)
	}
	return out
}

// added lists the repositories of a folder added to the conversation, found
// as the tab's are: the one it is in, else those under it.
func (l *repoList) added(ctx context.Context, dir string) {
	root, err := changes.Root(ctx, dir)
	if errors.Is(err, changes.ErrNotRepo) {
		l.under(dir)
		return
	}
	if err != nil {
		// Gone since it was added: there is nothing to list. Else git refused it, and says why.
		if _, gone := os.Stat(dir); gone != nil {
			return
		}
		root = dir
	}
	level := l.entries(root)
	l.s.readRepos(level)
	l.repos = append(l.repos, level...)
}

// under lists the repositories under a folder that is not in one. A
// repository of its own that one of them holds untracked (git lists only its
// folder) is read as one more, in its place.
func (l *repoList) under(dir string) {
	from := len(l.repos)
	roots := changes.Discover(dir)
	// Each level reads the repositories the one before found inside its own,
	// as deep as discovery looks.
	for depth := 0; depth < changes.MaxDepth && len(roots) > 0; depth++ {
		level := l.entries(roots...)
		l.s.readRepos(level)
		roots = nil
		for i := range level {
			n := &level[i]
			files := n.Files[:0]
			for _, f := range n.Files {
				if f.Nested {
					roots = append(roots, filepath.Join(n.Root, filepath.FromSlash(f.Path)))
				} else {
					files = append(files, f)
				}
			}
			n.Files = files
		}
		l.repos = append(l.repos, level...)
	}
	found := l.repos[from:]
	sort.Slice(found, func(i, j int) bool { return found[i].Dir < found[j].Dir })
}

// withoutListed leaves out of a repository's files the repositories inside it that are listed themselves.
func (l *repoList) withoutListed(root string, files []changes.File) []changes.File {
	return slices.DeleteFunc(files, func(f changes.File) bool {
		return f.Nested && l.seen[realPath(filepath.Join(root, filepath.FromSlash(f.Path)))]
	})
}

// realPath is a folder's path without links, which tells whether two are the
// same; as it came when it cannot be read.
func realPath(p string) string {
	if real, err := filepath.EvalSymlinks(p); err == nil {
		return real
	}
	return filepath.Clean(p)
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
// own repository, else the key of one listed beside it (NestedRepo.Dir); path
// is relative to that repository's root.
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
// the files of a repository under it have its folder before their paths. A
// repository outside the tab's folder has a patch of its own, from its root.
// The clipboard is set natively: the page may only write to it within a
// click, which reading the patch outlasts.
func (s *OmpService) CopyPatch(id string, files []RepoFiles) error {
	patch, err := s.patch(id, files)
	if err != nil {
		return err
	}
	if !application.Get().Clipboard.SetText(patch) {
		return errors.New("the clipboard refused the patch")
	}
	return nil
}

func (s *OmpService) patch(id string, files []RepoFiles) (string, error) {
	var b strings.Builder
	for _, f := range files {
		r, err := s.repo(id, f.Repo)
		if err != nil {
			return "", err
		}
		under := ""
		if filepath.IsAbs(filepath.FromSlash(f.Repo)) {
			// Its paths are from its own root: beside others, no folder would take them all.
			if len(files) > 1 {
				return "", fmt.Errorf("%s is outside the tab's folder: its patch is its own", f.Repo)
			}
		} else if f.Repo != "" {
			under = f.Repo + "/"
		}
		patch, err := r.Patch(context.Background(), f.Paths, under)
		if err != nil {
			return "", err
		}
		b.WriteString(patch)
	}
	return b.String(), nil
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

// repo opens the tab's repository, or one that the last Changes listed beside
// it: no other folder is taken.
func (s *OmpService) repo(id, dir string) (*changes.Repo, error) {
	t, err := s.localTab(id)
	if err != nil {
		return nil, err
	}
	if dir == "" {
		return s.openRepo(context.Background(), t.Cwd())
	}
	root, ok := s.nested.root(id, dir)
	if !ok {
		return nil, fmt.Errorf("%s is not a repository of the tab's folders", dir)
	}
	return s.openRepo(context.Background(), root)
}

// GitRefs is what of the repository the tab's folder is in a prompt can
// mention; Repo is false when it is in none.
type GitRefs struct {
	Repo bool `json:"repo"`
	changes.Refs
}

// GitRefs reads the repository of the tab's folder for the @ list.
func (s *OmpService) GitRefs(id string) (GitRefs, error) {
	t, err := s.localTab(id)
	if err != nil {
		return GitRefs{}, err
	}
	ctx := context.Background()
	r, err := s.openRepo(ctx, t.Cwd())
	if errors.Is(err, changes.ErrNotRepo) {
		return GitRefs{}, nil
	}
	if err != nil {
		return GitRefs{}, err
	}
	refs, err := r.Refs(ctx)
	return GitRefs{Repo: true, Refs: refs}, err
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
