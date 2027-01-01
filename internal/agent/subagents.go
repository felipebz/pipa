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
// The agent of a /tan starts on a copy of the conversation, which is left out.
// sessionFile must lie in the sessions folder of one of the profiles.
func SubagentMessages(sessionFile, id string) ([]json.RawMessage, error) {
	folder, err := subagentFolderOf(sessionFile)
	if err != nil {
		return nil, err
	}
	file, err := folder.file(id)
	if err != nil {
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
			Type       string          `json:"type"`
			CustomType string          `json:"customType"`
			Message    json.RawMessage `json:"message"`
		}
		// A line still being written is not valid JSON yet; skip it as omp does.
		if json.Unmarshal(sc.Bytes(), &rec) != nil {
			continue
		}
		if rec.Type == "custom" && rec.CustomType == tanBoundary {
			msgs = msgs[:0]
		}
		if rec.Type != "message" || len(rec.Message) == 0 {
			continue
		}
		msgs = append(msgs, withoutField(rec.Message, "details", "trace", "history"))
	}
	return msgs, sc.Err()
}

// subagentFolder is where omp keeps the transcripts of a session's subagents.
type subagentFolder struct {
	dir string
	// sessions is the profile's folder of sessions, which dir is in.
	sessions string
}

func subagentFolderOf(sessionFile string) (subagentFolder, error) {
	dir, ok := strings.CutSuffix(sessionFile, ".jsonl")
	if !ok || !filepath.IsAbs(sessionFile) {
		return subagentFolder{}, fmt.Errorf("not a session file: %s", sessionFile)
	}
	prof, ok := ProfileOf(sessionFile)
	if !ok {
		return subagentFolder{}, fmt.Errorf("not in the sessions of any omp profile: %s", sessionFile)
	}
	return subagentFolder{dir: dir, sessions: filepath.Join(prof.AgentDir, "sessions")}, nil
}

// file is the transcript of subagent id.
func (f subagentFolder) file(id string) (string, error) {
	// An id names a file directly inside dir: no separators, no "." or "..".
	if id == "" || id[0] == '.' || !filepath.IsLocal(id) || strings.ContainsAny(id, `/\:`) {
		return "", fmt.Errorf("invalid subagent id: %q", id)
	}
	// Against the sessions folder, not dir: dir may be a link out of it.
	file := filepath.Join(f.dir, id+".jsonl")
	return file, checkInside(f.sessions, file)
}

// checkInside fails when file, after resolving symlinks, is not inside dir.
// A file that does not exist yet passes when the folder it would be in,
// resolved as far as it exists, is inside dir.
func checkInside(dir, file string) error {
	realDir, err := filepath.EvalSymlinks(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	realFile, err := resolveExisting(file)
	if err != nil {
		return err
	}
	rel, err := filepath.Rel(realDir, realFile)
	if err != nil || !filepath.IsLocal(rel) {
		return fmt.Errorf("outside the sessions folder: %s", file)
	}
	return nil
}

// resolveExisting resolves the symlinks of path's longest part that exists,
// and puts the rest back on: a link among the folders of a file not created
// yet is followed too.
func resolveExisting(path string) (string, error) {
	rest := ""
	for {
		real, err := filepath.EvalSymlinks(path)
		if err == nil {
			return filepath.Join(real, rest), nil
		}
		parent := filepath.Dir(path)
		if !errors.Is(err, os.ErrNotExist) || parent == path {
			return "", err
		}
		rest = filepath.Join(filepath.Base(path), rest)
		path = parent
	}
}
