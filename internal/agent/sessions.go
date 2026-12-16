package agent

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"time"
)

// SessionSummary describes one saved omp conversation.
type SessionSummary struct {
	ID       string    `json:"id"`
	File     string    `json:"file"`
	Cwd      string    `json:"cwd"`
	Title    string    `json:"title"`
	Preview  string    `json:"preview"`
	Started  time.Time `json:"started"`
	Modified time.Time `json:"modified"`
	// Size is the file size in bytes.
	Size int64 `json:"size"`
	// Model is the provider/model of the newest assistant reply, else the
	// last model the session switched to.
	Model string `json:"model"`
	// Profile is the omp profile the session belongs to, "" for the default.
	Profile string `json:"profile"`
	// Branches counts the sessions folded into this row: a rewind, edit or
	// retry forks a new file, and omp --resume shows the family as one row
	// that resumes the newest branch. 1 for a session with no branches.
	Branches int `json:"branches"`
	// Family holds the files of the other sessions folded into this row.
	Family []string `json:"family,omitempty"`

	parentSession string
	forkTrigger   string
	branchOf      string
}

// ListSessions returns the saved top-level sessions of every profile, newest
// first. Subagent transcripts live in per-session folders and are skipped.
func ListSessions(limit int) ([]SessionSummary, error) {
	type candidate struct {
		path    string
		profile string
		mod     time.Time
	}
	var files []candidate
	seen := map[string]bool{}
	for _, prof := range Profiles() {
		root := filepath.Join(prof.AgentDir, "sessions")
		// PI_CODING_AGENT_DIR may point the default profile at a named one's folder.
		if seen[root] {
			continue
		}
		seen[root] = true
		projects, err := os.ReadDir(root)
		if err != nil {
			if os.IsNotExist(err) {
				continue
			}
			return nil, err
		}
		for _, p := range projects {
			if !p.IsDir() {
				continue
			}
			entries, err := os.ReadDir(filepath.Join(root, p.Name()))
			if err != nil {
				continue
			}
			for _, e := range entries {
				if e.IsDir() || !strings.HasSuffix(e.Name(), ".jsonl") {
					continue
				}
				info, err := e.Info()
				if err != nil {
					continue
				}
				files = append(files, candidate{filepath.Join(root, p.Name(), e.Name()), prof.Name, info.ModTime()})
			}
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].mod.After(files[j].mod) })
	var all []SessionSummary
	for _, f := range files {
		s, ok := readSummary(f.path)
		if !ok {
			continue
		}
		s.Modified = f.mod
		s.Profile = f.profile
		all = append(all, s)
	}
	out := foldBranches(all)
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// foldBranches groups the sessions omp forked automatically (rewind, edit,
// retry) with the session they came from, as omp --resume does, keeping the
// newest member of each family. all must be sorted newest first.
func foldBranches(all []SessionSummary) []SessionSummary {
	byPath := make(map[string]int, len(all))
	byID := make(map[string]int, len(all))
	for i, s := range all {
		byPath[s.File] = i
		byID[s.ID] = i
	}
	parent := make([]int, len(all))
	for i, s := range all {
		parent[i] = -1
		if s.parentSession == "" {
			continue
		}
		recorded := s.forkTrigger != ""
		if recorded && s.forkTrigger != "rewind" && s.forkTrigger != "edit" && s.forkTrigger != "retry" {
			continue
		}
		p, ok := byID[s.branchOf]
		if s.branchOf == "" || !ok {
			if p, ok = byPath[s.parentSession]; !ok {
				p, ok = byID[s.parentSession]
			}
		}
		if !ok || p == i {
			continue
		}
		if !recorded && label(all[p]) != label(s) {
			continue
		}
		parent[i] = p
	}
	root := func(i int) int {
		for steps := 0; parent[i] >= 0 && steps < len(all); steps++ {
			i = parent[i]
		}
		return i
	}
	members := make(map[int][]string)
	for i, s := range all {
		r := root(i)
		members[r] = append(members[r], s.File)
	}
	seen := make(map[int]bool)
	var out []SessionSummary
	for i, s := range all {
		r := root(i)
		if seen[r] {
			continue
		}
		seen[r] = true
		s.Branches = len(members[r])
		// The newest member comes first and is this row.
		if s.Branches > 1 {
			s.Family = members[r][1:]
		}
		out = append(out, s)
	}
	return out
}

func label(s SessionSummary) string {
	if s.Title != "" {
		return s.Title
	}
	return s.Preview
}

// readSummary reads the header records and the first user message.
func readSummary(path string) (SessionSummary, bool) {
	f, err := os.Open(path)
	if err != nil {
		return SessionSummary{}, false
	}
	defer f.Close()
	s := SessionSummary{File: path}
	if info, err := f.Stat(); err == nil {
		s.Size = info.Size()
	}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 64*1024*1024)
	var summary string // compaction summary, a title of last resort
	seen := false      // any message record at all
	for sc.Scan() {
		line := sc.Bytes()
		// Parse only the records we read: most lines are replies and tool
		// output. Tokens without the key, so spacing does not matter.
		if bytes.Contains(line, []byte(`"message"`)) {
			seen = true
		}
		if !containsAny(line, `"user"`, `"title"`, `"session"`, `"session_info"`, `"model_change"`, `"compaction"`, `"skill-prompt"`) {
			continue
		}
		var rec struct {
			Type         string          `json:"type"`
			Title        string          `json:"title"`
			ID           string          `json:"id"`
			Cwd          string          `json:"cwd"`
			Timestamp    string          `json:"timestamp"`
			Model        string          `json:"model"`
			Parent       string          `json:"parentSession"`
			Trigger      string          `json:"forkTrigger"`
			BranchOf     string          `json:"branchOf"`
			CustomType   string          `json:"customType"`
			Content      json.RawMessage `json:"content"`
			ShortSummary string          `json:"shortSummary"`
			Message      *struct {
				Role    string          `json:"role"`
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal(line, &rec) != nil {
			continue
		}
		switch rec.Type {
		case "title":
			s.Title = strings.TrimSpace(rec.Title)
		case "session":
			s.ID, s.Cwd = rec.ID, rec.Cwd
			s.Started, _ = time.Parse(time.RFC3339Nano, rec.Timestamp)
			s.parentSession, s.forkTrigger, s.branchOf = rec.Parent, rec.Trigger, rec.BranchOf
			if s.Title == "" {
				s.Title = strings.TrimSpace(rec.Title)
			}
		case "model_change":
			if rec.Model != "" {
				s.Model = rec.Model
			}
		case "session_info":
			if rec.Title != "" {
				s.Title = rec.Title
			}
		case "compaction":
			if rec.ShortSummary != "" {
				summary = rec.ShortSummary
			}
		case "custom_message":
			// A session started with /skill:name opens with the skill's prompt.
			if s.Preview == "" && rec.CustomType == "skill-prompt" {
				seen = true
				s.Preview = firstLine(contentText(rec.Content), 140)
			}
		case "message":
			if s.Preview == "" && rec.Message != nil && rec.Message.Role == "user" {
				s.Preview = firstLine(contentText(rec.Message.Content), 140)
			}
		}
		if s.ID != "" && s.Preview != "" {
			break
		}
	}
	if s.ID == "" {
		return s, false
	}
	if s.Title == "" {
		s.Title = summary
	}
	if s.Title == "" && s.Preview == "" && !seen {
		return s, false // a tab that was opened and never used
	}
	if m := lastReplyModel(f, s.Size); m != "" {
		s.Model = m
	}
	return s, true
}

func containsAny(line []byte, tokens ...string) bool {
	for _, t := range tokens {
		if bytes.Contains(line, []byte(t)) {
			return true
		}
	}
	return false
}

// tailBytes is how much of a session's end lastReplyModel reads.
const tailBytes = 32 * 1024

// lastReplyModel returns provider/model of the newest assistant reply in the
// file's last tailBytes, or "" when none is there.
func lastReplyModel(f *os.File, size int64) string {
	off := max(size-tailBytes, 0)
	buf := make([]byte, size-off)
	if _, err := f.ReadAt(buf, off); err != nil && err != io.EOF {
		return ""
	}
	lines := bytes.Split(buf, []byte{'\n'})
	if off > 0 && len(lines) > 0 {
		lines = lines[1:] // partial first line
	}
	for _, line := range slices.Backward(lines) {
		if !bytes.Contains(line, []byte(`"assistant"`)) {
			continue
		}
		var rec struct {
			Type    string `json:"type"`
			Message *struct {
				Role     string `json:"role"`
				Provider string `json:"provider"`
				Model    string `json:"model"`
			} `json:"message"`
		}
		if json.Unmarshal(line, &rec) != nil || rec.Type != "message" || rec.Message == nil || rec.Message.Role != "assistant" {
			continue
		}
		if rec.Message.Provider != "" && rec.Message.Model != "" {
			return rec.Message.Provider + "/" + rec.Message.Model
		}
	}
	return ""
}

func contentText(raw json.RawMessage) string {
	var str string
	if json.Unmarshal(raw, &str) == nil {
		return str
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	_ = json.Unmarshal(raw, &parts)
	var b strings.Builder
	for _, p := range parts {
		if p.Type == "text" {
			b.WriteString(p.Text)
		}
	}
	return b.String()
}

func firstLine(s string, max int) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	if r := []rune(s); len(r) > max {
		s = string(r[:max]) + "…"
	}
	return s
}
