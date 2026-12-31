package agent

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/felipebz/pipa/internal/schedule"
)

func TestScheduleRequests(t *testing.T) {
	for args, want := range map[string]ScheduleRequest{
		`{"prompt":"P","in_minutes":1}`:                                  {Prompt: "P", InMinutes: 1},
		`{"prompt":"P","at":"7:30"}`:                                     {Prompt: "P", At: "07:30"},
		`{"prompt":"P","every_minutes":5}`:                               {Prompt: "P", Rule: schedule.Rule{Every: 5}},
		`{"prompt":"P","every_minutes":10,"in_minutes":2,"daily":false}`: {Prompt: "P", InMinutes: 2, Rule: schedule.Rule{Every: 10}},
		`{"prompt":"P","at":"07:30","daily":true,"cancel":false}`:        {Prompt: "P", At: "07:30", Rule: schedule.Rule{Daily: "07:30"}},
		`{"cancel":true,"prompt":"","at":null,"in_minutes":null}`:        {Cancel: true},
	} {
		if got, err := readScheduleRequest([]byte(args)); err != nil || got != want {
			t.Errorf("%s: %+v, %v", args, got, err)
		}
	}
	for args, says := range map[string]string{
		`{"in_minutes":10}`: "prompt is empty",
		`{"prompt":"P"}`:    "needs a time",
		`{"prompt":"P","in_minutes":10,"at":"09:00"}`:                 "give one",
		`{"prompt":"P","at":"09:00","daily":true,"every_minutes":10}`: "give one",
		`{"prompt":"P","in_minutes":10,"daily":true}`:                 "daily needs",
		`{"prompt":"P","in_minutes":0}`:                               "from 1",
		`{"prompt":"P","in_minutes":-3}`:                              "from 1",
		`{"prompt":"P","every_minutes":4}`:                            "from 5",
		`{"prompt":"P","at":"25:00"}`:                                 "not a time",
		`{"cancel":true,"in_minutes":10}`:                             "cancel goes alone",
		`{"cancel":true,"prompt":"P"}`:                                "cancel goes alone",
	} {
		if got, err := readScheduleRequest([]byte(args)); err == nil || !strings.Contains(err.Error(), says) {
			t.Errorf("%s: %+v, %v", args, got, err)
		}
	}
}

// The frontend reads the same texts (typedPrompt.test.ts).
func TestAScheduledPromptReadsBackAsWritten(t *testing.T) {
	for _, prompt := range []string{"Look at the deploy", "/commit", "Two\n\n### Request\n\nheadings", "# Title\n\ntext\n"} {
		for _, notifies := range []bool{true, false} {
			text := ScheduledPrompt(prompt, notifies)
			if got := TypedPrompt(text); got != prompt {
				t.Errorf("%q became %q", prompt, got)
			}
			if strings.Contains(strings.TrimSuffix(text, prompt), NotifyTool) != notifies {
				t.Errorf("notifies %v: %s", notifies, text)
			}
		}
	}
	if text := "## Scheduled Run\n\nWrite about it"; TypedPrompt(text) != text {
		t.Error("another text was taken for one of pipa's")
	}
}

func TestSessionHeld(t *testing.T) {
	file := filepath.Join(t.TempDir(), "a.jsonl")
	put(t, filepath.Dir(file), "a.jsonl", originalHead+turn)
	for held, want := range map[string]bool{`"one"`: true, `"two"`: false, ``: false} {
		opts, dir := fakeOptions(t)
		put(t, dir, "held", held)
		if got, err := SessionHeld(context.Background(), opts, file); err != nil || got != want {
			t.Errorf("held by [%s]: %v, %v", held, got, err)
		}
	}
	opts, _ := fakeOptions(t)
	if _, err := SessionHeld(context.Background(), opts, filepath.Join(t.TempDir(), "gone.jsonl")); err == nil {
		t.Error("a file that is gone was looked for")
	}
}
