package agent

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
)

// SavedSubagent is what the transcript of a subagent says of it.
type SavedSubagent struct {
	ID    string `json:"id"`
	Agent string `json:"agent"`
	// Task is its first message, as omp wrote it.
	Task  string `json:"task"`
	Model string `json:"model"`
	// StartedAt is when it was created, in milliseconds since 1970.
	StartedAt int64 `json:"startedAt"`
	// Batches are the ids of the batches it was given, for a worker of a
	// workpool, and Last is about the last of them.
	Batches []string   `json:"batches,omitempty"`
	Last    *LastBatch `json:"last,omitempty"`
	// StopReason is how the last reply of a /tan ended, Error why it failed and
	// Report what it said: what omp leaves in the conversation does not tell one
	// cancelled, nor does a branch it is not in tell of the end at all.
	StopReason string `json:"stopReason,omitempty"`
	Error      string `json:"error,omitempty"`
	Report     string `json:"report,omitempty"`
}

// LastBatch is the last batch of a worker, as omp counts it live: from when it
// readies the worker for it, before its message, to the last message.
type LastBatch struct {
	Task       string  `json:"task"`
	StartedAt  int64   `json:"startedAt"`
	DurationMs int64   `json:"durationMs"`
	Cost       float64 `json:"cost"`
}

// batchMark opens a batch in the message that gives it to a worker.
var batchMark = regexp.MustCompile(`(?m)^<workpool pool="([^"\n]*)" batch="([^"\n]*)">$`)

// tanBoundary is the custom entry that ends the copy of the conversation which
// the transcript of a /tan starts with.
const tanBoundary = "tan-fork-boundary"

// recordTime is when a record was written, in how it starts.
var recordTime = regexp.MustCompile(`"timestamp":"([^"]+)"`)

// SavedSubagents reads, from the session saved in sessionFile, the subagents
// ids and every worker of the workpools named pools. Only the start of a
// transcript is read, but for those of the workers and of a /tan. What is
// missing or cannot be read is left out.
func SavedSubagents(sessionFile string, ids, pools []string) ([]SavedSubagent, error) {
	folder, err := subagentFolderOf(sessionFile)
	if err != nil {
		return nil, err
	}
	all := slices.Clone(ids)
	if len(pools) > 0 {
		entries, err := os.ReadDir(folder.dir)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return nil, err
		}
		for _, e := range entries {
			id, ok := strings.CutSuffix(e.Name(), ".jsonl")
			if ok && !e.IsDir() && !strings.HasPrefix(id, "__advisor") {
				all = append(all, id)
			}
		}
	}
	slices.Sort(all)
	all = slices.Compact(all)

	read := make([]*SavedSubagent, len(all))
	next := make(chan int)
	var wg sync.WaitGroup
	for range min(len(all), 8, runtime.GOMAXPROCS(0)) {
		wg.Go(func() {
			for i := range next {
				asked := slices.Contains(ids, all[i])
				if s := readSaved(folder, all[i], pools); s != nil && (asked || s.Last != nil) {
					read[i] = s
				}
			}
		})
	}
	for i := range all {
		next <- i
	}
	close(next)
	wg.Wait()
	found := []SavedSubagent{}
	for _, s := range read {
		if s != nil {
			found = append(found, *s)
		}
	}
	return found, nil
}

// readSaved reads the transcript of id: to its end only for a worker of one of
// pools, or a /tan. nil when it does not say what it is.
func readSaved(folder subagentFolder, id string, pools []string) *SavedSubagent {
	file, err := folder.file(id)
	if err != nil {
		return nil
	}
	f, err := os.Open(file)
	if err != nil {
		return nil
	}
	defer f.Close()
	r := bufio.NewReaderSize(f, 64*1024)

	var s *SavedSubagent
	talks, tan := false, false
	eachLine(r, func(start []byte) bool {
		tan = tan || has(start, "session") && bytes.Contains(start, []byte(`"forkTrigger":"tan"`))
		talks = has(start, "message")
		return has(start, "session_init")
	}, func(line []byte) bool {
		var init struct {
			Timestamp     time.Time `json:"timestamp"`
			Agent         string    `json:"agent"`
			Task          string    `json:"task"`
			ResolvedModel string    `json:"resolvedModel"`
		}
		if line != nil && json.Unmarshal(line, &init) == nil {
			s = &SavedSubagent{ID: id, Agent: init.Agent, Task: init.Task, Model: init.ResolvedModel, StartedAt: init.Timestamp.UnixMilli()}
		}
		// omp writes it before the conversation, but after the copy a /tan starts
		// with: not there, it never is.
		return s == nil && (tan || !talks)
	})
	if s == nil {
		return nil
	}
	if tan {
		s.readEnd(r)
		return s
	}
	if m := batchMark.FindStringSubmatch(s.Task); m != nil && slices.Contains(pools, m[1]) {
		s.readBatches(r)
	}
	return s
}

// readEnd reads how the last reply of the rest of a transcript ended.
func (s *SavedSubagent) readEnd(r *bufio.Reader) {
	var last []byte
	eachLine(r, func(start []byte) bool {
		return has(start, "message") && bytes.Contains(start[:min(len(start), 400)], []byte(`"role":"assistant"`))
	}, func(line []byte) bool {
		if line != nil {
			last = append(last[:0], line...)
		}
		return true
	})
	var rec struct {
		Message struct {
			StopReason   string          `json:"stopReason"`
			ErrorMessage string          `json:"errorMessage"`
			Content      json.RawMessage `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal(last, &rec) != nil {
		return
	}
	s.StopReason = rec.Message.StopReason
	switch s.StopReason {
	case "stop":
		s.Report = textOf(rec.Message.Content)
	case "error":
		s.Error = rec.Message.ErrorMessage
	}
}

// readBatches reads the rest of a worker's transcript.
func (s *SavedSubagent) readBatches(r *bufio.Reader) {
	over := false
	// omp writes the task again as it readies the worker for a batch.
	ready := s.StartedAt
	eachLine(r, func(start []byte) bool {
		if has(start, "session_init") {
			if m := recordTime.FindSubmatch(start[:min(len(start), 200)]); m != nil {
				if at, err := time.Parse(time.RFC3339, string(m[1])); err == nil {
					ready = at.UnixMilli()
				}
			}
			return false
		}
		// The omp that ran the pool ended: what comes after is not of the batch.
		over = over || bytes.Contains(start[:min(len(start), 200)], []byte(`"customType":"session_exit"`))
		head := start[:min(len(start), 400)]
		return !over && has(start, "message") && !bytes.Contains(head, []byte(`"role":"toolResult"`))
	}, func(line []byte) bool {
		if line == nil {
			return !over
		}
		var rec struct {
			Timestamp time.Time `json:"timestamp"`
			Message   struct {
				Role    string          `json:"role"`
				Content json.RawMessage `json:"content"`
				Usage   struct {
					Cost struct {
						Total float64 `json:"total"`
					} `json:"cost"`
				} `json:"usage"`
			} `json:"message"`
		}
		if json.Unmarshal(line, &rec) != nil {
			return true
		}
		at := rec.Timestamp.UnixMilli()
		if rec.Message.Role == "user" {
			text := textOf(rec.Message.Content)
			if m := batchMark.FindStringSubmatch(text); m != nil {
				s.Batches = append(s.Batches, m[2])
				s.Last = &LastBatch{Task: text, StartedAt: ready}
			}
		}
		if s.Last != nil {
			s.Last.DurationMs = max(0, at-s.Last.StartedAt)
			s.Last.Cost += rec.Message.Usage.Cost.Total
		}
		return true
	})
	if s.Last == nil {
		// Cut before its first message.
		s.Last = &LastBatch{Task: s.Task, StartedAt: s.StartedAt}
		if m := batchMark.FindStringSubmatch(s.Task); m != nil {
			s.Batches = []string{m[2]}
		}
	}
}

// has reports whether the line that starts with start is a record of type kind:
// omp writes the type first.
func has(start []byte, kind string) bool {
	return bytes.HasPrefix(start, []byte(`{"type":"`+kind+`"`))
}

// textOf is the text of a message's content: a string, or its text blocks.
func textOf(content json.RawMessage) string {
	var text string
	if json.Unmarshal(content, &text) == nil {
		return text
	}
	var blocks []struct {
		Text string `json:"text"`
	}
	_ = json.Unmarshal(content, &blocks)
	var b strings.Builder
	for _, block := range blocks {
		b.WriteString(block.Text)
	}
	return b.String()
}

// eachLine goes through the lines of r until do says false. want sees how each
// one starts; one it does not want is passed over without being kept, and do
// gets nil for it.
func eachLine(r *bufio.Reader, want func(start []byte) bool, do func(line []byte) bool) {
	var kept []byte
	for {
		part, err := r.ReadSlice('\n')
		if len(part) == 0 {
			return
		}
		line := part
		keep := want(part)
		if errors.Is(err, bufio.ErrBufferFull) {
			kept = kept[:0]
			for {
				if keep {
					kept = append(kept, part...)
				}
				if !errors.Is(err, bufio.ErrBufferFull) {
					break
				}
				part, err = r.ReadSlice('\n')
			}
			line = kept
		}
		if !keep {
			line = nil
		}
		if !do(line) || err != nil {
			return
		}
	}
}
