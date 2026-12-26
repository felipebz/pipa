package agent

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ErrSessionInUse reports a session another omp process has open.
var ErrSessionInUse = errors.New("the conversation is open in another omp process")

// DeleteSession takes away a saved top-level session as omp's resume picker
// does: the .jsonl, its artifacts folder (subagent transcripts, tool output)
// and the <name>.jsonl.<id>.bak copies an interrupted rewrite leaves, which
// omp would otherwise list in its place. remove takes each of them: to the
// trash, or for good (os.RemoveAll). Unlike omp it keeps the session's rows
// in history.db and stats.db, so its prompts stay in omp's prompt history and
// its usage in the statistics.
func DeleteSession(file string, remove func(path string) error) error {
	if err := CheckTopLevelSession(file); err != nil {
		return err
	}
	// What is gone already is left: the conversation is gone either way.
	take := func(path string) error {
		if _, err := os.Lstat(path); errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return remove(path)
	}
	if err := take(file); err != nil {
		return err
	}
	if err := take(strings.TrimSuffix(file, ".jsonl")); err != nil {
		return fmt.Errorf("session deleted, but not its artifacts folder: %w", err)
	}
	dir, base := filepath.Split(file)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var errs []error
	for _, e := range entries {
		if name := e.Name(); !e.IsDir() && strings.HasPrefix(name, base+".") && strings.HasSuffix(name, ".bak") {
			errs = append(errs, take(filepath.Join(dir, name)))
		}
	}
	return errors.Join(errs...)
}

//go:embed rename.ts
var renameExtension string

// RenameSession gives the saved session in file a title with omp's own rename
// for a session no process has open (rename.ts): omp rewrites the title slot,
// records the change in the transcript and updates its title index, and the
// session's mode stays as it was left. opts says how to start omp; the profile
// comes from the session. It returns the title as omp stored it, or
// ErrSessionInUse when another omp process owns the session.
func RenameSession(ctx context.Context, opts Options, file, title string) (string, error) {
	title = strings.TrimSpace(title)
	if title == "" {
		return "", errors.New("the title is empty")
	}
	if err := CheckTopLevelSession(file); err != nil {
		return "", err
	}
	if _, err := os.Stat(file); err != nil {
		return "", err
	}
	dir, err := os.MkdirTemp("", "pipa-rename-")
	if err != nil {
		return "", err
	}
	defer os.RemoveAll(dir)
	ext := filepath.Join(dir, "rename.ts")
	if err := os.WriteFile(ext, []byte(renameExtension), 0o600); err != nil {
		return "", err
	}
	prof, _ := ProfileOf(file)
	opts.Profile = prof.Name
	s, _ := readSummary(file)
	mark := newMark()
	ask, err := json.Marshal(map[string]string{"mark": mark, "file": file, "title": title, "cwd": s.Cwd})
	if err != nil {
		return "", err
	}
	// Nothing is asked of this omp, which ends as it finds no input, or before
	// for reasons of its own, such as no model to use: the rename is done by then.
	args := append([]string{"--mode", "rpc", "--no-session", "--no-title", "-e", ext}, opts.ExtraArgs...)
	out, err := runCLI(ctx, opts.Executable, dir, append(configEnv(opts), "PIPA_RENAME="+string(ask)), time.Minute, args...)
	_, line, done := strings.Cut(string(out), "\n"+mark+" ")
	if err != nil && !done {
		return "", err
	}
	line, _, _ = strings.Cut(line, "\n")
	var said struct {
		Name  *string `json:"name"`
		Error string  `json:"error"`
	}
	switch err := json.Unmarshal([]byte(line), &said); {
	case err != nil:
		return "", errors.New("this omp cannot rename a saved conversation")
	case said.Error != "":
		return "", errors.New(said.Error)
	case said.Name == nil:
		return "", ErrSessionInUse
	}
	return *said.Name, nil
}

// SameFile reports whether a and b name the same existing file, so that
// paths differing only in case or separators on Windows still match.
func SameFile(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	sa, err := os.Stat(a)
	if err != nil {
		return false
	}
	sb, err := os.Stat(b)
	return err == nil && os.SameFile(sa, sb)
}

// CheckTopLevelSession fails unless file is a conversation omp lists:
// <agent dir>/sessions/<folder>/<name>.jsonl of one of the profiles. Subagent
// transcripts, one level deeper, and anything else are refused, and so is a
// name whose artifacts folder, the path without .jsonl, would not be a folder
// of its own beside it: "", "." and ".." are the project's folder and the
// sessions folder, and Windows drops a trailing dot or space, landing on
// another session's.
func CheckTopLevelSession(file string) error {
	if !filepath.IsAbs(file) || !strings.HasSuffix(file, ".jsonl") {
		return fmt.Errorf("not a session file: %s", file)
	}
	stem := strings.TrimSuffix(filepath.Base(file), ".jsonl")
	if stem == "" || strings.HasSuffix(stem, ".") || strings.HasSuffix(stem, " ") {
		return fmt.Errorf("not a session file: %s", file)
	}
	prof, ok := ProfileOf(file)
	if !ok {
		return fmt.Errorf("not in the sessions of any omp profile: %s", file)
	}
	rel, err := filepath.Rel(filepath.Join(prof.AgentDir, "sessions"), file)
	if err != nil || len(strings.Split(rel, string(filepath.Separator))) != 2 {
		return fmt.Errorf("not a top-level session: %s", file)
	}
	return nil
}
