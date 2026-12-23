package agent

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"unicode"
	"unicode/utf16"
	"unicode/utf8"
	"unsafe"
)

// The search reads the session files each time, newest first: no copy of
// their text is kept. Most of a session is tool output, skipped by its role
// before its line is decoded, and a user or assistant line is decoded only
// when its JSON holds the query's anchor.

// messageText is the text of a user or assistant message: a prompt's text, a
// reply's text blocks, without its thinking and tool calls.
type messageText struct {
	user      bool
	timestamp int64 // message.timestamp, ms
	text      string
}

// roleAt finds the role of a message record near the start of its line, where
// omp writes it; "" when it is not there.
func roleAt(line []byte) string {
	head := line[:min(len(line), 512)]
	i := bytes.Index(head, []byte(`"role":"`))
	if i < 0 {
		return ""
	}
	rest := head[i+len(`"role":"`):]
	if j := bytes.IndexByte(rest, '"'); j >= 0 {
		return string(rest[:j])
	}
	return ""
}

// mayBeMessage tells, from the start of a line, whether it can be a user or
// assistant message: tool output and the other records are not.
func mayBeMessage(head []byte) bool {
	switch roleAt(head) {
	case "user", "assistant", "":
		return true
	}
	return false
}

func parseMessageText(line []byte) (messageText, bool) {
	line = bytes.TrimSpace(line)
	var typ, role string
	var ts float64
	var text strings.Builder
	readMessage := func(key []byte, v int) int {
		switch string(key) {
		case "role":
			s, end, _ := stringAt(line, v)
			role = s
			return end
		case "timestamp":
			end := skipValue(line, v)
			ts = 0
			if end > v {
				if f, err := strconv.ParseFloat(string(line[v:end]), 64); err == nil {
					ts = f
				}
			}
			return end
		case "content":
			text.Reset()
			return messageBody(line, v, &text)
		}
		return -1
	}
	if eachField(line, 0, func(key []byte, v int) int {
		switch string(key) {
		case "type":
			s, end, _ := stringAt(line, v)
			typ = s
			return end
		case "message":
			// A repeated key replaces the message read before.
			role, ts = "", 0
			text.Reset()
			return eachField(line, v, readMessage)
		}
		return -1
	}) < 0 || typ != "message" || (role != "user" && role != "assistant") {
		return messageText{}, false
	}
	if strings.TrimSpace(text.String()) == "" {
		return messageText{}, false
	}
	return messageText{user: role == "user", timestamp: int64(ts), text: text.String()}, true
}

// messageBody writes the text of the content at line[v] to w, its text
// blocks a line apart (the UI shows them apart, so a match does not run
// across two), and returns the content's end.
func messageBody(line []byte, v int, w *strings.Builder) int {
	if v < len(line) && line[v] == '"' {
		s, end, _ := stringAt(line, v)
		w.WriteString(s)
		return end
	}
	return eachElement(line, v, func(e int) int {
		var typ, text string
		end := eachField(line, e, func(key []byte, v int) int {
			switch string(key) {
			case "type":
				s, end, _ := stringAt(line, v)
				typ = s
				return end
			case "text":
				s, end, _ := stringAt(line, v)
				text = s
				return end
			}
			return -1
		})
		if typ == "text" {
			if w.Len() > 0 {
				w.WriteByte('\n')
			}
			w.WriteString(text)
		}
		return end
	})
}

// anchor is the longest run of letters and digits of a folded query. A line
// whose text holds the query holds the anchor in its JSON, each character as
// itself, as one that folds to it (a capital, an accented letter) or as a \u
// escape of one: a run of letters has no white space or quotes, which JSON
// or the text may write another way.
type anchor struct {
	runes []rune
	// start marks the bytes a match can start with.
	start [256]bool
}

func newAnchor(q string) *anchor {
	var best, run []rune
	for _, r := range q {
		if !unicode.IsLetter(r) && !unicode.IsDigit(r) {
			run = nil
			continue
		}
		run = append(run, r)
		if len(run) > len(best) {
			best = run
		}
	}
	if len(best) == 0 {
		return nil
	}
	a := &anchor{runes: best}
	for b := range utf8.RuneSelf {
		a.start[b] = foldRune(rune(b)) == best[0]
	}
	a.start['\\'] = true
	for b := 0xc0; b < 0x100; b++ {
		a.start[b] = true
	}
	return a
}

// in reports whether line holds the anchor.
func (a *anchor) in(line []byte) bool {
	for i, b := range line {
		if a.start[b] && a.at(line[i:]) {
			return true
		}
	}
	return false
}

func (a *anchor) at(b []byte) bool {
	for _, want := range a.runes {
		r, n := jsonRune(b)
		if n == 0 || foldRune(r) != want {
			return false
		}
		b = b[n:]
	}
	return true
}

// jsonRune decodes the character at the start of b as a JSON string holds it,
// itself or a \u escape, and its length; 0 for another escape.
func jsonRune(b []byte) (rune, int) {
	if len(b) == 0 {
		return 0, 0
	}
	if b[0] < utf8.RuneSelf {
		if b[0] != '\\' {
			return rune(b[0]), 1
		}
		r, ok := unicodeEscape(b)
		if !ok {
			return 0, 0
		}
		if utf16.IsSurrogate(r) {
			if low, ok := unicodeEscape(b[6:]); ok {
				if d := utf16.DecodeRune(r, low); d != utf8.RuneError {
					return d, 12
				}
			}
		}
		return r, 6
	}
	return utf8.DecodeRune(b)
}

// unicodeEscape decodes a \uXXXX escape at the start of b.
func unicodeEscape(b []byte) (rune, bool) {
	if len(b) < 6 || b[0] != '\\' || b[1] != 'u' {
		return 0, false
	}
	var r rune
	for _, c := range b[2:6] {
		switch {
		case '0' <= c && c <= '9':
			c -= '0'
		case 'a' <= c && c <= 'f':
			c -= 'a' - 10
		case 'A' <= c && c <= 'F':
			c -= 'A' - 10
		default:
			return 0, false
		}
		r = r<<4 | rune(c)
	}
	return r, true
}

// SearchHit is one match in a session's messages.
type SearchHit struct {
	Role string `json:"role"`
	// Timestamp is the message's own (message.timestamp, ms): with the role,
	// it finds the message in the conversation.
	Timestamp int64 `json:"timestamp"`
	// Text is the message's text around the match; Before and After say it
	// was cut there.
	Text   string `json:"text"`
	Before bool   `json:"before"`
	After  bool   `json:"after"`
}

// SearchResult holds the matches in one session.
type SearchResult struct {
	// Rank is the session's place in the list searched.
	Rank    int            `json:"rank"`
	Session SessionSummary `json:"session"`
	Hits    []SearchHit    `json:"hits"`
	// More says the session has more matches than Hits.
	More bool `json:"more"`
}

// SearchOptions limits a search.
type SearchOptions struct {
	// PerSession is the most matches kept per session.
	PerSession int
	// MaxSessions stops the search once that many sessions matched.
	MaxSessions int
	Workers     int
}

// Text kept around a match, in bytes: the UI cuts it to fit.
const (
	snippetBefore = 120
	snippetAfter  = 240
)

// Search looks for query, without case or accents, in the user and assistant
// messages of the sessions, the branches folded into each one included, with
// opt.Workers sessions at a time in the order given. It calls emit, from one
// goroutine, for each session with a match as soon as it is searched, and
// returns when the sessions are done, MaxSessions matched or ctx ends.
func Search(ctx context.Context, sessions []SessionSummary, query string, opt SearchOptions, emit func(SearchResult)) error {
	q := FoldQuery(query)
	if q == "" {
		return nil
	}
	// Once MaxSessions matched, no more sessions are handed out; the ones
	// being searched finish and are dropped.
	dispatch, stop := context.WithCancel(ctx)
	defer stop()
	next := make(chan int)
	results := make(chan SearchResult)
	var wg sync.WaitGroup
	for range max(opt.Workers, 1) {
		wg.Go(func() {
			s := &searcher{ctx: dispatch, q: []byte(q), anchor: newAnchor(q), r: bufio.NewReaderSize(nil, 256<<10)}
			for i := range next {
				r := s.session(sessions[i], opt.PerSession)
				if dispatch.Err() != nil {
					return
				}
				if len(r.Hits) > 0 {
					r.Rank = i
					results <- r
				}
			}
		})
	}
	go func() {
		defer close(next)
		for i := range sessions {
			select {
			case next <- i:
			case <-dispatch.Done():
				return
			}
		}
	}()
	go func() {
		wg.Wait()
		close(results)
	}()
	matched := 0
	for r := range results {
		if ctx.Err() != nil || (opt.MaxSessions > 0 && matched >= opt.MaxSessions) {
			continue
		}
		emit(r)
		if matched++; matched == opt.MaxSessions {
			stop()
		}
	}
	return ctx.Err()
}

// searcher looks for a folded query in session files, one at a time.
type searcher struct {
	ctx    context.Context
	q      []byte
	anchor *anchor
	r      *bufio.Reader
	long   []byte // a line longer than the reader's buffer
	fold   []byte
}

// session finds the query in a session and the branches folded into it, up
// to perSession messages. A file it cannot read is left out.
func (s *searcher) session(x SessionSummary, perSession int) SearchResult {
	r := SearchResult{Session: x}
	var seen map[string]bool
	for _, file := range append([]string{x.File}, x.Family...) {
		f, err := os.Open(file)
		if err != nil {
			continue
		}
		_ = s.lines(f, func(line []byte) bool {
			if s.anchor != nil && !s.anchor.in(line) {
				return true
			}
			m, ok := parseMessageText(line)
			if !ok {
				return true
			}
			// A prompt is searched as pipa shows it, its model mentions as names.
			if m.user {
				m.text = lineMentionNames(line, TypedPrompt(m.text))
			}
			// The anchor was maybe in the JSON around the text: look for it
			// in the text before folding it.
			if s.anchor != nil && !s.anchor.in(unsafe.Slice(unsafe.StringData(m.text), len(m.text))) {
				return true
			}
			s.fold, _ = foldText(s.fold[:0], nil, m.text)
			at := bytes.Index(s.fold, s.q)
			if at < 0 {
				return true
			}
			role := "assistant"
			if m.user {
				role = "user"
			}
			// A branch repeats the messages before it forked.
			key := role + strconv.FormatInt(m.timestamp, 10)
			if seen[key] {
				return true
			}
			if seen == nil {
				seen = map[string]bool{}
			}
			seen[key] = true
			if len(r.Hits) == perSession {
				r.More = true
				return false
			}
			r.Hits = append(r.Hits, hitAt(m, role, at, len(s.q)))
			return true
		})
		f.Close()
		if r.More || s.ctx.Err() != nil {
			break
		}
	}
	return r
}

// keepLong is the most a searcher keeps of the buffer of a long line.
const keepLong = 4 << 20

// searchLineMax is the longest line searched: an image or a long paste fits.
// Reading a message costs several times its size (its text, folded, the
// offsets of a hit), and a search reads every session of the list.
const searchLineMax = 16 << 20

// lines calls fn with each whole line of f that may be a user or assistant
// message, until fn returns false or the search ends. A line still being
// written is left out; one too long for the reader is put together only when
// its start says it may be a message, and skipped past searchLineMax.
func (s *searcher) lines(f io.Reader, fn func([]byte) bool) error {
	s.r.Reset(f)
	defer func() {
		if cap(s.long) > keepLong {
			s.long = nil
		}
	}()
	long, skip := false, false
	for n := 0; ; n++ {
		if n%1024 == 0 && s.ctx.Err() != nil {
			return s.ctx.Err()
		}
		chunk, err := s.r.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			if !long {
				long, skip = true, !mayBeMessage(chunk)
				s.long = s.long[:0]
			}
			if !skip && len(s.long)+len(chunk) > searchLineMax {
				skip, s.long = true, s.long[:0]
			}
			if !skip {
				// Doubling: Go's own growth of a large slice copies it several times over.
				if len(s.long)+len(chunk) > cap(s.long) {
					s.long = slices.Grow(s.long, max(len(s.long), len(chunk)))
				}
				s.long = append(s.long, chunk...)
			}
			continue
		}
		if err != nil {
			if err == io.EOF {
				return nil
			}
			return err
		}
		line := chunk
		if long {
			long = false
			if skip {
				continue
			}
			s.long = append(s.long, chunk...)
			line = s.long
		} else if !mayBeMessage(line) {
			continue
		}
		if !fn(line) {
			return nil
		}
	}
}

// hitAt is the hit for the match of n folded bytes at folded offset at in m.
// The offsets in the text of the match's ends come from folding it again in
// pieces, each dropped once past: offsets take four bytes per byte folded,
// too much to hold for a whole long message.
func hitAt(m messageText, role string, at, n int) SearchHit {
	const piece = 64 << 10
	var (
		dst   []byte
		pos   = make([]int32, 0, piece)
		start = -1
		end   = -1
		done  int // folded bytes of the pieces before
		space = true
	)
	for i := 0; i < len(m.text) && end < 0; {
		j := min(i+piece, len(m.text))
		// Cut at a character's start: half a character folds to another.
		for j < len(m.text) && !utf8.RuneStart(m.text[j]) {
			j++
		}
		dst, pos, space = foldMore(dst[:0], pos[:0], m.text[i:j], i, space)
		if start < 0 && at < done+len(pos) {
			start = int(pos[at-done])
		}
		if last := at + n - 1; last < done+len(pos) {
			end = int(pos[last-done])
		}
		done += len(pos)
		i = j
	}
	_, size := utf8.DecodeRuneInString(m.text[end:])
	end += size
	from := max(start-snippetBefore, 0)
	for from > 0 && !utf8.RuneStart(m.text[from]) {
		from--
	}
	to := min(end+snippetAfter, len(m.text))
	for to < len(m.text) && !utf8.RuneStart(m.text[to]) {
		to++
	}
	return SearchHit{Role: role, Timestamp: m.timestamp, Text: m.text[from:to], Before: from > 0, After: to < len(m.text)}
}
