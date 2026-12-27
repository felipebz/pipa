// Package changes reads what changed in a git working tree: the files that
// differ from HEAD, staged or not, and each file's diff.
package changes

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/sysenv"
)

// ErrNotRepo: the folder is not inside a git working tree.
var ErrNotRepo = errors.New("not a git repository")

// MaxDiffBytes caps a diff (and an untracked file read for one); a larger
// one is reported as too large instead.
const MaxDiffBytes = 512 << 10

// timeout bounds every git call: a refresh must not hang the panel.
const timeout = 10 * time.Second

// File is one changed file, compared with HEAD.
type File struct {
	// Path is relative to the repository root, with forward slashes.
	Path string `json:"path"`
	// OldPath is the path before a rename.
	OldPath string `json:"oldPath,omitempty"`
	// Status is "modified", "added", "deleted", "renamed" or "untracked".
	Status string `json:"status"`
	// Staged and Unstaged tell where the change sits: the index, the working tree, or both.
	Staged   bool `json:"staged"`
	Unstaged bool `json:"unstaged"`
	// Added and Deleted count lines; both are 0 for a binary file.
	Added   int  `json:"added"`
	Deleted int  `json:"deleted"`
	Binary  bool `json:"binary"`
	// Stamp is the working-tree file's size and modification time, "" when
	// it is missing: a change of stamp between two reads means the file was
	// written in between.
	Stamp string `json:"stamp"`
	// Nested: an untracked folder that is a git repository of its own, which
	// git lists as one entry, not by its files; it has no diff here.
	Nested bool `json:"nested,omitempty"`
}

// Diff is one file's diff against HEAD, in unified format.
type Diff struct {
	Path     string `json:"path"`
	Text     string `json:"text"`
	Binary   bool   `json:"binary"`
	TooLarge bool   `json:"tooLarge"`
	// Print identifies this diff: Revert takes it back, to undo only what it showed.
	Print string `json:"print"`
}

// ErrChanged: the file's diff is not the one the caller was shown.
var ErrChanged = errors.New("the file changed since its diff was shown")

// Repo is a git working tree.
type Repo struct {
	// Root is the working tree's top folder.
	Root string
	// Commands are what the repository's own config has git run while it is
	// read, as "key=value" (localCommands); git runs none of them until Trust.
	Commands []string
	// base is what changes are compared with: HEAD, or the empty tree
	// before the first commit.
	base string
	// guard is the config that keeps git from running Commands; empty once trusted.
	guard []setting
	// plainDiff: diffs skip textconv, which Commands name.
	plainDiff bool
	trusted   bool
}

// setting is one git config entry given on top of the repository's.
type setting struct{ key, value string }

// Root finds the top folder of the working tree dir is in.
func Root(ctx context.Context, dir string) (string, error) {
	out, err := git(ctx, dir, "rev-parse", "--show-toplevel")
	if err != nil {
		// git ran and said so; any other failure (no git, a refused
		// repository) is git's to report, not a folder without one.
		var exit *exec.ExitError
		if errors.As(err, &exit) && strings.Contains(err.Error(), "not a git repository") {
			return "", ErrNotRepo
		}
		return "", err
	}
	return filepath.Clean(filepath.FromSlash(strings.TrimSpace(string(out)))), nil
}

// Open finds the working tree dir is in.
func Open(ctx context.Context, dir string) (*Repo, error) {
	root, err := Root(ctx, dir)
	if err != nil {
		return nil, err
	}
	r := &Repo{Root: root}
	if r.Commands, r.guard, r.plainDiff, err = localCommands(ctx, r.Root); err != nil {
		return nil, err
	}
	if _, err := r.git(ctx, "rev-parse", "--verify", "-q", "HEAD"); err == nil {
		r.base = "HEAD"
	} else {
		// No commit yet: compare with the empty tree, whatever the hash format.
		tree, err := r.gitInput(ctx, nil, "hash-object", "-t", "tree", "--stdin")
		if err != nil {
			return nil, err
		}
		r.base = strings.TrimSpace(string(tree))
	}
	return r, nil
}

// Files lists the files that differ from the base, staged or not, untracked
// ones included, sorted by path.
func (r *Repo) Files(ctx context.Context) ([]File, error) {
	_, files, err := r.Status(ctx)
	return files, err
}

// Status is the branch checked out (a short commit hash when detached) and
// the files Files lists.
func (r *Repo) Status(ctx context.Context) (string, []File, error) {
	out, err := r.git(ctx, "status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all")
	if err != nil {
		return "", nil, err
	}
	branch, files, _ := parseStatus(out)
	counts, err := r.numstat(ctx)
	if err != nil {
		return "", nil, err
	}
	for i := range files {
		f := &files[i]
		if abs, err := r.Resolve(f.Path); err == nil {
			if info, err := os.Lstat(abs); err == nil {
				f.Stamp = strconv.FormatInt(info.Size(), 10) + ":" + strconv.FormatInt(info.ModTime().UnixNano(), 10)
			}
		}
		if f.Status == "untracked" && !f.Nested {
			f.Added, f.Binary = r.untrackedLines(f.Path)
			continue
		}
		if c, ok := counts[f.Path]; ok {
			f.Added, f.Deleted, f.Binary = c.added, c.deleted, c.binary
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	return branch, files, nil
}

// parseStatus reads `git status --porcelain=v2 -z --branch`: the branch, the
// files and, when asked for, the ignored paths, a folder's ending in "/".
func parseStatus(out []byte) (string, []File, []string) {
	var files []File
	var ignored []string
	var head, oid string
	fields := bytes.Split(out, []byte{0})
	for i := 0; i < len(fields); i++ {
		rec := string(fields[i])
		if rec == "" {
			continue
		}
		switch rec[0] {
		case '#':
			if v, ok := strings.CutPrefix(rec, "# branch.head "); ok {
				head = v
			} else if v, ok := strings.CutPrefix(rec, "# branch.oid "); ok {
				oid = v
			}
		case '!':
			ignored = append(ignored, rec[2:])
		case '?':
			if p, ok := strings.CutSuffix(rec[2:], "/"); ok {
				// With every untracked file listed, a folder is listed only when it is a repository.
				files = append(files, File{Path: p, Status: "untracked", Unstaged: true, Nested: true})
			} else {
				files = append(files, File{Path: rec[2:], Status: "untracked", Unstaged: true})
			}
		case '1', 'u':
			// 1 XY sub mH mI mW hH hI path; u XY sub m1 m2 m3 mW h1 h2 h3 path
			n := 9
			if rec[0] == 'u' {
				n = 11
			}
			parts := strings.SplitN(rec, " ", n)
			if len(parts) < n {
				continue
			}
			xy := parts[1]
			files = append(files, File{Path: parts[n-1], Status: statusOf(xy), Staged: xy[0] != '.', Unstaged: xy[1] != '.'})
		case '2':
			// 2 XY sub mH mI mW hH hI Xscore path, then the original path as the next field
			parts := strings.SplitN(rec, " ", 10)
			if len(parts) < 10 || i+1 >= len(fields) {
				continue
			}
			i++
			xy := parts[1]
			files = append(files, File{Path: parts[9], OldPath: string(fields[i]), Status: "renamed", Staged: xy[0] != '.', Unstaged: xy[1] != '.'})
		}
	}
	if head == "(detached)" {
		head = ""
		if oid != "(initial)" && len(oid) >= 7 {
			head = oid[:7]
		}
	}
	return head, files, ignored
}

// statusOf sums up a file's index and working-tree states (XY) against HEAD.
func statusOf(xy string) string {
	switch {
	case xy[0] == 'A':
		return "added"
	case xy[0] == 'D' || xy[1] == 'D':
		return "deleted"
	case xy[0] == 'R' || xy[0] == 'C':
		return "renamed"
	}
	return "modified"
}

type lineCount struct {
	added, deleted int
	binary         bool
}

// numstat counts the lines each tracked file changed against the base,
// staged and unstaged together, keyed by the new path.
func (r *Repo) numstat(ctx context.Context) (map[string]lineCount, error) {
	out, err := r.git(ctx, "diff", r.base, "--numstat", "-z", "-M", "--no-ext-diff", "--no-color", "--")
	if err != nil {
		return nil, err
	}
	counts := map[string]lineCount{}
	fields := bytes.Split(out, []byte{0})
	for i := 0; i < len(fields); i++ {
		rec := string(fields[i])
		if rec == "" {
			continue
		}
		parts := strings.SplitN(rec, "\t", 3)
		if len(parts) < 3 {
			continue
		}
		path := parts[2]
		if path == "" && i+2 < len(fields) {
			// A rename: the old and new paths follow as their own fields.
			path = string(fields[i+2])
			i += 2
		}
		c := lineCount{binary: parts[0] == "-"}
		if !c.binary {
			c.added, _ = strconv.Atoi(parts[0])
			c.deleted, _ = strconv.Atoi(parts[1])
		}
		counts[path] = c
	}
	return counts, nil
}

// untrackedLines counts a new file's lines, or reports it binary.
func (r *Repo) untrackedLines(path string) (int, bool) {
	abs, err := r.Resolve(path)
	if err != nil {
		return 0, false
	}
	if info, err := os.Lstat(abs); err != nil || !info.Mode().IsRegular() || info.Size() > MaxDiffBytes {
		return 0, false
	}
	data, binary, err := readSmall(abs)
	if err != nil || binary {
		return 0, binary
	}
	return countLines(data), false
}

// Diff is a file's diff against the base: git's for a tracked file (with
// the old path of a rename), a whole-file addition for an untracked one.
func (r *Repo) Diff(ctx context.Context, path string) (Diff, error) {
	d, err := r.diff(ctx, path)
	if err != nil {
		return d, err
	}
	abs, _ := r.Resolve(path)
	d.Print = printOf(d, abs)
	return d, nil
}

// printOf hashes what a diff shows: its text, and for a file it cannot show
// (binary, too large) the file's own bytes.
func printOf(d Diff, abs string) string {
	h := sha256.New()
	fmt.Fprintf(h, "%t %t %d\n%s", d.Binary, d.TooLarge, len(d.Text), d.Text)
	if d.Binary || d.TooLarge {
		if f, err := os.Open(abs); err == nil {
			_, _ = io.Copy(h, f)
			f.Close()
		}
	}
	return hex.EncodeToString(h.Sum(nil))
}

func (r *Repo) diff(ctx context.Context, path string) (Diff, error) {
	d := Diff{Path: path}
	abs, err := r.Resolve(path)
	if err != nil {
		return d, err
	}
	files, err := r.Files(ctx)
	if err != nil {
		return d, err
	}
	var file *File
	for i := range files {
		if files[i].Path == path {
			file = &files[i]
			break
		}
	}
	if file == nil {
		return d, fmt.Errorf("%s has no changes", path)
	}
	if file.Nested {
		return d, nestedErr(path)
	}
	if file.Status == "untracked" {
		return untrackedDiff(d, abs)
	}
	if file.Binary {
		d.Binary = true
		return d, nil
	}
	args := []string{"diff", r.base, "-M", "--no-ext-diff", "--no-color", "--", path}
	if file.OldPath != "" {
		args = append(args, file.OldPath)
	}
	out, err := r.git(ctx, args...)
	if err != nil {
		return d, err
	}
	if len(out) > MaxDiffBytes {
		d.TooLarge = true
		return d, nil
	}
	d.Text = string(out)
	return d, nil
}

// untrackedDiff shows a new file as all added lines.
func untrackedDiff(d Diff, abs string) (Diff, error) {
	info, err := os.Lstat(abs)
	if err != nil {
		return d, err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		// A link is shown by its target, never followed out of the repository.
		target, err := os.Readlink(abs)
		if err != nil {
			return d, err
		}
		d.Text = "@@ -0,0 +1,1 @@\n+" + target + "\n"
		return d, nil
	}
	if info.Size() > MaxDiffBytes {
		d.TooLarge = true
		return d, nil
	}
	data, binary, err := readSmall(abs)
	if err != nil {
		return d, err
	}
	if binary {
		d.Binary = true
		return d, nil
	}
	text := string(data)
	n := countLines(data)
	var b strings.Builder
	fmt.Fprintf(&b, "@@ -0,0 +1,%d @@\n", n)
	for _, line := range strings.SplitAfter(text, "\n") {
		if line == "" {
			continue
		}
		b.WriteString("+")
		b.WriteString(line)
		if !strings.HasSuffix(line, "\n") {
			b.WriteString("\n\\ No newline at end of file\n")
		}
	}
	d.Text = b.String()
	return d, nil
}

// Patch is a patch of the given files' changes against the base, binary
// ones included, that `git apply` takes: git's diff for tracked files (a
// rename with its old path), a new-file diff for untracked ones. Every path
// must be one Files lists. under, "" or a folder ending in "/", goes before
// every path in the patch: it applies from the folder that holds the
// repository as that folder.
func (r *Repo) Patch(ctx context.Context, paths []string, under string) (string, error) {
	files, err := r.Files(ctx)
	if err != nil {
		return "", err
	}
	byPath := make(map[string]File, len(files))
	for _, f := range files {
		byPath[f.Path] = f
	}
	tracked := []string{}
	var untracked []string
	for _, p := range paths {
		if _, err := r.Resolve(p); err != nil {
			return "", err
		}
		f, ok := byPath[p]
		switch {
		case !ok:
			return "", fmt.Errorf("%s has no changes", p)
		case f.Nested:
			return "", nestedErr(p)
		case f.Status == "untracked":
			untracked = append(untracked, p)
		default:
			tracked = append(tracked, p)
			if f.OldPath != "" {
				tracked = append(tracked, f.OldPath)
			}
		}
	}
	var b strings.Builder
	prefixes := []string{"--src-prefix=a/" + under, "--dst-prefix=b/" + under}
	if len(tracked) > 0 {
		args := append(append([]string{"diff", r.base, "--binary", "-M", "--no-ext-diff", "--no-color"}, prefixes...), "--")
		args = append(args, tracked...)
		out, err := r.git(ctx, args...)
		if err != nil {
			return "", err
		}
		b.Write(out)
	}
	for _, p := range untracked {
		// --no-index exits 1 when the files differ, which they always do here;
		// git reads /dev/null as no file on every system.
		out, err := r.git(ctx, append(append([]string{"diff", "--no-index", "--binary", "--no-ext-diff", "--no-color"}, prefixes...), "--", "/dev/null", p)...)
		var exit *exec.ExitError
		if err != nil && !(errors.As(err, &exit) && exit.ExitCode() == 1) {
			return "", err
		}
		b.Write(out)
	}
	return b.String(), nil
}

// Revert undoes a file's changes: a tracked file goes back to the base,
// in the index and the working tree; a file the base does not have (untracked
// or newly added) leaves the index and goes to trash, so it can be recovered.
// A modified or renamed file puts a copy of what it holds now in the trash
// first, under its own name: no copy, no revert. print is the Diff's: if the
// file's diff is no longer that one, nothing is undone (ErrChanged).
func (r *Repo) Revert(ctx context.Context, path, print string, trash func(string) error) error {
	abs, err := r.Resolve(path)
	if err != nil {
		return err
	}
	files, err := r.Files(ctx)
	if err != nil {
		return err
	}
	for _, f := range files {
		if f.Path != path {
			continue
		}
		if f.Nested {
			return nestedErr(path)
		}
		d, err := r.Diff(ctx, path)
		if err != nil {
			return err
		}
		if d.Print != print {
			return ErrChanged
		}
		switch f.Status {
		case "untracked":
			return trash(abs)
		case "added":
			if _, err := r.git(ctx, "rm", "--cached", "-q", "--", path); err != nil {
				return err
			}
			return trash(abs)
		case "renamed":
			if err := trashCopy(abs, trash); err != nil {
				return err
			}
			// The new path is not in the base: restoring removes it and brings the old one back.
			_, err := r.git(ctx, "restore", "--source="+r.base, "--staged", "--worktree", "--", f.OldPath, path)
			return err
		default:
			if err := trashCopy(abs, trash); err != nil {
				return err
			}
			_, err := r.git(ctx, "restore", "--source="+r.base, "--staged", "--worktree", "--", path)
			return err
		}
	}
	return fmt.Errorf("%s has no changes", path)
}

// trashCopy sends a copy of the file as it is now to the trash, under its own
// name. A file that is not on disk (deleted) has nothing to keep.
func trashCopy(abs string, trash func(string) error) error {
	info, err := os.Lstat(abs)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	dir, err := os.MkdirTemp("", "pipa-keep-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	copy := filepath.Join(dir, filepath.Base(abs))
	if info.Mode()&os.ModeSymlink != 0 {
		target, err := os.Readlink(abs)
		if err != nil {
			return err
		}
		if err := os.Symlink(target, copy); err != nil {
			return err
		}
	} else {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("%s is not a regular file", filepath.Base(abs))
		}
		src, err := os.Open(abs)
		if err != nil {
			return err
		}
		defer src.Close()
		dst, err := os.OpenFile(copy, os.O_WRONLY|os.O_CREATE|os.O_EXCL, info.Mode().Perm())
		if err != nil {
			return err
		}
		if _, err := io.Copy(dst, src); err != nil {
			dst.Close()
			return err
		}
		if err := dst.Close(); err != nil {
			return err
		}
	}
	return trash(copy)
}

// nestedErr refuses a repository of its own inside this one: what changed in
// it is not this repository's to show, copy or undo.
func nestedErr(path string) error {
	return fmt.Errorf("%s is a git repository of its own", path)
}

// Resolve turns a path relative to the root into an absolute one, refusing
// anything that leaves the repository.
func (r *Repo) Resolve(path string) (string, error) {
	if path == "" || filepath.IsAbs(path) || strings.HasPrefix(path, "/") || filepath.VolumeName(path) != "" {
		return "", fmt.Errorf("not a path in the repository: %q", path)
	}
	abs := filepath.Join(r.Root, filepath.FromSlash(path))
	rel, err := filepath.Rel(r.Root, abs)
	if err != nil || rel == "." || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("not a path in the repository: %q", path)
	}
	return abs, nil
}

// readSmall reads a file up to MaxDiffBytes and tells whether it looks
// binary (a NUL in its first 8000 bytes, as git decides).
func readSmall(path string) ([]byte, bool, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, false, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, MaxDiffBytes+1))
	if err != nil {
		return nil, false, err
	}
	head := data[:min(len(data), 8000)]
	return data, bytes.IndexByte(head, 0) >= 0, nil
}

func countLines(data []byte) int {
	n := bytes.Count(data, []byte{'\n'})
	if len(data) > 0 && data[len(data)-1] != '\n' {
		n++
	}
	return n
}

func (r *Repo) git(ctx context.Context, args ...string) ([]byte, error) {
	return r.gitInput(ctx, nil, args...)
}

func (r *Repo) gitInput(ctx context.Context, stdin io.Reader, args ...string) ([]byte, error) {
	if r.plainDiff && args[0] == "diff" {
		args = append([]string{"diff", "--no-textconv"}, args[1:]...)
	}
	return run(ctx, r.Root, stdin, r.guard, args...)
}

// Trust lets git run the commands the repository's config names (Commands).
func (r *Repo) Trust() {
	r.guard = nil
	r.plainDiff = false
	r.trusted = true
}

// Trusted tells whether Trust let git run Commands.
func (r *Repo) Trusted() bool { return r.trusted }

func git(ctx context.Context, dir string, args ...string) ([]byte, error) {
	return run(ctx, dir, nil, nil, args...)
}

// localCommands finds what the repository's own config (.git/config, a
// worktree's, and the files they include) has git run while pipa reads it:
// an fsmonitor hook, the filters and textconv .gitattributes points at, and
// the submodules, whose config git reads when it looks inside them. A folder
// from elsewhere, an archive or a shared folder, brings that config with it;
// a clone does not. It returns them as "key=value", sorted; the settings that
// turn them off; and whether diffs must skip textconv. Reading config runs
// none of them.
func localCommands(ctx context.Context, root string) (found []string, guard []setting, plainDiff bool, err error) {
	out, err := git(ctx, root, "config", "--list", "--show-scope", "-z")
	if err != nil {
		return nil, nil, false, err
	}
	filters := map[string]bool{}
	submodules := false
	// Entries are scope NUL key LF value NUL; a key without a value has no LF.
	parts := strings.Split(string(out), "\x00")
	for i := 0; i+1 < len(parts); i += 2 {
		if scope := parts[i]; scope != "local" && scope != "worktree" {
			continue
		}
		key, value, _ := strings.Cut(parts[i+1], "\n")
		dot, last := strings.IndexByte(key, '.'), strings.LastIndexByte(key, '.')
		if dot < 0 {
			continue
		}
		section, sub, name := key[:dot], "", key[last+1:]
		if last > dot {
			sub = key[dot+1 : last]
		}
		switch {
		case section == "core" && sub == "" && name == "fsmonitor":
			// true is git's own daemon; any other value is a hook to run.
			if !gitBool(value) {
				guard = append(guard, setting{"core.fsmonitor", "false"})
			} else {
				continue
			}
		case section == "filter" && (name == "clean" || name == "smudge" || name == "process") && value != "":
			if !filters[sub] {
				filters[sub] = true
				// An empty command is no filter; a required one would then fail every read.
				for _, n := range []string{"clean", "smudge", "process"} {
					guard = append(guard, setting{"filter." + sub + "." + n, ""})
				}
				guard = append(guard, setting{"filter." + sub + ".required", "false"})
			}
		case section == "diff" && name == "textconv" && sub != "" && value != "":
			plainDiff = true
		case section == "submodule" && name == "url" && sub != "":
			if !submodules {
				submodules = true
				// Their changes are told by commit, without reading inside them.
				guard = append(guard, setting{"diff.ignoreSubmodules", "dirty"})
			}
		default:
			continue
		}
		found = append(found, key+"="+value)
	}
	sort.Strings(found)
	return found, guard, plainDiff, nil
}

// gitBool tells a value git reads as a boolean; a key with no value is true.
func gitBool(v string) bool {
	switch strings.ToLower(v) {
	case "", "true", "false", "yes", "no", "on", "off", "1", "0":
		return true
	}
	return false
}

// run runs git in dir: paths come unquoted, no external diff or pager runs,
// and reading takes no locks another git might be waiting on. guard goes in
// the environment, over every config file: there a key is taken whole,
// whatever the characters of a driver's name, and it reaches the git runs
// git starts itself.
func run(ctx context.Context, dir string, stdin io.Reader, guard []setting, args ...string) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	return runIn(ctx, dir, stdin, guard, args...)
}

// runIn is run for as long as ctx lasts.
func runIn(ctx context.Context, dir string, stdin io.Reader, guard []setting, args ...string) ([]byte, error) {
	if err := gitMissing(); err != nil {
		return nil, fmt.Errorf("git %s: %w", args[0], err)
	}
	full := append([]string{"-c", "core.quotepath=off", "-c", "color.ui=false"}, args...)
	cmd := exec.CommandContext(ctx, "git", full...)
	cmd.Dir = dir
	cmd.Stdin = stdin
	cmd.Env = append(sysenv.Environ(), "GIT_OPTIONAL_LOCKS=0", "GIT_PAGER=cat", "LC_ALL=C", "GIT_TERMINAL_PROMPT=0")
	cmd.Env = withConfig(cmd.Env, guard)
	agent.HideConsole(cmd)
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return out, fmt.Errorf("git %s: %w: %s", args[0], err, msg)
		}
		return out, fmt.Errorf("git %s: %w", args[0], err)
	}
	return out, nil
}

// withConfig adds settings to env as GIT_CONFIG_KEY_n/VALUE_n, after any
// the environment already gives.
func withConfig(env []string, settings []setting) []string {
	if len(settings) == 0 {
		return env
	}
	n := 0
	for i, kv := range env {
		if v, ok := strings.CutPrefix(kv, "GIT_CONFIG_COUNT="); ok {
			n, _ = strconv.Atoi(v)
			env = append(env[:i:i], env[i+1:]...)
			break
		}
	}
	for _, s := range settings {
		env = append(env, fmt.Sprintf("GIT_CONFIG_KEY_%d=%s", n, s.key), fmt.Sprintf("GIT_CONFIG_VALUE_%d=%s", n, s.value))
		n++
	}
	return append(env, "GIT_CONFIG_COUNT="+strconv.Itoa(n))
}
