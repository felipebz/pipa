package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"
)

func TestFoldQuery(t *testing.T) {
	for in, want := range map[string]string{
		"  Ação\n  ÉPICA ": "acao epica",
		"Configuração":     "configuracao",
		"ÍNDICE i ı":       "indice i ı",
		"naïve café ñ ß":   "naive cafe n ß",
		"emoji 🪁 ok":       "emoji 🪁 ok",
	} {
		if got := FoldQuery(in); got != want {
			t.Errorf("FoldQuery(%q) = %q, want %q", in, got, want)
		}
	}
}

// sessionLines writes a session from records: "u:text" a prompt, "a:text" a
// reply, "t:text" a reply's thinking, "r:text" tool output.
func sessionLines(t *testing.T, path string, ts int64, records ...string) {
	t.Helper()
	lines := []string{`{"type":"session","version":3,"id":"` + filepath.Base(path) + `","cwd":"/p"}`}
	for i, r := range records {
		kind, text, _ := strings.Cut(r, ":")
		q, _ := json.Marshal(text)
		var msg string
		switch kind {
		case "u":
			msg = fmt.Sprintf(`{"role":"user","content":[{"type":"text","text":%s}],"timestamp":%d}`, q, ts+int64(i))
		case "a":
			msg = fmt.Sprintf(`{"role":"assistant","content":[{"type":"thinking","thinking":"hmm"},{"type":"text","text":%s},{"type":"toolCall","id":"x","name":"bash","arguments":{"command":"echo segredo"}}],"timestamp":%d}`, q, ts+int64(i))
		case "t":
			msg = fmt.Sprintf(`{"role":"assistant","content":[{"type":"thinking","thinking":%s}],"timestamp":%d}`, q, ts+int64(i))
		case "r":
			msg = fmt.Sprintf(`{"role":"toolResult","toolCallId":"x","content":[{"type":"text","text":%s}],"timestamp":%d}`, q, ts+int64(i))
		}
		lines = append(lines, `{"type":"message","id":"m`+fmt.Sprint(i)+`","message":`+msg+`}`)
	}
	writeFile(t, path, strings.Join(lines, "\n")+"\n")
}

func search(t *testing.T, sessions []SessionSummary, q string, opt SearchOptions) []SearchResult {
	t.Helper()
	if opt.Workers == 0 {
		opt.Workers = 4
	}
	var out []SearchResult
	if err := Search(context.Background(), sessions, q, opt, func(r SearchResult) { out = append(out, r) }); err != nil {
		t.Fatal(err)
	}
	return out
}

func TestSearchMessagesWithoutCaseOrAccents(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "s.jsonl")
	long := strings.Repeat("palavra ", 80)
	sessionLines(t, file, 1000,
		"u:Revise a Configuração do ÍNDICE, por favor",
		"t:pensando em segredo",
		"r:saída com segredo",
		"a:"+long+"Pronto: a configuracao do indice ficou assim. "+long,
	)
	sessions := []SessionSummary{{File: file}}

	got := search(t, sessions, "CONFIGURAÇÃO do índice", SearchOptions{PerSession: 5})
	if len(got) != 1 || len(got[0].Hits) != 2 {
		t.Fatalf("results %+v", got)
	}
	user, reply := got[0].Hits[0], got[0].Hits[1]
	if user.Role != "user" || user.Timestamp != 1000 || user.Text != "Revise a Configuração do ÍNDICE, por favor" || user.Before || user.After {
		t.Errorf("prompt hit %+v", user)
	}
	if reply.Role != "assistant" || reply.Timestamp != 1003 || !reply.Before || !reply.After || !strings.Contains(reply.Text, "Pronto: a configuracao do indice") {
		t.Errorf("reply hit %+v", reply)
	}
	if len(reply.Text) > snippetBefore+snippetAfter+40 {
		t.Errorf("reply hit keeps %d bytes", len(reply.Text))
	}
	// Thinking, tool calls and tool output are not searched.
	if got := search(t, sessions, "segredo", SearchOptions{PerSession: 5}); len(got) != 0 {
		t.Errorf("found in thinking or tool output: %+v", got)
	}
}

func TestSearchLimitsAndBranches(t *testing.T) {
	dir := t.TempDir()
	var sessions []SessionSummary
	for i := range 6 {
		f := filepath.Join(dir, fmt.Sprintf("s%d.jsonl", i))
		sessionLines(t, f, 1000, "u:alvo um", "a:alvo dois", "u:alvo três", "a:outro")
		sessions = append(sessions, SessionSummary{File: f})
	}
	// A branch repeats the messages it forked from and adds its own.
	branch := filepath.Join(dir, "branch.jsonl")
	sessionLines(t, branch, 1000, "u:alvo um", "a:alvo dois", "u:alvo três", "a:alvo no ramo")
	sessions[0].Family = []string{branch}

	got := search(t, sessions[:1], "alvo", SearchOptions{PerSession: 10})
	if len(got) != 1 || len(got[0].Hits) != 4 || got[0].More {
		t.Fatalf("a session and its branch: %+v", got)
	}
	got = search(t, sessions[:1], "alvo", SearchOptions{PerSession: 2})
	if len(got[0].Hits) != 2 || !got[0].More {
		t.Fatalf("per session limit: %+v", got)
	}
	got = search(t, sessions, "alvo", SearchOptions{PerSession: 1, MaxSessions: 3})
	if len(got) != 3 {
		t.Fatalf("session limit: %d results", len(got))
	}
}

func TestSearchFollowsFileChanges(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "s.jsonl")
	sessionLines(t, file, 1000, "u:primeira pergunta")
	sessions := []SessionSummary{{File: file}}
	if got := search(t, sessions, "primeira", SearchOptions{PerSession: 5}); len(got) != 1 {
		t.Fatalf("before: %+v", got)
	}
	// omp appends to the session.
	f, err := os.OpenFile(file, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprintln(f, `{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"resposta nova"}],"timestamp":2000}}`)
	// A line still being written is read once it ends.
	fmt.Fprint(f, `{"type":"message","message":{"role":"user","content":"metade`)
	f.Close()
	if got := search(t, sessions, "resposta nova", SearchOptions{PerSession: 5}); len(got) != 1 || got[0].Hits[0].Timestamp != 2000 {
		t.Fatalf("appended reply: %+v", got)
	}
	if got := search(t, sessions, "metade", SearchOptions{PerSession: 5}); len(got) != 0 {
		t.Fatalf("a half-written line: %+v", got)
	}
	f, _ = os.OpenFile(file, os.O_APPEND|os.O_WRONLY, 0)
	fmt.Fprintln(f, ` e fim","timestamp":3000}}`)
	f.Close()
	if got := search(t, sessions, "metade e fim", SearchOptions{PerSession: 5}); len(got) != 1 {
		t.Fatalf("the line once written: %+v", got)
	}
	// Rewritten from scratch, shorter: the old text goes.
	sessionLines(t, file, 1000, "u:outra conversa")
	if got := search(t, sessions, "primeira", SearchOptions{PerSession: 5}); len(got) != 0 {
		t.Fatalf("old text after a rewrite: %+v", got)
	}
	if got := search(t, sessions, "outra conversa", SearchOptions{PerSession: 5}); len(got) != 1 {
		t.Fatalf("new text after a rewrite: %+v", got)
	}
}

func TestSearchCancel(t *testing.T) {
	dir := t.TempDir()
	var sessions []SessionSummary
	for i := range 300 {
		f := filepath.Join(dir, fmt.Sprintf("s%d.jsonl", i))
		sessionLines(t, f, 1000, "u:"+strings.Repeat("texto comum ", 200)+"agulha")
		sessions = append(sessions, SessionSummary{File: f})
	}
	ctx, cancel := context.WithCancel(context.Background())
	var emitted atomic.Int64
	start := time.Now()
	err := Search(ctx, sessions, "agulha", SearchOptions{PerSession: 1, Workers: 4}, func(SearchResult) {
		if emitted.Add(1) == 1 {
			cancel()
		}
	})
	if err == nil {
		t.Error("a cancelled search reports it")
	}
	if n := emitted.Load(); n != 1 {
		t.Errorf("%d results after the cancel, want only the first", n-1)
	}
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("cancel took %v", took)
	}
}

func TestSearchEscapedAndLongLines(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "s.jsonl")
	big := strings.Repeat("x", 400<<10)
	lines := []string{
		`{"type":"session","version":3,"id":"s","cwd":"/p"}`,
		// JSON may write a character as a \u escape, a pair past the BMP.
		`{"type":"message","id":"1","message":{"role":"user","content":"Revise a CONFIGURA\u00c7\u00c3O \ud83e\ude81 pipa","timestamp":1}}`,
		// Tool output longer than the reader's buffer is skipped unread.
		`{"type":"message","id":"2","message":{"role":"toolResult","toolCallId":"x","content":[{"type":"text","text":"` + big + ` agulha"}],"timestamp":2}}`,
		// A long reply is put together.
		`{"type":"message","id":"3","message":{"role":"assistant","content":[{"type":"text","text":"` + big + ` agulha final"}],"timestamp":3}}`,
		// Text blocks are apart: no match across them.
		`{"type":"message","id":"4","message":{"role":"assistant","content":[{"type":"text","text":"meia"},{"type":"text","text":"noite"}],"timestamp":4}}`,
	}
	writeFile(t, file, strings.Join(lines, "\n")+"\n")
	sessions := []SessionSummary{{File: file}}

	for q, want := range map[string]int64{"configuração 🪁": 1, "Configuracao": 1, "agulha": 3, "AGULHA FINAL": 3} {
		got := search(t, sessions, q, SearchOptions{PerSession: 5})
		if len(got) != 1 || len(got[0].Hits) != 1 || got[0].Hits[0].Timestamp != want {
			t.Errorf("%q: %+v", q, got)
		}
	}
	if got := search(t, sessions, "meianoite", SearchOptions{PerSession: 5}); len(got) != 0 {
		t.Errorf("a match across text blocks: %+v", got)
	}
}

// A message past searchLineMax is skipped, not put together: what a search
// allocates is bounded by searchLineMax, and the lines after it are searched.
func TestSearchSkipsALineTooLong(t *testing.T) {
	file := filepath.Join(t.TempDir(), "s.jsonl")
	f, err := os.Create(file)
	if err != nil {
		t.Fatal(err)
	}
	f.WriteString(`{"type":"session","version":3,"id":"s","cwd":"/p"}` + "\n")
	f.WriteString(`{"type":"message","id":"1","message":{"role":"user","content":"agulha `)
	chunk := strings.Repeat("x", 1<<20)
	for range 3 * searchLineMax / len(chunk) {
		f.WriteString(chunk)
	}
	f.WriteString(`","timestamp":1}}` + "\n")
	f.WriteString(`{"type":"message","id":"2","message":{"role":"assistant","content":"agulha depois","timestamp":2}}` + "\n")
	f.Close()

	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	got := search(t, []SessionSummary{{File: file}}, "agulha", SearchOptions{PerSession: 5})
	runtime.ReadMemStats(&after)
	if len(got) != 1 || len(got[0].Hits) != 1 || got[0].Hits[0].Timestamp != 2 {
		t.Fatalf("hits %+v", got)
	}
	if grew := after.TotalAlloc - before.TotalAlloc; grew > 4*searchLineMax {
		t.Errorf("searching allocated %d MiB", grew>>20)
	}
}

// hitAt folds the text again in pieces: its hit is the one the whole text's
// offsets give, for a match anywhere, across accents, case, runs of white
// space and characters whose fold has another length (Ⱥ folds to 3 bytes),
// at the pieces' edges too.
func TestHitAtFoldsInPieces(t *testing.T) {
	unit := "  Olá   Mundo\tCONFIGURAÇÃO ẞtraße  \n Ⱥⱥ final ação "
	texts := []string{
		unit + "fim",
		strings.Repeat(unit, 200<<10/len(unit)) + "fim",
		strings.Repeat("Ⱥ", 100<<10) + " agulha",
	}
	for _, text := range texts {
		m := messageText{text: text}
		folded, pos := foldText(nil, []int32{}, text)
		for at := range len(folded) {
			// Every match of a short text; of a long one, some, and all near an edge.
			if edge := int(pos[at]) % (64 << 10); len(text) > 4096 && at%997 != 0 && edge > 8 && edge < 64<<10-8 {
				continue
			}
			for _, n := range []int{1, 3} {
				if at+n > len(folded) {
					continue
				}
				if got, want := hitAt(m, "user", at, n), hitFrom(m, pos, at, n); got != want {
					t.Fatalf("at %d n %d: %+v, want %+v", at, n, got, want)
				}
			}
		}
	}
}

// hitFrom is hitAt from the offsets of the whole text.
func hitFrom(m messageText, pos []int32, at, n int) SearchHit {
	start, end := int(pos[at]), int(pos[at+n-1])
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
	return SearchHit{Role: "user", Text: m.text[from:to], Before: from > 0, After: to < len(m.text)}
}

func TestAnchor(t *testing.T) {
	if a := newAnchor(FoldQuery("-- ?")); a != nil {
		t.Errorf("anchor of a query without letters: %q", string(a.runes))
	}
	a := newAnchor(FoldQuery("a configuração, já"))
	if string(a.runes) != "configuracao" {
		t.Fatalf("anchor %q", string(a.runes))
	}
	for line, want := range map[string]bool{
		`"CONFIGURAÇÃO"`:               true,
		`"configura\u00E7\u00e3o"`:     true,
		`"xconfiguracaox"`:             true,
		`"configura\\u00e7\u00e3o"`:    false,
		`"configura cao"`:              false,
		`"configuraca"`:                false,
		`"configura\u00e7\u00e3`:       false,
		`"configura\u00g7\u00e3o"`:     false,
		`"config` + "\xff" + `uracao"`: false,
	} {
		if got := a.in([]byte(line)); got != want {
			t.Errorf("in(%s) = %v, want %v", line, got, want)
		}
	}
}

func TestStringAt(t *testing.T) {
	for in, want := range map[string]string{
		`"plain"`:                "plain",
		`"a\"b\\c\/d\n\t\r\b\f"`: "a\"b\\c/d\n\t\r\b\f",
		`"\u00e7\u00C3o"`:        "çÃo",
		`"pipa \ud83e\ude81!"`:   "pipa 🪁!",
		`"lone \ud83e x"`:        "lone \uFFFD x",
		`"low \ude81"`:           "low \uFFFD",
		`"ends with \\"`:         `ends with \`,
	} {
		got, end, ok := stringAt([]byte(in+",1"), 0)
		if !ok || got != want || end != len(in) {
			t.Errorf("stringAt(%s) = %q, %d, %v; want %q, %d", in, got, end, ok, want, len(in))
		}
	}
	for _, bad := range []string{`"open`, `"bad \x"`, `"short \u12"`, `x`} {
		if _, _, ok := stringAt([]byte(bad), 0); ok {
			t.Errorf("stringAt(%s) read it", bad)
		}
	}
}
