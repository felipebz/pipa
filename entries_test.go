package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
)

// trimEntries cuts an answer of get_entries.
func trimEntries(raw json.RawMessage) (SessionEntries, error) {
	return summaries(readEntries(func(map[string]any) (json.RawMessage, error) { return raw, nil }, "", "", 1))
}

func TestTrimEntries(t *testing.T) {
	raw := json.RawMessage(`{"leafId":"lab1","entries":[
		{"type":"model_change","id":"m0","parentId":null,"timestamp":"2026-01-01T00:00:00.000Z","model":"fake/fake-model"},
		{"type":"message","id":"u1","parentId":"m0","timestamp":"2026-01-01T00:00:01.000Z","message":{"role":"user","content":[{"type":"text","text":"first\n question"},{"type":"image","data":"AAAA","mimeType":"image/png"}],"attribution":"user","timestamp":1767225601000}},
		{"type":"message","id":"a1","parentId":"u1","timestamp":"2026-01-01T00:00:02.000Z","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hm"},{"type":"text","text":"` + strings.Repeat("x", 200) + `"}],"timestamp":1767225602000}},
		{"type":"message","id":"u2","parentId":"a1","timestamp":"2026-01-01T00:00:03.000Z","message":{"role":"user","content":"plain string ^fake/fake-text-model","richText":["plain string ",{"type":"model","selector":"fake/fake-text-model","name":"Fake Text Model","agent":"m1"}],"timestamp":1767225603000}},
		{"type":"branch_summary","id":"b1","parentId":"a1","timestamp":"2026-01-01T00:00:04.000Z","summary":"We tried B."},
		{"type":"label","id":"lab1","parentId":"b1","timestamp":"2026-01-01T00:00:05.000Z","targetId":"u1","label":"start"},
		{"type":"label","id":"lab2","parentId":"lab1","timestamp":"2026-01-01T00:00:06.000Z","targetId":"u2"},
		{"type":"custom","customType":"shake-delta-v1","id":"s1","parentId":"lab2","timestamp":"2026-01-01T00:00:07.000Z","data":{"at":1,"ops":[{"replacement":"AAAA"}],"anchor":{"entryId":"a1","tokensRemoved":900},"marker":{"method":"shake","trigger":"shake","tokensBefore":4000,"tokensFreed":900}}},
		{"type":"custom","customType":"tool_execution_start","id":"x1","parentId":"s1","timestamp":"2026-01-01T00:00:08.000Z","data":{"toolName":"read"}},
		{"type":"mode_change","id":"g1","parentId":"x1","timestamp":"2026-01-01T00:00:09.000Z","mode":"goal","data":{"goal":{"id":"15f","objective":"Ship it","status":"budget-limited","tokensUsed":700,"tokenBudget":600,"timeUsedSeconds":3,"createdAt":1,"updatedAt":2}}},
		{"type":"mode_change","id":"g2","parentId":"g1","timestamp":"2026-01-01T00:00:10.000Z","mode":"none"},
		{"type":"custom","customType":"goal-completed","id":"g3","parentId":"g2","timestamp":"2026-01-01T00:00:11.000Z","data":{"objective":"Ship it","tokensUsed":900,"timeUsedSeconds":4}}
	]}`)
	got, err := trimEntries(raw)
	if err != nil {
		t.Fatal(err)
	}
	if got.LeafID != "lab1" || len(got.Entries) != 12 {
		t.Fatalf("leaf %q, %d entries", got.LeafID, len(got.Entries))
	}
	e := got.Entries
	if e[0].ParentID != "" || e[0].Role != "" {
		t.Errorf("root: %+v", e[0])
	}
	if u := e[1]; u.Role != "user" || u.MsgTime != 1767225601000 || u.Text != "first question" || u.Images != 1 || u.Attribution != "user" || u.ParentID != "m0" {
		t.Errorf("user: %+v", u)
	}
	if a := e[2]; a.Role != "assistant" || len([]rune(a.Text)) != entryTextMax+1 || !strings.HasSuffix(a.Text, "…") {
		t.Errorf("assistant text not clipped: %q", a.Text)
	}
	if e[3].Text != "plain string Fake Text Model" {
		t.Errorf("string content with a model mention: %+v", e[3])
	}
	if e[4].Text != "We tried B." {
		t.Errorf("summary: %+v", e[4])
	}
	if l := e[5]; l.TargetID != "u1" || l.Label == nil || *l.Label != "start" {
		t.Errorf("label: %+v", l)
	}
	if l := e[6]; l.TargetID != "u2" || l.Label != nil {
		t.Errorf("cleared label: %+v", l)
	}
	if s := e[7]; s.Anchor != "a1" || s.Mark == nil || *s.Mark != (ShakeMark{Method: "shake", TokensBefore: 4000, TokensFreed: 900}) {
		t.Errorf("shake: %+v", s)
	}
	if e[8].Mark != nil {
		t.Errorf("other custom entry has a mark: %+v", e[8])
	}
	if g := e[9]; g.Mode != "goal" || g.Goal == nil || g.Goal.Objective != "Ship it" || g.Goal.Status != "budget-limited" || g.Goal.TokensUsed != 700 || g.Goal.TokenBudget == nil || *g.Goal.TokenBudget != 600 {
		t.Errorf("goal mode change: %+v %+v", g, g.Goal)
	}
	if g := e[10]; g.Mode != "none" || g.Goal != nil {
		t.Errorf("mode change without a goal: %+v", g)
	}
	if g := e[11]; g.Goal == nil || *g.Goal != (GoalRecord{Objective: "Ship it", Status: "complete", TokensUsed: 900, TimeUsedSeconds: 4}) {
		t.Errorf("goal completed: %+v", g)
	}
	// The trimmed entries carry no content.
	b, _ := json.Marshal(got)
	if strings.Contains(string(b), "AAAA") || strings.Contains(string(b), "thinking") {
		t.Errorf("content leaked: %s", b)
	}
}

// What a command that ended in the background changed is in its job_result only.
func TestTrimEntriesJobChanges(t *testing.T) {
	entry := func(id, details string) string {
		return `{"type":"custom","customType":"job_result","id":"` + id + `","data":{"toolCallId":"call_` + id + `","toolName":"bash","result":{"content":[{"type":"text","text":"SECRET"}],"details":` + details + `}}}`
	}
	got, err := trimEntries(json.RawMessage(`{"entries":[` + strings.Join([]string{
		entry("a", `{"trace":{"script":"SECRET"},"changes":[{"tool":"edit","args":{"path":"/w/a"}}],"changesOmitted":2}`),
		entry("b", `{"wallTimeMs":1}`),
		entry("c", `null`),
		entry("d", `"odd"`),
	}, ",") + `]}`))
	if err != nil {
		t.Fatal(err)
	}
	if c := got.Entries[0].Changes; c == nil || c.ToolCallID != "call_a" || string(c.Changes) != `[{"tool":"edit","args":{"path":"/w/a"}}]` || string(c.ChangesOmitted) != "2" {
		t.Errorf("changes: %+v", c)
	}
	for _, e := range got.Entries[1:] {
		if e.Changes != nil {
			t.Errorf("%s has changes: %+v", e.ID, e.Changes)
		}
	}
	if b, _ := json.Marshal(got); strings.Contains(string(b), "SECRET") {
		t.Errorf("content leaked: %s", b)
	}
}

// A message the /btw panel passed to the conversation starts a turn as a
// prompt does: it carries the role and timestamp get_messages gives it.
func TestTrimEntriesBtwInject(t *testing.T) {
	raw := json.RawMessage(`{"leafId":"c1","entries":[
		{"type":"custom_message","id":"c1","parentId":"a1","timestamp":"2026-01-01T00:00:12.345Z","customType":"btw-inject","content":[{"type":"text","text":"Pause and\n check the tests"},{"type":"image","data":"AAAA","mimeType":"image/png"}],"display":true,"attribution":"user"}
	]}`)
	got, err := trimEntries(raw)
	if err != nil {
		t.Fatal(err)
	}
	want := EntrySummary{ID: "c1", ParentID: "a1", Type: "custom_message", Time: "2026-01-01T00:00:12.345Z", Role: "custom", MsgTime: 1767225612345, Attribution: "user", CustomType: "btw-inject", Text: "Pause and check the tests", Images: 1}
	want.Size = got.Entries[0].Size
	if len(got.Entries) != 1 || !reflect.DeepEqual(got.Entries[0], want) {
		t.Errorf("got %+v", got.Entries)
	}
}

// The tree shows a /guided-goal as it was typed, not the instructions omp made of it.
func TestTrimEntriesGuidedGoal(t *testing.T) {
	raw := json.RawMessage("{\"leafId\":\"u1\",\"entries\":[" +
		"{\"type\":\"message\",\"id\":\"u1\",\"parentId\":null,\"timestamp\":\"2026-01-01T00:00:01.000Z\",\"message\":{\"role\":\"user\",\"timestamp\":1,\"content\":[{\"type\":\"text\",\"text\":" +
		"\"`/guided-goal`: goal mode.\\n\\n<rough-goal>\\nFix it\\n</rough-goal>\\n\\nInterview the user, then call `goal` with `op: \\\"create\\\"`.\"}]}}]}")
	got, err := trimEntries(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Entries) != 1 || got.Entries[0].Text != "/guided-goal Fix it" {
		t.Errorf("got %+v", got.Entries)
	}
}

// fakeEntries stands for get_entries: omp's entries, which may run past the
// file's, and the leaf. It records each since it is asked.
type fakeEntries struct {
	entries []string // the raw entries, in order
	leaf    string
	asked   []string
	page    int      // how many it gives at most; 0 for an omp that gives no pages
	before  []string // each before it is asked
}

func (f *fakeEntries) at(id string) int {
	return slices.IndexFunc(f.entries, func(e string) bool { return strings.Contains(e, `"id":"`+id+`"`) })
}

func (f *fakeEntries) get(params map[string]any) (json.RawMessage, error) {
	after, _ := params["since"].(string)
	f.asked = append(f.asked, after)
	from := 0
	if after != "" {
		if from = f.at(after) + 1; from == 0 {
			return nil, errors.New("Unknown entries cursor: " + after + " (unknown_since)")
		}
	}
	if f.page > 0 {
		end := len(f.entries)
		before, _ := params["before"].(string)
		if f.before = append(f.before, before); before != "" {
			end = f.at(before)
		}
		first := max(from, end-min(f.page, params["limit"].(int)))
		return json.RawMessage(fmt.Sprintf(`{"leafId":"%s","hasMore":%t,"entries":[%s]}`, f.leaf, first > from, strings.Join(f.entries[first:end], ","))), nil
	}
	return json.RawMessage(`{"leafId":"` + f.leaf + `","entries":[` + strings.Join(f.entries[from:], ",") + `]}`), nil
}

func ids(es SessionEntries) string {
	var out []string
	for _, e := range es.Entries {
		out = append(out, e.ID)
	}
	return strings.Join(out, " ")
}

func entryLine(id, parent, role, text string) string {
	return `{"type":"message","id":"` + id + `","parentId":"` + parent + `","timestamp":"2026-01-01T00:00:01.000Z","message":{"role":"` + role + `","content":[{"type":"text","text":"` + text + `"}],"timestamp":1}}`
}

func TestEntryLogReadsTheFileAndOnlyTheRestFromOmp(t *testing.T) {
	file := filepath.Join(t.TempDir(), "s.jsonl")
	title := `{"type":"title","v":1,"title":"T","pad":"    "}`
	header := `{"type":"session","id":"sess","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/w"}`
	u1, a1, r1 := entryLine("u1", "", "user", "hello"), entryLine("a1", "u1", "assistant", "hi"), entryLine("r1", "a1", "toolResult", strings.Repeat("big ", 100))
	u2 := entryLine("u2", "r1", "user", "again")
	if err := os.WriteFile(file, []byte(title+"\n"+header+"\n"+u1+"\n"+a1+"\n"+r1+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	omp := &fakeEntries{entries: []string{u1, a1, r1, u2}, leaf: "u2"}
	l := &entryLog{}
	got, err := l.read(file, omp.get)
	if err != nil {
		t.Fatal(err)
	}
	// The title slot and the header are no entries; u2, not written yet, comes from omp.
	if ids(got) != "u1 a1 r1 u2" || got.LeafID != "u2" || omp.asked[0] != "r1" {
		t.Fatalf("got %q leaf %q, asked %q", ids(got), got.LeafID, omp.asked)
	}
	if got.Entries[0].Text != "hello" || got.Entries[2].Role != "toolResult" || got.Entries[2].Text != "" {
		t.Errorf("summaries: %+v", got.Entries)
	}

	// omp writes u2 and starts a line it has not finished: only u2 is read, and from where the last read stopped.
	f, err := os.OpenFile(file, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	a2 := entryLine("a2", "u2", "assistant", "done")
	f.WriteString(u2 + "\n" + a2[:20])
	before := l.offset
	omp.entries = append(omp.entries, a2)
	omp.leaf = "a2"
	got, err = l.read(file, omp.get)
	if err != nil {
		t.Fatal(err)
	}
	if ids(got) != "u1 a1 r1 u2 a2" || got.LeafID != "a2" || omp.asked[1] != "u2" || l.offset != before+int64(len(u2))+1 {
		t.Fatalf("got %q leaf %q, asked %q, offset %d after %d", ids(got), got.LeafID, omp.asked, l.offset, before)
	}
	f.WriteString(a2[20:] + "\n")
	f.Close()
	if got, _ = l.read(file, omp.get); ids(got) != "u1 a1 r1 u2 a2" || omp.asked[2] != "a2" {
		t.Fatalf("after the line ends: %q, asked %q", ids(got), omp.asked)
	}

	// A rewrite (a new file renamed over it) is read whole again.
	tmp := file + ".tmp"
	b1 := entryLine("b1", "", "user", "rewritten")
	os.WriteFile(tmp, []byte(header+"\n"+b1+"\n"), 0o600)
	if err := os.Rename(tmp, file); err != nil {
		t.Fatal(err)
	}
	omp.entries, omp.leaf = []string{b1}, "b1"
	if got, _ = l.read(file, omp.get); ids(got) != "b1" || got.Entries[0].Text != "rewritten" {
		t.Fatalf("after a rewrite: %q", ids(got))
	}
}

func TestEntryLogAsksOmpForAllWhenItLacksTheFilesLast(t *testing.T) {
	file := filepath.Join(t.TempDir(), "s.jsonl")
	u1, x1 := entryLine("u1", "", "user", "hello"), entryLine("x1", "u1", "assistant", "dropped")
	os.WriteFile(file, []byte(u1+"\n"+x1+"\n"), 0o600)
	omp := &fakeEntries{entries: []string{u1}, leaf: "u1"}
	got, err := (&entryLog{}).read(file, omp.get)
	if err != nil {
		t.Fatal(err)
	}
	if ids(got) != "u1" || got.LeafID != "u1" || strings.Join(omp.asked, ",") != "x1," {
		t.Fatalf("got %q, asked %q", ids(got), omp.asked)
	}
}

func TestEntryLogWithoutAFileYet(t *testing.T) {
	omp := &fakeEntries{entries: []string{entryLine("u1", "", "user", "hello")}, leaf: "u1"}
	got, err := (&entryLog{}).read(filepath.Join(t.TempDir(), "none.jsonl"), omp.get)
	if err != nil || ids(got) != "u1" || omp.asked[0] != "" {
		t.Fatalf("got %q %v, asked %q", ids(got), err, omp.asked)
	}
}

// A line past entryLineMax is not put together whole: its entry comes from
// its start, the lines after it are read, and the file's end is still known.
// A long line under the bound is read whole. Either way what is allocated
// is bounded by entryLineMax, not by the line.
func TestEntryLogBoundsALongLine(t *testing.T) {
	file := filepath.Join(t.TempDir(), "s.jsonl")
	f, err := os.Create(file)
	if err != nil {
		t.Fatal(err)
	}
	header := `{"type":"session","id":"sess","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/w"}`
	f.WriteString(header + "\n" + entryLine("u1", "", "user", strings.Repeat("a", 1<<20)) + "\n")
	f.WriteString(`{"type":"message","id":"huge","parentId":"u1","timestamp":"2026-01-01T00:00:02.000Z","runtime":{"version":"1"},"message":{"role":"user","content":[{"type":"text","text":"`)
	chunk := strings.Repeat("b", 1<<20)
	for range 3 * entryLineMax / len(chunk) {
		f.WriteString(chunk)
	}
	f.WriteString(`"}],"timestamp":2}}` + "\n" + entryLine("a1", "huge", "assistant", "after") + "\n")
	f.Close()

	l := &entryLog{file: file}
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	if err := l.readFile(); err != nil {
		t.Fatal(err)
	}
	runtime.ReadMemStats(&after)
	if grew := after.TotalAlloc - before.TotalAlloc; grew > 4*entryLineMax {
		t.Errorf("reading allocated %d MiB", grew>>20)
	}
	var got []string
	for _, e := range l.entries {
		got = append(got, e.ID+"<"+e.ParentID+":"+e.Role+":"+e.Time+":"+strings.TrimRight(e.Text, "a…")+"|")
	}
	want := []string{
		"u1<:user:2026-01-01T00:00:01.000Z:|",
		"huge<u1:user:2026-01-01T00:00:02.000Z:|",
		"a1<huge:assistant:2026-01-01T00:00:01.000Z:after|",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("entries %q, want %q", got, want)
	}
	if st, _ := os.Stat(file); l.offset != st.Size() || !strings.HasSuffix(string(l.end), `"after"}],"timestamp":1}}`+"\n") {
		t.Errorf("offset %d of %d, end %q", l.offset, st.Size(), l.end)
	}
}

func TestEntriesSayWhatWasCutShort(t *testing.T) {
	for raw, want := range map[string]string{
		`{"id":"a","type":"message","message":{"role":"assistant","content":[],"stopReason":"stop"}}`:                                                                                                    "",
		`{"id":"a","type":"message","message":{"role":"assistant","content":[],"stopReason":"toolUse"}}`:                                                                                                 "tool",
		`{"id":"a","type":"message","message":{"role":"assistant","content":[],"stopReason":"aborted","errorMessage":"Request was aborted"}}`:                                                            "aborted",
		`{"id":"a","type":"message","message":{"role":"assistant","content":[],"stopReason":"aborted","errorMessage":"Previous OMP process exited before completing the turn."}}`:                        "cut",
		`{"id":"a","type":"message","message":{"role":"toolResult","content":[{"type":"text","text":"ok"}]}}`:                                                                                            "",
		`{"id":"a","type":"message","message":{"role":"toolResult","content":[{"type":"text","text":"Previous OMP process exited before this tool returned; its outcome is unknown."}],"isError":true}}`: "lost",
	} {
		if s, ok := summarize([]byte(raw)); !ok || s.Open != want {
			t.Errorf("%s: %q", raw, s.Open)
		}
	}
	s, _ := summarize([]byte(`{"id":"a","type":"message","message":{"role":"assistant","content":[{"type":"text","text":"Both."},{"type":"toolCall","id":"1","name":"bash"},{"type":"toolCall","id":"2","name":"bash"}],"stopReason":"toolUse"}}`))
	if s.Calls != 2 {
		t.Errorf("%d calls", s.Calls)
	}
}

// Entries has the start of each text; the panel of pinned messages reads one whole.
func TestEntryLogGivesTheWholeOfOneEntry(t *testing.T) {
	file := filepath.Join(t.TempDir(), "s.jsonl")
	plan := "# Plan\\n\\n" + strings.Repeat("step ", 200)
	head := `{"type":"session","id":"sess","timestamp":"2026-01-01T00:00:00.000Z","cwd":"/w"}` + "\n"
	u1, a1 := entryLine("u1", "", "user", "plan it"), entryLine("a1", "u1", "assistant", plan)
	if err := os.WriteFile(file, []byte(head+u1+"\n"+a1+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	l := &entryLog{}
	want := []string{strings.ReplaceAll(plan, `\n`, "\n")}
	if got := entryBlocks(l.line(file, "a1")); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %q", got)
	}
	// omp compacts, which only adds to the file, and the entry is still there; one added since is found too.
	f, _ := os.OpenFile(file, os.O_APPEND|os.O_WRONLY, 0)
	f.WriteString(`{"type":"compaction","id":"c1","parentId":"a1","timestamp":"2026-01-01T00:00:03.000Z","summary":"All of it."}` + "\n")
	f.Close()
	if got := entryBlocks(l.line(file, "a1")); !reflect.DeepEqual(got, want) {
		t.Errorf("after a compaction: %q", got)
	}
	if got := entryBlocks(l.line(file, "c1")); !reflect.DeepEqual(got, []string{"All of it."}) {
		t.Errorf("the summary: %q", got)
	}
	// Rewritten, the file has it elsewhere, or not at all.
	os.WriteFile(file+".tmp", []byte(head+strings.Replace(u1, "plan it", "plan it, please", 1)+"\n"+a1+"\n"), 0o600)
	os.Rename(file+".tmp", file)
	if got := entryBlocks(l.line(file, "a1")); !reflect.DeepEqual(got, want) {
		t.Errorf("after a rewrite: %q", got)
	}
	if got := l.line(file, "c1"); got != nil {
		t.Errorf("an entry gone: %q", got)
	}
}

func TestEntryBlocks(t *testing.T) {
	for raw, want := range map[string][]string{
		`{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hm"},{"type":"text","text":"# One"},{"type":"toolCall","id":"1","name":"bash"},{"type":"text","text":"# Two"}]}}`: {"# One", "# Two"},
		`{"type":"message","message":{"role":"user","content":"ask ^fake/fake-text-model","richText":["ask ",{"type":"model","selector":"fake/fake-text-model","name":"Fake Text Model","agent":"m1"}]}}`:            {"ask Fake Text Model"},
		`{"type":"custom_message","customType":"btw-inject","content":[{"type":"text","text":"Pause and\n check"}]}`:                                                                                                 {"Pause and\n check"},
		`{"type":"label","targetId":"a","label":"x"}`: nil,
	} {
		if got := entryBlocks([]byte(raw)); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: %q", raw, got)
		}
	}
}

// Of a session on another machine the last page comes at once, and the ones
// before it as they are asked for; each is read once.
func TestEntryLogReadsAnotherMachineInPages(t *testing.T) {
	omp := &fakeEntries{page: 2, leaf: "e5"}
	for i := 1; i <= 5; i++ {
		omp.entries = append(omp.entries, entryLine(fmt.Sprintf("e%d", i), "", "user", "hi"))
	}
	l := &entryLog{}
	got, err := l.readHost("/s/a.jsonl", omp.get)
	if err != nil || ids(got) != "e4 e5" || !got.More || !got.Paged || got.LeafID != "e5" {
		t.Fatalf("at first: %q %+v %v", ids(got), got, err)
	}
	// What omp adds goes after them, more than a page too.
	for i := 6; i <= 8; i++ {
		omp.entries = append(omp.entries, entryLine(fmt.Sprintf("e%d", i), "", "user", "hi"))
	}
	if got, err = l.readHost("/s/a.jsonl", omp.get); err != nil || ids(got) != "e4 e5 e6 e7 e8" || !got.More {
		t.Fatalf("with new ones: %q %v", ids(got), err)
	}
	if got, err = l.older("e4", omp.get); err != nil || ids(got) != "e1 e2 e3" || got.More {
		t.Fatalf("older: %q %+v %v", ids(got), got, err)
	}
	asked := len(omp.asked)
	if got, err = l.older("e4", omp.get); err != nil || ids(got) != "e1 e2 e3" || len(omp.asked) != asked {
		t.Fatalf("older again: %q %v, asked %d", ids(got), err, len(omp.asked)-asked)
	}
	if l.next("e5") != "e6" || l.next("e8") != "" {
		t.Errorf("next: %q %q", l.next("e5"), l.next("e8"))
	}
	if _, err = l.older("gone", omp.get); err == nil {
		t.Error("before an entry that is not there")
	}
	// omp lost what it had not written, and another session is another one.
	omp.entries = omp.entries[:3]
	if got, err = l.readHost("/s/a.jsonl", omp.get); err != nil || ids(got) != "e2 e3" || !got.More {
		t.Fatalf("after a loss: %q %v", ids(got), err)
	}
	omp.entries = []string{entryLine("n1", "", "user", "new")}
	if got, err = l.readHost("/s/b.jsonl", omp.get); err != nil || ids(got) != "n1" || got.More {
		t.Fatalf("another session: %q %v", ids(got), err)
	}
}

// An omp before 19.9.2 ignores before and limit, and gives all.
func TestEntryLogOfAnOmpWithoutPages(t *testing.T) {
	omp := &fakeEntries{leaf: "b", entries: []string{entryLine("a", "", "user", "hi"), entryLine("b", "a", "assistant", "yes")}}
	l := &entryLog{}
	if got, err := l.readHost("/s/a.jsonl", omp.get); err != nil || ids(got) != "a b" || got.More || got.Paged {
		t.Fatalf("%q %+v %v", ids(got), got, err)
	}
	if got, err := (&entryLog{}).read(filepath.Join(t.TempDir(), "none"), omp.get); err != nil || ids(got) != "a b" || got.Paged {
		t.Fatalf("here: %q %v", ids(got), err)
	}
}

// The last entry known may have many after it by now.
func TestEntryTextLooksPastAPage(t *testing.T) {
	omp := &fakeEntries{page: 2}
	for i := 1; i <= 7; i++ {
		omp.entries = append(omp.entries, entryLine(fmt.Sprintf("e%d", i), "", "user", fmt.Sprintf("text %d", i)))
	}
	for _, c := range []struct{ entry, after, before string }{{"e2", "e1", ""}, {"e2", "e1", "e3"}, {"e1", "", "e2"}} {
		if got, err := entryText(omp.get, c.entry, c.after, c.before); err != nil || !slices.Equal(got, []string{"text " + c.entry[1:]}) {
			t.Errorf("%+v: %q %v", c, got, err)
		}
	}
	if got, err := entryText(omp.get, "gone", "e1", ""); err == nil {
		t.Errorf("one that is not there: %q", got)
	}
	omp.page = 0
	if got, err := entryText(omp.get, "e2", "e1", "e3"); err != nil || !slices.Equal(got, []string{"text 2"}) {
		t.Errorf("without pages: %q %v", got, err)
	}
}
