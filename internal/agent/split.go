package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// Split says that a tab went on in a copy of the conversation it was asked to
// open, because another omp has that one open; the zero Split, that it did not.
type Split struct {
	// Of is the id of the session the other omp has.
	Of string `json:"of"`
	// Session is the id of the copy, which the tab is on.
	Session string `json:"session"`
}

// SplitFrom looks at whether the tab, asked to open or wake on the session
// file asked, is on a copy omp made for another omp has the session. A tab on
// another file is not one by that alone: omp opens an old copy that has the
// newest turn, and a file moves with its conversation. The error is of an omp
// that cannot say who has a session.
func (t *Tab) SplitFrom(ctx context.Context, asked string) (Split, error) {
	file := t.SessionFile()
	if t.Host != "" || asked == "" || file == "" || SameFile(asked, file) {
		return Split{}, nil
	}
	// omp leaves the file it was asked for where it was: one that is gone moved.
	from, ok := readHeader(asked)
	if !ok {
		return Split{}, nil
	}
	own, ok := readHeader(file)
	if !ok || own.ContinuationOf == "" || own.ID == from.ID {
		return Split{}, nil
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	data, err := t.Call(ctx, "get_session_lease", map[string]any{"sessionIds": []string{own.ContinuationOf}})
	if err != nil {
		return Split{}, err
	}
	var lease omprpc.GetSessionLeaseResult
	if err := json.Unmarshal(data, &lease); err != nil || !slices.Contains(lease.Held, own.ContinuationOf) {
		return Split{}, err
	}
	return Split{Of: own.ContinuationOf, Session: own.ID}, nil
}

// sessionHeader is the record that starts a session's file.
type sessionHeader struct {
	Type string `json:"type"`
	ID   string `json:"id"`
	// ContinuationOf is the id of the session this one is a copy of, made by
	// omp to go on writing; a fork has none.
	ContinuationOf string `json:"continuationOf"`
}

func readHeader(file string) (h sessionHeader, ok bool) {
	f, err := os.Open(file)
	if err != nil {
		return h, false
	}
	defer f.Close()
	r := bufio.NewReader(f)
	// The title, when there is one, comes before it.
	for range 2 {
		line, err := r.ReadBytes('\n')
		if json.Unmarshal(line, &h) == nil && h.Type == "session" {
			return h, h.ID != ""
		}
		if err != nil {
			break
		}
	}
	return h, false
}

// UnusedCopy reports whether file is a copy omp made of another session (see
// SplitFrom) with nothing in it that the other does not have, but for what omp
// writes by itself as it opens and ends. asked is the file that was to open,
// likely the other. In doubt it is not.
func UnusedCopy(file, asked string) bool {
	h, ok := readHeader(file)
	if !ok || h.ContinuationOf == "" {
		return false
	}
	original := ""
	for _, f := range append([]string{asked}, sessionsNamed(filepath.Dir(file), h.ContinuationOf)...) {
		if o, ok := readHeader(f); ok && o.ID == h.ContinuationOf {
			original = f
			break
		}
	}
	if original == "" {
		return false
	}
	has := map[string]bool{}
	if !eachEntry(original, func(e copiedEntry) bool {
		has[e.ID] = true
		return true
	}) {
		return false
	}
	return eachEntry(file, func(e copiedEntry) bool {
		switch {
		case e.Type == "title" || e.Type == "session":
			return true
		case e.ID == "":
			return false
		}
		return has[e.ID] || e.ownOfOmp()
	})
}

// sessionsNamed lists the files in dir that omp names for the session id.
func sessionsNamed(dir, id string) []string {
	entries, _ := os.ReadDir(dir)
	var files []string
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), "_"+id+".jsonl") {
			files = append(files, filepath.Join(dir, e.Name()))
		}
	}
	return files
}

type copiedEntry struct {
	Type       string `json:"type"`
	ID         string `json:"id"`
	CustomType string `json:"customType"`
	Mode       string `json:"mode"`
}

// ownOfOmp: a session nobody wrote to gets it too, or it is only a setting.
func (e copiedEntry) ownOfOmp() bool {
	switch e.Type {
	case "custom":
		return e.CustomType == "session_activation" || e.CustomType == "session_exit"
	case "mode_change":
		return e.Mode == "none" || e.Mode == "plan"
	case "model_change", "thinking_level_change":
		return true
	}
	return false
}

// eachEntry gives ok each record of a session's file until it says no; it
// reports whether all were read and none was refused.
func eachEntry(file string, ok func(copiedEntry) bool) bool {
	f, err := os.Open(file)
	if err != nil {
		return false
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 64*1024*1024)
	for sc.Scan() {
		if len(sc.Bytes()) == 0 {
			continue
		}
		var e copiedEntry
		if json.Unmarshal(sc.Bytes(), &e) != nil || !ok(e) {
			return false
		}
	}
	return sc.Err() == nil
}
