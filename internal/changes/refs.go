package changes

import (
	"context"
	"errors"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"unicode"
)

// maxCommits is how many of the last commits Refs lists.
const maxCommits = 20

// Refs is what of a repository a prompt can mention, by omp's git:// addresses.
type Refs struct {
	// Uncommitted counts the tracked files that differ from HEAD, staged or
	// not: what git://diff shows, without the new files git does not track.
	Uncommitted int `json:"uncommitted"`
	// Staged counts those with something in the index.
	Staged int `json:"staged"`
	// Base is the default branch, "" when it is the one checked out, or not known.
	Base string `json:"base"`
	// Branches are the local ones, the last changed first.
	Branches []string `json:"branches"`
	Commits  []Commit `json:"commits"`
}

// Commit is one of the last commits: its short hash and first line.
type Commit struct {
	Sha   string `json:"sha"`
	Title string `json:"title"`
}

// Refs reads what there is to mention, leaving out the names an address
// cannot have.
func (r *Repo) Refs(ctx context.Context) (Refs, error) {
	refs := Refs{Branches: []string{}, Commits: []Commit{}}
	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=no")
	if err != nil {
		return refs, err
	}
	head, files, _ := parseStatus(out)
	refs.Uncommitted = len(files)
	for _, f := range files {
		if f.Staged {
			refs.Staged++
		}
	}
	if out, err = r.git(ctx, "for-each-ref", "--sort=-committerdate", "--format=%(refname)", "refs/heads"); err != nil {
		return refs, err
	}
	var all []string
	for line := range strings.Lines(string(out)) {
		all = append(all, strings.TrimPrefix(strings.TrimRight(line, "\r\n"), "refs/heads/"))
	}
	base, err := r.defaultBranch(ctx, all)
	if err != nil {
		return refs, err
	}
	// staged and unstaged are diffs of their own.
	if base != head && addressable(base) && base != "staged" && base != "unstaged" {
		refs.Base = base
	}
	for _, b := range all {
		if addressable(b) {
			refs.Branches = append(refs.Branches, b)
		}
	}
	if r.base != "HEAD" {
		return refs, nil // no commit yet
	}
	// log.showSignature would have git run the program the config names.
	if out, err = r.git(ctx, "log", "-n", strconv.Itoa(maxCommits), "--no-show-signature", "--no-patch", "--format=%h %s"); err != nil {
		return refs, err
	}
	for line := range strings.Lines(string(out)) {
		sha, title, _ := strings.Cut(strings.TrimRight(line, "\r\n"), " ")
		refs.Commits = append(refs.Commits, Commit{Sha: sha, Title: title})
	}
	return refs, nil
}

// defaultBranch is the one origin has as its own, under its local name when
// there is one; without an origin that says it, main or master. "" for none.
func (r *Repo) defaultBranch(ctx context.Context, local []string) (string, error) {
	out, err := r.git(ctx, "symbolic-ref", "-q", "refs/remotes/origin/HEAD")
	if err == nil {
		name := strings.TrimPrefix(strings.TrimSpace(string(out)), "refs/remotes/origin/")
		if !slices.Contains(local, name) {
			name = "origin/" + name
		}
		return name, nil
	}
	// With -q git says by its exit alone that there is none.
	var exit *exec.ExitError
	if !errors.As(err, &exit) || exit.ExitCode() != 1 {
		return "", err
	}
	for _, name := range []string{"main", "master"} {
		if slices.Contains(local, name) {
			return name, nil
		}
	}
	return "", nil
}

// addressable tells whether omp reads the whole name in an address: it ends
// one at spaces, quotes, parentheses and angle brackets, drops the
// punctuation at its end, and takes % and # as a URL does.
func addressable(name string) bool {
	return name != "" &&
		!strings.ContainsFunc(name, func(c rune) bool {
			return unicode.IsSpace(c) || unicode.IsControl(c) || strings.ContainsRune("\"'`()<>%#?\ufeff", c)
		}) &&
		!strings.ContainsRune(".,;:!?)]}", rune(name[len(name)-1]))
}
