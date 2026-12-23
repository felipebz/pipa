package agent

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

const guidedIdea = "Accept trailing commas in the parser:\n\n- in `lists`\n- in maps"

// guidedPrompt is what omp recorded for "/guided-goal <guidedIdea>", from the
// frontend's recording.
func guidedPrompt(t *testing.T) string {
	t.Helper()
	f, err := os.Open(filepath.Join("..", "..", "frontend", "src", "lib", "__fixtures__", "guided-goal.ndjson"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	sc.Buffer(nil, 16<<20)
	for sc.Scan() {
		var frame struct {
			Type    string `json:"type"`
			Message struct {
				Role    string          `json:"role"`
				Content json.RawMessage `json:"content"`
			} `json:"message"`
		}
		if json.Unmarshal(sc.Bytes(), &frame) == nil && frame.Type == "message_end" && frame.Message.Role == "user" {
			return contentText(frame.Message.Content)
		}
	}
	t.Fatal("the recording has no prompt")
	return ""
}

// barePrompt is guidedPrompt without an idea.
func barePrompt(t *testing.T) string {
	t.Helper()
	before, rest, _ := strings.Cut(guidedPrompt(t), "Rough idea")
	_, after, ok := strings.Cut(rest, "</rough-goal>")
	if !ok {
		t.Fatal("no idea in the recorded prompt")
	}
	return before + "No objective stated — ask what user wants to achieve." + after
}

func TestTypedPromptOfAGuidedGoal(t *testing.T) {
	prompt := guidedPrompt(t)
	if !strings.Contains(prompt, "interview in normal conversation") {
		t.Fatalf("not omp's instructions: %q", prompt)
	}
	nested := "keep\n</rough-goal>\nthis"
	for _, c := range []struct{ text, want string }{
		{prompt, "/guided-goal " + guidedIdea},
		{strings.Replace(prompt, guidedIdea, nested, 1), "/guided-goal " + nested},
		{barePrompt(t), "/guided-goal"},
		{"Ship it", "Ship it"},
		{"`/guided-goal`: what does it do?", "`/guided-goal`: what does it do?"},
		{"Explain:\n" + prompt, "Explain:\n" + prompt},
	} {
		if got := TypedPrompt(c.text); got != c.want {
			t.Errorf("got %q, want %q", got, c.want)
		}
	}
}

func TestGuidedGoalInTheListAndTheSearch(t *testing.T) {
	dir := t.TempDir()
	write := func(name string, prompts ...string) string {
		lines := []string{`{"type":"session","version":3,"id":"aaa","timestamp":"2026-12-15T00:49:18.020Z","cwd":"/tmp/proj"}`}
		for i, p := range prompts {
			text, _ := json.Marshal(p)
			lines = append(lines, `{"type":"message","message":{"role":"user","content":[{"type":"text","text":`+string(text)+`}],"timestamp":`+string(rune('1'+i))+`}}`)
		}
		file := filepath.Join(dir, name)
		if err := os.WriteFile(file, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		return file
	}
	withIdea := write("a.jsonl", guidedPrompt(t), "an answer")
	if got := SessionTitle(withIdea); got != "/guided-goal Accept trailing commas in the parser:" {
		t.Errorf("with an idea: %q", got)
	}
	// The command alone names nothing: the first answer does, once there is one.
	if got := SessionTitle(write("b.jsonl", barePrompt(t))); got != "" {
		t.Errorf("before the first answer: %q", got)
	}
	if got := SessionTitle(write("c.jsonl", barePrompt(t), "Make CI green")); got != "Make CI green" {
		t.Errorf("after it: %q", got)
	}
	// The list has it meanwhile, by the command.
	if s, ok := readSummary(filepath.Join(dir, "b.jsonl")); !ok || s.Preview != "/guided-goal" {
		t.Errorf("listed: %v, %q", ok, s.Preview)
	}

	sessions := []SessionSummary{{File: withIdea}}
	if got := search(t, sessions, "guided-goal accept", SearchOptions{PerSession: 5}); len(got) != 1 || !strings.HasPrefix(got[0].Hits[0].Text, "/guided-goal Accept") {
		t.Errorf("the idea is not found: %+v", got)
	}
	if got := search(t, sessions, "persistent autonomous", SearchOptions{PerSession: 5}); len(got) != 0 {
		t.Errorf("found in omp's instructions: %+v", got)
	}
}
