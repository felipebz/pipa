package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/felipebz/pipa/internal/agent"
)

// EntrySummary is one entry of a session's tree, cut to what branching and
// the tree view need: the full entries carry every message's content.
type EntrySummary struct {
	ID       string `json:"id"`
	ParentID string `json:"parentId,omitempty"`
	Type     string `json:"type"`
	// Time is the entry's timestamp (ISO 8601).
	Time string `json:"time"`
	// Role and MsgTime identify a message entry: get_messages carries the same
	// role and timestamp (milliseconds), and nothing else ties the two together.
	Role        string `json:"role,omitempty"`
	MsgTime     int64  `json:"msgTime,omitempty"`
	Attribution string `json:"attribution,omitempty"`
	// Open is why a message is not the end of its turn, for what its role does
	// not tell: "tool", it calls tools; "lost", a call whose omp ended before
	// it did; "cut", what omp writes after a turn its end cut short; "aborted",
	// a turn stopped, by the user or by an omp that had the time to as it ended.
	Open string `json:"open,omitempty"`
	// Calls counts the tools an assistant message calls.
	Calls int `json:"calls,omitempty"`
	// CustomType belongs to a custom message entry, which get_messages carries
	// as role "custom" with the entry's timestamp in milliseconds.
	CustomType string `json:"customType,omitempty"`
	// Text is the start of the message, summary or custom message text.
	Text string `json:"text,omitempty"`
	// Images counts a message's images.
	Images int `json:"images,omitempty"`
	// TargetID and Label belong to label entries; no label clears the target's.
	TargetID string  `json:"targetId,omitempty"`
	Label    *string `json:"label,omitempty"`
	// Mark and Anchor belong to a shake's entry (custom shake-delta-v1): what
	// it did to the context, shown in the conversation after Anchor, the entry
	// that was the leaf when it ran.
	Mark   *ShakeMark `json:"mark,omitempty"`
	Anchor string     `json:"anchor,omitempty"`
	// Mode belongs to mode_change entries: the session's mode from there on
	// ("goal", "goal_paused", "plan", "none"…). Goal is the goal such an
	// entry records, or the one a goal-completed entry (custom) reports.
	Mode string      `json:"mode,omitempty"`
	Goal *GoalRecord `json:"goal,omitempty"`
	// Changes belongs to a job_result entry (custom): the files changed by a
	// command that ended in the background, which get_messages does not say.
	Changes *JobChanges `json:"changes,omitempty"`
}

// JobChanges is what omp lists of the files a command changed, as it lists it.
type JobChanges struct {
	ToolCallID     string          `json:"toolCallId"`
	Changes        json.RawMessage `json:"changes,omitempty"`
	ChangesOmitted json.RawMessage `json:"changesOmitted,omitempty"`
}

// GoalRecord is a goal as omp records it in a session.
type GoalRecord struct {
	Objective       string  `json:"objective"`
	Status          string  `json:"status,omitempty"`
	TokensUsed      int64   `json:"tokensUsed"`
	TokenBudget     *int64  `json:"tokenBudget,omitempty"`
	TimeUsedSeconds float64 `json:"timeUsedSeconds"`
}

// ShakeMark is the marker omp records with a shake, as its TUI shows it.
type ShakeMark struct {
	Method       string `json:"method"`
	TokensBefore int64  `json:"tokensBefore,omitempty"`
	TokensAfter  int64  `json:"tokensAfter,omitempty"`
	TokensFreed  int64  `json:"tokensFreed,omitempty"`
}

// SessionEntries is a session's tree as entries in append order, and its leaf.
type SessionEntries struct {
	Entries []EntrySummary `json:"entries"`
	LeafID  string         `json:"leafId"`
}

// Entries returns a tab's session entries, all of them or those after since.
//
// get_entries sends every entry whole, each message's content included, in one
// response, and a long session passes omp's transport limit (64 MiB): the call
// fails. So the entries come from the session file, read whole once and then
// from where the last read stopped; get_entries only adds those omp has not
// written yet, and the leaf, which the file does not say. The file of a tab on
// another machine is not here: its entries all come from get_entries.
func (s *OmpService) Entries(id, since string) (SessionEntries, error) {
	tab, err := s.tab(id)
	if err != nil {
		return SessionEntries{}, err
	}
	ctx := context.Background()
	getEntries := func(after string) (json.RawMessage, error) {
		var params any
		if after != "" {
			params = map[string]any{"since": after}
		}
		return tab.Call(ctx, "get_entries", params)
	}
	if tab.Host != "" {
		raw, err := getEntries(since)
		if err != nil {
			return SessionEntries{}, err
		}
		return trimEntries(raw)
	}
	// The session the tab holds now: a new, switched or forked one changes it.
	if _, err := tab.Call(ctx, "get_state", nil); err != nil {
		return SessionEntries{}, err
	}
	all, err := s.entryLog(id).read(tab.SessionFile(), getEntries)
	if err != nil || since == "" {
		return all, err
	}
	for i := len(all.Entries) - 1; i >= 0; i-- {
		if all.Entries[i].ID == since {
			return SessionEntries{Entries: all.Entries[i+1:], LeafID: all.LeafID}, nil
		}
	}
	return SessionEntries{}, fmt.Errorf("unknown entries cursor: %s (unknown_since)", since)
}

// EntryText returns the whole text of an entry of a tab's session, as the
// blocks it came in; Entries only has its start. after is the entry before it
// in the session, "" for none: the entries omp is asked for, when they are not
// in a file here, start there.
func (s *OmpService) EntryText(id, entry, after string) ([]string, error) {
	tab, err := s.tab(id)
	if err != nil {
		return nil, err
	}
	if file := tab.SessionFile(); tab.Host == "" && file != "" {
		if raw := s.entryLog(id).line(file, entry); raw != nil {
			return entryBlocks(raw), nil
		}
	}
	var params any
	if after != "" {
		params = map[string]any{"since": after}
	}
	raw, err := tab.Call(context.Background(), "get_entries", params)
	if err != nil {
		return nil, err
	}
	var all struct {
		Entries []json.RawMessage `json:"entries"`
	}
	if err := json.Unmarshal(raw, &all); err != nil {
		return nil, err
	}
	for _, e := range all.Entries {
		if entryID(e) == entry {
			return entryBlocks(e), nil
		}
	}
	return nil, fmt.Errorf("entry %s is not in the conversation", entry)
}

// entryLog returns the log of a tab's session file.
func (s *OmpService) entryLog(id string) *entryLog {
	s.mu.Lock()
	defer s.mu.Unlock()
	l := s.entryLogs[id]
	if l == nil {
		l = &entryLog{}
		s.entryLogs[id] = l
	}
	return l
}

// entryLog is what a tab has read of its session file. omp only appends to
// it, or rewrites it whole into a new file it renames over the old one.
type entryLog struct {
	mu      sync.Mutex
	file    string
	info    os.FileInfo
	offset  int64
	end     []byte // the last bytes read: a file rewritten since no longer has them there
	entries []EntrySummary
	lines   []span // where each of the entries is in the file
}

// span is a line of a file.
type span struct {
	at   int64
	size int
}

const (
	entryLogEnd  = 256
	entryTextMax = 160
	// entryLineMax bounds a line read whole: an image or a long paste fits;
	// past it only the line's start, entryHeadMax bytes, is kept and read.
	entryLineMax = 16 << 20
	entryHeadMax = 64 << 10
)

// read returns the session's entries: the file's, then those get_entries
// gives after the file's last one, with the leaf.
func (l *entryLog) read(file string, getEntries func(after string) (json.RawMessage, error)) (SessionEntries, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := l.open(file); err != nil {
		return SessionEntries{}, err
	}
	last := ""
	if n := len(l.entries); n > 0 {
		last = l.entries[n-1].ID
	}
	raw, err := getEntries(last)
	if err != nil && last != "" && strings.Contains(err.Error(), "(unknown_since)") {
		// omp does not hold the file's last entry (it dropped it loading the
		// session and has not written that yet): its own entries, then.
		if raw, err = getEntries(""); err == nil {
			return trimEntries(raw)
		}
	}
	if err != nil {
		return SessionEntries{}, err
	}
	tail, err := trimEntries(raw)
	if err != nil {
		return SessionEntries{}, err
	}
	entries := l.entries
	if len(tail.Entries) > 0 {
		entries = append(l.entries[:len(l.entries):len(l.entries)], tail.Entries...)
	}
	return SessionEntries{Entries: entries, LeafID: tail.LeafID}, nil
}

// open takes the log to file, with what it has now.
func (l *entryLog) open(file string) error {
	if file != l.file {
		l.file = file
		l.forget()
	}
	if file == "" {
		return nil
	}
	if err := l.readFile(); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// line returns an entry of file as it is written there, nil when it is not.
func (l *entryLog) line(file, id string) []byte {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.open(file) != nil {
		return nil
	}
	for i := len(l.entries) - 1; i >= 0; i-- {
		if l.entries[i].ID != id {
			continue
		}
		f, err := os.Open(file)
		if err != nil {
			return nil
		}
		defer f.Close()
		raw := make([]byte, l.lines[i].size)
		// The file may have been rewritten since it was read above.
		if _, err := f.ReadAt(raw, l.lines[i].at); err != nil || entryID(raw) != id {
			return nil
		}
		return raw
	}
	return nil
}

// readFile reads the entries added to the file since the last read, or the
// whole file when it is not the one read last. A last line omp is still
// writing waits for the next read.
func (l *entryLog) readFile() error {
	f, err := os.Open(l.file)
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if l.info == nil || !os.SameFile(l.info, info) || info.Size() < l.offset || !l.stillEnds(f) {
		l.forget()
	}
	l.info = info
	if info.Size() == l.offset {
		return nil
	}
	if _, err := f.Seek(l.offset, io.SeekStart); err != nil {
		return err
	}
	r := bufio.NewReaderSize(f, 256<<10)
	// A line longer than the reader's buffer comes in pieces: put together
	// up to entryLineMax; past it only its start is kept, and its last bytes.
	var long, tail []byte
	var size int64
	over := false
	for {
		chunk, err := r.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			size += int64(len(chunk))
			if !over && len(long)+len(chunk) > entryLineMax {
				over = true
				long = long[:min(len(long), entryHeadMax)]
			}
			if over {
				tail = lastBytes(append(tail, chunk...), entryLogEnd)
			} else {
				// Doubling: Go's own growth of a large slice copies it several times over.
				if len(long)+len(chunk) > cap(long) {
					long = slices.Grow(long, max(len(long), len(chunk)))
				}
				long = append(long, chunk...)
			}
			continue
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		read := span{l.offset, int(size) + len(chunk)}
		l.offset += int64(read.size)
		var s EntrySummary
		var ok bool
		if over {
			l.end = lastBytes(append(append(l.end[:0], tail...), chunk...), entryLogEnd)
			s, ok = summarizeHead(long)
		} else {
			line := chunk
			if len(long) > 0 {
				line = append(long, chunk...)
			}
			l.end = append(l.end[:0], line[max(0, len(line)-entryLogEnd):]...)
			s, ok = summarize(line)
		}
		// A header, the title slot or a broken line is no entry of the tree.
		if ok && s.ID != "" && s.Type != "session" {
			l.entries = append(l.entries, s)
			l.lines = append(l.lines, read)
		}
		long, tail, size, over = long[:0], tail[:0], 0, false
	}
}

// lastBytes is the end of b, n bytes at most, in b's own array.
func lastBytes(b []byte, n int) []byte {
	if len(b) <= n {
		return b
	}
	return append(b[:0], b[len(b)-n:]...)
}

// stillEnds reports whether the file still holds, where the last read
// stopped, the bytes that read ended with.
func (l *entryLog) stillEnds(f *os.File) bool {
	if len(l.end) == 0 {
		return l.offset == 0
	}
	got := make([]byte, len(l.end))
	_, err := f.ReadAt(got, l.offset-int64(len(l.end)))
	return err == nil && bytes.Equal(got, l.end)
}

// forget drops what was read, for the file to be read whole again.
func (l *entryLog) forget() {
	l.info, l.offset, l.end, l.entries, l.lines = nil, 0, nil, nil, nil
}

// rawEntry is a session entry as omp writes it and get_entries sends it, but
// the message's content, the bulk of a session.
type rawEntry struct {
	ID        string  `json:"id"`
	ParentID  *string `json:"parentId"`
	Type      string  `json:"type"`
	Timestamp string  `json:"timestamp"`
	Message   struct {
		Role         string          `json:"role"`
		Timestamp    int64           `json:"timestamp"`
		Attribution  string          `json:"attribution"`
		RichText     json.RawMessage `json:"richText"`
		StopReason   string          `json:"stopReason"`
		ErrorMessage string          `json:"errorMessage"`
	} `json:"message"`
	Summary     string          `json:"summary"`
	Content     json.RawMessage `json:"content"`
	TargetID    string          `json:"targetId"`
	Label       *string         `json:"label"`
	CustomType  string          `json:"customType"`
	Attribution string          `json:"attribution"`
	Data        json.RawMessage `json:"data"`
	Mode        string          `json:"mode"`
}

func trimEntries(raw json.RawMessage) (SessionEntries, error) {
	var in struct {
		Entries []json.RawMessage `json:"entries"`
		LeafID  string            `json:"leafId"`
	}
	if err := json.Unmarshal(raw, &in); err != nil {
		return SessionEntries{}, err
	}
	out := SessionEntries{Entries: make([]EntrySummary, 0, len(in.Entries)), LeafID: in.LeafID}
	for _, e := range in.Entries {
		if s, ok := summarize(e); ok {
			out.Entries = append(out.Entries, s)
		}
	}
	return out, nil
}

// summarize cuts an entry to its EntrySummary; false for what is no JSON object.
func summarize(raw []byte) (EntrySummary, bool) {
	var e rawEntry
	if err := json.Unmarshal(raw, &e); err != nil {
		// A field of another type than expected leaves the others read.
		var mismatch *json.UnmarshalTypeError
		if !errors.As(err, &mismatch) {
			return EntrySummary{}, false
		}
	}
	s := EntrySummary{ID: e.ID, Type: e.Type, Time: e.Timestamp}
	if e.ParentID != nil {
		s.ParentID = *e.ParentID
	}
	switch e.Type {
	case "message":
		m := e.Message
		s.Role, s.MsgTime, s.Attribution = m.Role, m.Timestamp, m.Attribution
		switch {
		case m.StopReason == "toolUse":
			s.Open = "tool"
		case m.StopReason == "aborted" && strings.HasPrefix(m.ErrorMessage, "Previous OMP process exited"):
			s.Open = "cut"
		case m.StopReason == "aborted":
			s.Open = "aborted"
		}
		// A tool's result is no point of the tree, and most of a session's bytes.
		if m.Role == "toolResult" {
			if len(raw) < 4096 && bytes.Contains(raw, []byte("Previous OMP process exited before this tool returned")) {
				s.Open = "lost"
			}
			break
		}
		var c struct {
			Message struct {
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal(raw, &c) != nil {
			break
		}
		var text string
		text, s.Images = contentText(c.Message.Content)
		if s.Open == "tool" {
			s.Calls = toolCalls(c.Message.Content)
		}
		if m.Role == "user" {
			text = agent.MentionNames(agent.TypedPrompt(text), m.RichText)
		}
		s.Text = clip(text)
	case "branch_summary", "compaction":
		s.Text = clip(e.Summary)
	case "custom_message":
		var text string
		text, s.Images = contentText(e.Content)
		s.Text = clip(text)
		s.Role, s.CustomType, s.Attribution = "custom", e.CustomType, e.Attribution
		if t, err := time.Parse(time.RFC3339Nano, e.Timestamp); err == nil {
			s.MsgTime = t.UnixMilli()
		}
	case "label":
		s.TargetID, s.Label = e.TargetID, e.Label
	case "mode_change":
		s.Mode = e.Mode
		var d struct {
			Goal *GoalRecord `json:"goal"`
		}
		if json.Unmarshal(e.Data, &d) == nil && d.Goal != nil && d.Goal.Objective != "" {
			s.Goal = d.Goal
		}
	case "custom":
		switch e.CustomType {
		case "shake-delta-v1":
			var d struct {
				Marker *ShakeMark `json:"marker"`
				Anchor struct {
					EntryID string `json:"entryId"`
				} `json:"anchor"`
			}
			if json.Unmarshal(e.Data, &d) == nil && d.Marker != nil {
				s.Mark, s.Anchor = d.Marker, d.Anchor.EntryID
			}
		case "job_result":
			var d struct {
				ToolCallID string `json:"toolCallId"`
				Result     struct {
					Details JobChanges `json:"details"`
				} `json:"result"`
			}
			if json.Unmarshal(e.Data, &d) == nil && d.ToolCallID != "" && (d.Result.Details.Changes != nil || d.Result.Details.ChangesOmitted != nil) {
				d.Result.Details.ToolCallID = d.ToolCallID
				s.Changes = &d.Result.Details
			}
		case "goal-completed":
			var g GoalRecord
			if json.Unmarshal(e.Data, &g) == nil && g.Objective != "" {
				g.Status = "complete"
				s.Goal = &g
			}
		}
	}
	return s, true
}

func entryID(raw []byte) string {
	var e struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(raw, &e)
	return e.ID
}

// entryBlocks returns the text of an entry, whole: each text block of a reply,
// or one with the rest's, a prompt as it was typed.
func entryBlocks(raw []byte) []string {
	var e struct {
		Type    string `json:"type"`
		Message struct {
			Role     string          `json:"role"`
			Content  json.RawMessage `json:"content"`
			RichText json.RawMessage `json:"richText"`
		} `json:"message"`
		Summary string          `json:"summary"`
		Content json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(raw, &e); err != nil {
		var mismatch *json.UnmarshalTypeError
		if !errors.As(err, &mismatch) {
			return nil
		}
	}
	switch e.Type {
	case "message":
		blocks, _ := contentBlocks(e.Message.Content)
		if e.Message.Role != "user" {
			return blocks
		}
		return []string{agent.MentionNames(agent.TypedPrompt(strings.Join(blocks, "")), e.Message.RichText)}
	case "custom_message":
		blocks, _ := contentBlocks(e.Content)
		return []string{strings.Join(blocks, "")}
	case "branch_summary", "compaction":
		return []string{e.Summary}
	}
	return nil
}

// summarizeHead summarizes an entry from the start of a line too long to
// read whole: what omp writes before the bulk, its id, type, parent, time
// and a message's role. Its text and the rest stay out.
func summarizeHead(head []byte) (EntrySummary, bool) {
	var s EntrySummary
	dec := json.NewDecoder(bytes.NewReader(head))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return s, false
	}
	str := func(v *string) bool { return dec.Decode(v) == nil }
	for dec.More() {
		key, err := dec.Token()
		if err != nil {
			break
		}
		var ok bool
		switch key {
		case "id":
			ok = str(&s.ID)
		case "type":
			ok = str(&s.Type)
		case "timestamp":
			ok = str(&s.Time)
		case "parentId":
			var p *string
			if ok = dec.Decode(&p) == nil; ok && p != nil {
				s.ParentID = *p
			}
		case "message":
			// Its role comes before its content; the head ends inside that.
			if t, err := dec.Token(); err == nil && t == json.Delim('{') {
				for dec.More() {
					k, err := dec.Token()
					if err != nil {
						break
					}
					if k == "role" {
						str(&s.Role)
						break
					}
					if dec.Decode(&json.RawMessage{}) != nil {
						break
					}
				}
			}
		default:
			ok = dec.Decode(&json.RawMessage{}) == nil
		}
		if !ok {
			break
		}
	}
	return s, true
}

// contentText returns a content's text and how many images it has.
func contentText(raw json.RawMessage) (string, int) {
	blocks, images := contentBlocks(raw)
	return strings.Join(blocks, " "), images
}

// contentBlocks returns a content's texts and how many images it has.
// Content is a string or a list of blocks.
func contentBlocks(raw json.RawMessage) ([]string, int) {
	var str string
	if json.Unmarshal(raw, &str) == nil {
		return []string{str}, 0
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return nil, 0
	}
	var text []string
	images := 0
	for _, b := range blocks {
		switch b.Type {
		case "text":
			text = append(text, b.Text)
		case "image":
			images++
		}
	}
	return text, images
}

// toolCalls counts the tools a message's content calls.
func toolCalls(content json.RawMessage) int {
	var blocks []struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(content, &blocks)
	n := 0
	for _, b := range blocks {
		if b.Type == "toolCall" {
			n++
		}
	}
	return n
}

// clip keeps the first entryTextMax characters of s, on one line.
func clip(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= entryTextMax {
		return s
	}
	r := []rune(s)
	return string(r[:entryTextMax]) + "…"
}
