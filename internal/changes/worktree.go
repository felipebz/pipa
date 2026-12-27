package changes

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
)

// ErrNotLinked: the working tree is not a linked one that can be left for its
// repository's main one.
var ErrNotLinked = errors.New("not a linked git worktree")

// removeTimeout bounds the removal: folders of dependencies take long to delete.
const removeTimeout = 10 * time.Minute

// Worktree is a linked working tree, and all that says whether it can go.
type Worktree struct {
	// Root is its top folder, Main the one of its repository's main working tree.
	Root string `json:"root"`
	Main string `json:"main"`
	// Branch is the one checked out, "" when Detached; Head is the commit.
	Branch string `json:"branch"`
	Head   string `json:"head"`
	// Changed are the files that differ from HEAD and the untracked ones, whole
	// folders in one entry; Hidden, those that differ and git was told not to
	// look at (skip-worktree, assume-unchanged): it would delete them unsaid.
	Changed Paths `json:"changed"`
	Hidden  Paths `json:"hidden"`
	// Ignored is what .gitignore and the like leave out, whole folders in one
	// entry: git deletes it without a word.
	Ignored Paths `json:"ignored"`
	// Detached: commits made here may be on no branch.
	Detached bool `json:"detached"`
	// Locked is by `git worktree lock`, with its reason if it has one.
	Locked     bool   `json:"locked"`
	LockReason string `json:"lockReason"`
	// Submodules: it has some of its own, with which git does not remove it.
	Submodules bool `json:"submodules"`
	// Inner are the repository's other working trees inside this one.
	Inner []string `json:"inner"`
	// Print identifies all of it: what the user agreed to remove.
	Print string `json:"print"`
}

// Paths are the first entries of a list, folders ending in "/", and how many there are.
type Paths struct {
	First []string `json:"first"`
	Count int      `json:"count"`
}

// shownPaths is how many entries of a list are told.
const shownPaths = 6

func pathsOf(all []string) Paths {
	return Paths{First: append([]string{}, all[:min(len(all), shownPaths)]...), Count: len(all)}
}

// Blocked reports whether something in it keeps it from being removed.
func (w Worktree) Blocked() bool {
	return w.Changed.Count > 0 || w.Hidden.Count > 0 || w.Detached || w.Locked || w.Submodules || len(w.Inner) > 0
}

// Main is the top folder of the main working tree when this one is linked to
// it, "" for any other: a main one, a submodule, or one of a bare repository.
func (r *Repo) Main(ctx context.Context) (string, error) {
	out, err := r.git(ctx, "rev-parse", "--git-dir", "--git-common-dir")
	if err != nil {
		return "", err
	}
	own, common, _ := strings.Cut(strings.TrimRight(string(out), "\r\n"), "\n")
	if sameFile(r.abs(own), r.abs(common)) {
		return "", nil
	}
	trees, err := r.worktrees(ctx)
	if err != nil || len(trees) == 0 {
		return "", err
	}
	// The first is the main one. Of a submodule's repository git names the
	// repository itself there, from which it tells the folder; a bare one has none.
	main, err := Root(ctx, trees[0].path)
	if err != nil || trees[0].bare || sameFile(main, r.Root) {
		return "", nil
	}
	return main, nil
}

// abs is a path git told, which may be from the root.
func (r *Repo) abs(p string) string {
	p = filepath.FromSlash(strings.TrimSpace(p))
	if !filepath.IsAbs(p) {
		p = filepath.Join(r.Root, p)
	}
	return p
}

func sameFile(a, b string) bool {
	sa, err := os.Stat(a)
	if err != nil {
		return false
	}
	sb, err := os.Stat(b)
	return err == nil && os.SameFile(sa, sb)
}

// tree is an entry of `git worktree list`.
type tree struct {
	path, head, branch     string
	bare, detached, locked bool
	reason                 string
}

// worktrees lists the repository's working trees, the main one first. Without
// -z, which git has since 2.36: a path with a line break is then none.
func (r *Repo) worktrees(ctx context.Context) ([]tree, error) {
	out, err := r.git(ctx, "worktree", "list", "--porcelain")
	if err != nil {
		return nil, err
	}
	var trees []tree
	for line := range strings.Lines(string(out)) {
		key, value, _ := strings.Cut(strings.TrimRight(line, "\r\n"), " ")
		if key == "worktree" {
			trees = append(trees, tree{path: filepath.FromSlash(value)})
			continue
		}
		if len(trees) == 0 {
			continue
		}
		t := &trees[len(trees)-1]
		switch key {
		case "HEAD":
			t.head = value
		case "branch":
			t.branch = strings.TrimPrefix(value, "refs/heads/")
		case "bare":
			t.bare = true
		case "detached":
			t.detached = true
		case "locked":
			t.locked, t.reason = true, value
			if s, err := strconv.Unquote(value); err == nil {
				t.reason = s
			}
		}
	}
	return trees, nil
}

// Worktree reads the working tree as one to be removed; ErrNotLinked when it
// is not a linked one.
func (r *Repo) Worktree(ctx context.Context) (Worktree, error) {
	main, err := r.Main(ctx)
	if err != nil {
		return Worktree{}, err
	}
	trees, err := r.worktrees(ctx)
	if err != nil {
		return Worktree{}, err
	}
	at := slices.IndexFunc(trees, func(t tree) bool { return sameFile(t.path, r.Root) })
	if main == "" || at < 0 {
		return Worktree{}, ErrNotLinked
	}
	own := trees[at]
	w := Worktree{Root: r.Root, Main: main, Branch: own.branch, Head: own.head, Detached: own.detached, Locked: own.locked, LockReason: own.reason, Inner: []string{}}
	for i, t := range trees {
		if i != at && inside(r.Root, t.path) {
			w.Inner = append(w.Inner, t.path)
		}
	}

	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--untracked-files=normal", "--ignored=traditional")
	if err != nil {
		return Worktree{}, err
	}
	_, files, ignored := parseStatus(out)
	var changed []string
	for _, f := range files {
		if f.Nested {
			f.Path += "/"
		}
		changed = append(changed, f.Path)
	}
	hidden, submodules, err := r.unseen(ctx)
	if err != nil {
		return Worktree{}, err
	}
	// Where git keeps a worktree's own submodules: with it, git refuses.
	modules, err := r.git(ctx, "rev-parse", "--git-path", "modules")
	if err != nil {
		return Worktree{}, err
	}
	if st, err := os.Stat(r.abs(string(modules))); err == nil && st.IsDir() {
		submodules = true
	}
	w.Submodules = submodules
	w.Changed, w.Hidden, w.Ignored = pathsOf(changed), pathsOf(hidden), pathsOf(ignored)
	h := sha256.New()
	fmt.Fprintf(h, "%q %q %q %q %t %t %q %t\n%q\n%q\n%q\n%q", w.Root, w.Main, w.Branch, w.Head, w.Detached, w.Locked, w.LockReason, w.Submodules, w.Inner, changed, hidden, ignored)
	w.Print = hex.EncodeToString(h.Sum(nil))
	return w, nil
}

// inside reports whether p, which exists, is under dir, links followed.
func inside(dir, p string) bool {
	real, err := filepath.EvalSymlinks(p)
	if err != nil {
		return false
	}
	if d, err := filepath.EvalSymlinks(dir); err == nil {
		dir = d
	}
	rel, err := filepath.Rel(dir, real)
	return err == nil && rel != "." && filepath.IsLocal(rel)
}

// unseen finds what git's status does not tell: the files the index says not to
// look at whose content is another one, and whether submodules are checked out.
func (r *Repo) unseen(ctx context.Context) (hidden []string, submodules bool, err error) {
	out, err := r.git(ctx, "ls-files", "-s", "-v", "-z")
	if err != nil {
		return nil, false, err
	}
	var ask []string
	was := map[string]string{}
	for rec := range bytes.SplitSeq(out, []byte{0}) {
		// tag SP mode SP hash SP stage TAB path
		info, name, ok := strings.Cut(string(rec), "\t")
		f := strings.Fields(info)
		if !ok || len(f) != 4 {
			continue
		}
		tag, mode, hash := f[0], f[1], f[2]
		if mode == "160000" {
			submodules = submodules || isWorkTree(filepath.Join(r.Root, filepath.FromSlash(name)))
			continue
		}
		// S: skip-worktree; in lower case: assume-unchanged.
		if tag != "S" && tag == strings.ToUpper(tag) {
			continue
		}
		st, err := os.Lstat(filepath.Join(r.Root, filepath.FromSlash(name)))
		switch {
		case err != nil:
			// Not on disk, as in a sparse checkout: nothing to lose.
		case !st.Mode().IsRegular() || strings.ContainsAny(name, "\r\n"):
			hidden = append(hidden, name)
		default:
			ask = append(ask, name)
			was[name] = hash
		}
	}
	if len(ask) == 0 {
		return hidden, submodules, nil
	}
	out, err = r.gitInput(ctx, strings.NewReader(strings.Join(ask, "\n")+"\n"), "hash-object", "--stdin-paths")
	if err != nil {
		return nil, false, err
	}
	now := strings.Fields(string(out))
	for i, name := range ask {
		if i >= len(now) || now[i] != was[name] {
			hidden = append(hidden, name)
		}
	}
	return hidden, submodules, nil
}

// Remove has git remove the linked working tree w, from its main one, and
// nothing else: without --force, git refuses one with changes or locked.
//
// On an error, listed says whether git still has it as a worktree: when it
// cannot delete all of the folder it forgets it all the same, and the rest stays.
func (r *Repo) Remove(ctx context.Context, w Worktree) (listed bool, err error) {
	ctx, cancel := context.WithTimeout(ctx, removeTimeout)
	defer cancel()
	// git looks at this one's changes again from there, with the config of both.
	guard := r.guard
	if !r.trusted {
		_, theirs, _, err := localCommands(ctx, w.Main)
		if err != nil {
			return true, err
		}
		guard = append(theirs, guard...)
	}
	if _, err = runIn(ctx, w.Main, nil, guard, "worktree", "remove", "--", w.Root); err == nil {
		return false, nil
	}
	trees, listErr := (&Repo{Root: w.Main}).worktrees(context.WithoutCancel(ctx))
	return listErr != nil || slices.ContainsFunc(trees, func(t tree) bool { return sameFile(t.path, w.Root) }), err
}
