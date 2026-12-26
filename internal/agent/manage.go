package agent

import (
	"context"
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

// RenameSession gives the saved session in file a title, the way omp's
// resume picker renames a session no process has loaded: an omp process
// opens it and runs set_session_name, which rewrites the title slot, records
// the change in the transcript and updates omp's title index. opts says how
// to start omp; the profile and folder come from the session. It returns the
// title as omp stored it.
//
// omp does not write into a session another omp process owns: the change
// goes to a new sibling session instead. RenameSession deletes that sibling
// and returns ErrSessionInUse.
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
	prof, _ := ProfileOf(file)
	// omp opens the session as it starts, as `omp --resume` does: a goal it
	// was working on stays paused, where switching this short-lived process
	// to it would start a goal turn and cut it off.
	opts.ID, opts.Profile, opts.RecordDir, opts.Resume = "rename", prof.Name, "", file
	opts.Cwd = ""
	if s, ok := readSummary(file); ok {
		if st, err := os.Stat(s.Cwd); err == nil && st.IsDir() {
			opts.Cwd = s.Cwd
		}
	}
	if opts.Cwd == "" {
		opts.Cwd = os.TempDir()
	}
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	tab, err := Start(ctx, opts, discardSink{})
	if err != nil {
		return "", err
	}
	defer tab.Close()

	if _, err := tab.Call(ctx, "set_session_name", map[string]any{"name": title}); err != nil {
		return "", err
	}
	data, err := tab.Call(ctx, "get_state", nil)
	if err != nil {
		return "", err
	}
	var state struct {
		SessionFile string `json:"sessionFile"`
		SessionName string `json:"sessionName"`
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return "", err
	}
	if !SameFile(state.SessionFile, file) {
		tab.Close()
		if state.SessionFile != "" && CheckTopLevelSession(state.SessionFile) == nil {
			// What omp made a moment ago, with nothing of the user's in it: for good.
			_ = DeleteSession(state.SessionFile, os.RemoveAll)
		}
		return "", ErrSessionInUse
	}
	if state.SessionName == "" {
		return title, nil
	}
	return state.SessionName, nil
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

// discardSink ignores a short-lived tab's frames.
type discardSink struct{}

func (discardSink) Frames(string, []json.RawMessage)                {}
func (discardSink) Restarting(string, int, int, string)             {}
func (discardSink) Restarted(string, json.RawMessage, bool, string) {}
func (discardSink) Closed(string, string)                           {}
