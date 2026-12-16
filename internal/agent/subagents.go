package agent

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// SubagentMessages returns the messages of subagent id of the session saved
// in sessionFile, like omp's get_subagent_messages: omp keeps a subagent's
// transcript in <sessionFile without .jsonl>/<id>.jsonl and its messages are
// the "message" entries. Use it for sessions the running omp did not start,
// whose subagents it no longer knows. A missing transcript gives no messages.
// sessionFile must lie in the sessions folder of one of the profiles.
func SubagentMessages(sessionFile, id string) ([]json.RawMessage, error) {
	dir, ok := strings.CutSuffix(sessionFile, ".jsonl")
	if !ok || !filepath.IsAbs(sessionFile) {
		return nil, fmt.Errorf("not a session file: %s", sessionFile)
	}
	if _, ok := ProfileOf(sessionFile); !ok {
		return nil, fmt.Errorf("not in the sessions of any omp profile: %s", sessionFile)
	}
	// An id names a file directly inside dir: no separators, no "." or "..".
	if id == "" || id[0] == '.' || !filepath.IsLocal(id) || strings.ContainsAny(id, `/\:`) {
		return nil, fmt.Errorf("invalid subagent id: %q", id)
	}
	file := filepath.Join(dir, id+".jsonl")
	if err := checkInside(dir, file); err != nil {
		return nil, err
	}
	f, err := os.Open(file)
	if errors.Is(err, os.ErrNotExist) {
		return []json.RawMessage{}, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	msgs := []json.RawMessage{}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 64*1024*1024)
	for sc.Scan() {
		var rec struct {
			Type    string          `json:"type"`
			Message json.RawMessage `json:"message"`
		}
		// A line still being written is not valid JSON yet; skip it as omp does.
		if json.Unmarshal(sc.Bytes(), &rec) != nil || rec.Type != "message" || len(rec.Message) == 0 {
			continue
		}
		msgs = append(msgs, rec.Message)
	}
	return msgs, sc.Err()
}

// checkInside fails when file, after resolving symlinks, is not inside dir.
// A file that does not exist yet passes when its name is inside dir.
func checkInside(dir, file string) error {
	realDir, err := filepath.EvalSymlinks(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	realFile, err := filepath.EvalSymlinks(file)
	if errors.Is(err, os.ErrNotExist) {
		realFile = filepath.Join(realDir, filepath.Base(file))
	} else if err != nil {
		return err
	}
	rel, err := filepath.Rel(realDir, realFile)
	if err != nil || !filepath.IsLocal(rel) {
		return fmt.Errorf("subagent transcript outside the session folder: %s", file)
	}
	return nil
}
