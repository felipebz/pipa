package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// commitPrompts are what omp recorded for "/commit" and "/commit
// <instructions>", from the frontend's fixture.
func commitPrompts(t *testing.T) (p struct{ Bare, Instructions, With string }) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "..", "frontend", "src", "lib", "__fixtures__", "commit-request.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &p); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestTypedPromptOfACommit(t *testing.T) {
	p := commitPrompts(t)
	for text, want := range map[string]string{p.Bare: "/commit", p.With: "/commit " + p.Instructions} {
		if got := TypedPrompt(text); got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
	for _, text := range []string{
		"## Commit Request",
		"## Commit Request\n\nWrite a template for it",
		"## Commit Request\n\nThe user ran `/commit`",
		"## Commit Request\n\nThe user ran `/commit`\n\n### Draft\n",
		"Explain this:\n" + p.Bare,
		strings.Replace(p.Bare, "### Draft", "### Changes", 1),
		strings.Replace(p.Bare, "`/commit`", "`/commit` again", 1),
	} {
		if got := TypedPrompt(text); got != text {
			t.Errorf("%q became %q", text, got)
		}
	}
}

func TestCommitInTheListAndTheSearch(t *testing.T) {
	p := commitPrompts(t)
	text, _ := json.Marshal(p.With)
	file := filepath.Join(t.TempDir(), "a.jsonl")
	lines := `{"type":"session","version":3,"id":"aaa","timestamp":"2026-12-15T00:49:18.020Z","cwd":"/tmp/proj"}` + "\n" +
		`{"type":"message","message":{"role":"user","content":[{"type":"text","text":` + string(text) + `}],"timestamp":1}}` + "\n"
	if err := os.WriteFile(file, []byte(lines), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := SessionTitle(file); got != "/commit em português" {
		t.Errorf("title: %q", got)
	}
	sessions := []SessionSummary{{File: file}}
	if got := search(t, sessions, "commit em português", SearchOptions{PerSession: 5}); len(got) != 1 {
		t.Errorf("the instructions are not found: %+v", got)
	}
	if got := search(t, sessions, "edit journal", SearchOptions{PerSession: 5}); len(got) != 0 {
		t.Errorf("found in omp's prompt: %+v", got)
	}
}
