package agent

import (
	"fmt"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

const (
	batchText = "<workpool pool=\\\"%s\\\" batch=\\\"%s\\\">\\nYou are a worker.\\n## Item 1\\n%s\\n</workpool>"
	assigned  = "Complete assignment thoroughly:\\n\\n"
)

// savedLines is a transcript as omp writes one: the title and the header first,
// and the whole system prompt before the task.
func savedLines(task string, lines ...string) string {
	head := []string{
		`{"type":"title","title":""}`,
		`{"type":"session","version":3,"id":"sub"}`,
		`{"type":"session_init","timestamp":"2026-01-01T00:00:01.500Z","systemPrompt":["` + strings.Repeat("rules ", 30_000) + `"],"task":"` + task + `","agent":"scout","resolvedModel":"fake/model"}`,
	}
	return strings.Join(append(head, lines...), "\n") + "\n"
}

func said(at, role, text, more string) string {
	return fmt.Sprintf(`{"type":"message","id":"x","timestamp":"2026-01-01T00:00:%sZ","message":{"role":"%s","content":[{"type":"text","text":"%s"}]%s}}`, at, role, text, more)
}

func TestSavedSubagents(t *testing.T) {
	root := t.TempDir()
	fakeHome(t)
	t.Setenv("PI_CODING_AGENT_DIR", root)
	session := filepath.Join(root, "sessions", "-work-proj", "a.jsonl")
	write := func(id, body string) {
		writeFile(t, filepath.Join(strings.TrimSuffix(session, ".jsonl"), id+".jsonl"), body)
	}
	cost := `,"usage":{"cost":{"total":0.25}}`
	first, second := fmt.Sprintf(batchText, "fix", "fix-1-b1", "one"), fmt.Sprintf(batchText, "fix", "fix-1-b2", "two")

	write("Loose", savedLines(assigned+"look"))
	write("Unasked", savedLines(assigned+"look"))
	write("fix-1", savedLines(assigned+first,
		said("02.000", "user", assigned+first, ""),
		said("03.000", "assistant", "ok", cost),
		`{"type":"session_init","id":"y","timestamp":"2026-01-01T00:00:03.750Z","task":"again"}`,
		said("04.000", "user", second, ""),
		said("05.000", "toolResult", strings.Repeat("x", 200_000), cost),
		`{"type":"message","broken`,
		said("06.000", "assistant", "ok", cost),
		said("07.250", "assistant", "ok", cost),
		`{"type":"custom","customType":"session_exit"}`,
		// Another omp woke it.
		said("50.000", "assistant", "later", cost)))
	write("cut-1", strings.TrimSuffix(savedLines(assigned+fmt.Sprintf(batchText, "fix", "cut-1-b1", "one"), `{"type":"message","timesta`), "\n"))
	// Named after the pool, of another one; and what is no subagent of it.
	write("fix-9", savedLines(assigned+fmt.Sprintf(batchText, "other", "fix-9-b1", "one")))
	write("__advisor.default", savedLines(assigned+first))
	write("broken", `{"type":"session_init","task":"`+assigned+first)
	write("empty", "")
	write("old", `{"type":"session"}`+"\n"+said("01.000", "user", first, "")+"\n")

	unescape := strings.NewReplacer(`\n`, "\n", `\"`, `"`).Replace
	const zero = int64(1767225600000)
	got, err := SavedSubagents(session, []string{"Loose", "Missing", "../a", "broken"}, []string{"fix"})
	if err != nil {
		t.Fatal(err)
	}
	cutTask := unescape(assigned + fmt.Sprintf(batchText, "fix", "cut-1-b1", "one"))
	want := []SavedSubagent{
		{ID: "Loose", Agent: "scout", Task: unescape(assigned + "look"), Model: "fake/model", StartedAt: zero + 1500},
		{ID: "cut-1", Agent: "scout", Task: cutTask, Model: "fake/model", StartedAt: zero + 1500, Batches: []string{"cut-1-b1"}, Last: &LastBatch{Task: cutTask, StartedAt: zero + 1500}},
		{ID: "fix-1", Agent: "scout", Task: unescape(assigned + first), Model: "fake/model", StartedAt: zero + 1500, Batches: []string{"fix-1-b1", "fix-1-b2"},
			Last: &LastBatch{Task: unescape(second), StartedAt: zero + 3750, DurationMs: 3500, Cost: 0.5}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got  %+v\nwant %+v", got, want)
	}

	if got, err := SavedSubagents(session, []string{"Loose"}, nil); err != nil || len(got) != 1 {
		t.Errorf("without pools: %+v, %v", got, err)
	}
	if got, err := SavedSubagents(filepath.Join(root, "sessions", "-work-proj", "none.jsonl"), []string{"Loose"}, []string{"fix"}); err != nil || got == nil || len(got) != 0 {
		t.Errorf("a session without subagents: %+v, %v", got, err)
	}
	if _, err := SavedSubagents(filepath.Join(t.TempDir(), "a.jsonl"), nil, []string{"fix"}); err == nil {
		t.Error("read a session out of the profiles")
	}
}
