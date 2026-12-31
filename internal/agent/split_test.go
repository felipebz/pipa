package agent

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

const (
	originalHead = `{"type":"title","title":""}` + "\n" + `{"type":"session","id":"one"}` + "\n"
	copyHead     = `{"type":"title","title":""}` + "\n" + `{"type":"session","id":"two","continuationOf":"one"}` + "\n"
	turn         = `{"type":"message","id":"m1","message":{"role":"user","content":"hi"}}` + "\n"
)

func TestSplitFrom(t *testing.T) {
	for _, c := range []struct {
		name, asked, went, held string
		split                   bool
	}{
		{"in use", originalHead, copyHead, `"one"`, true},
		{"an old copy, the original free", originalHead, copyHead, ``, false},
		{"another is in use", originalHead, copyHead, `"three"`, false},
		{"a copy of the copy", originalHead, `{"type":"session","id":"three","continuationOf":"two"}` + "\n", `"two"`, true},
		{"a fork", originalHead, `{"type":"session","id":"two","parentSession":"one"}` + "\n", `"one"`, false},
		{"a copy that moved to another folder", "", copyHead, `"one"`, false},
		{"the same conversation in two files", copyHead, copyHead, `"one"`, false},
		{"an omp that cannot say", originalHead, copyHead, "-", false},
	} {
		t.Run(c.name, func(t *testing.T) {
			tab, sink, dir, asked := drowsy(t, "asleep")
			went := filepath.Join(t.TempDir(), "went.jsonl")
			put(t, filepath.Dir(went), "went.jsonl", c.went)
			put(t, dir, "went-on-in", went)
			if c.asked == "" {
				_ = os.Remove(asked)
			} else {
				put(t, filepath.Dir(asked), filepath.Base(asked), c.asked)
			}
			if c.held != "-" {
				put(t, dir, "held", c.held)
			}
			if got, err := tab.SplitFrom(context.Background(), asked); err != nil || got != (Split{}) {
				t.Fatalf("on the file asked for: %+v, %v", got, err)
			}
			// The next omp of the tab goes on in the other file.
			if c.asked != "" {
				fallAsleep(t, tab, sink)
				if err := tab.Wake(context.Background()); err != nil {
					t.Fatal(err)
				}
				sink.next(t, "woke")
			} else {
				tab.mu.Lock()
				tab.sessionFile = went
				tab.mu.Unlock()
			}
			got, err := tab.SplitFrom(context.Background(), asked)
			if (got != Split{}) != c.split || (err != nil) != (c.held == "-") {
				t.Fatalf("%+v, %v", got, err)
			}
		})
	}
}

func TestUnusedCopy(t *testing.T) {
	own := `{"type":"custom","customType":"session_activation","id":"x1"}` + "\n" + `{"type":"custom","customType":"session_exit","id":"x2"}` + "\n"
	for _, c := range []struct {
		name, original, copied string
		unused                 bool
	}{
		{"as omp made it", originalHead + turn, copyHead + turn + own, true},
		{"the original went on", originalHead + turn + `{"type":"message","id":"m2"}` + "\n", copyHead + turn + own, true},
		{"only its model changed", originalHead + turn, copyHead + turn + `{"type":"model_change","id":"x3"}` + "\n", true},
		{"a message was sent", originalHead + turn, copyHead + turn + own + `{"type":"message","id":"m2"}` + "\n", false},
		{"a side question", originalHead + turn, copyHead + turn + `{"type":"custom","customType":"btw","id":"x3"}` + "\n", false},
		{"a goal", originalHead + turn, copyHead + turn + `{"type":"mode_change","mode":"goal","id":"x3"}` + "\n", false},
		{"it has what the original lost", originalHead, copyHead + turn, false},
		{"cut short", originalHead + turn, copyHead + turn + `{"type":"mess`, false},
		{"not a copy", originalHead + turn, `{"type":"session","id":"two"}` + "\n" + turn, false},
		{"the original is gone", "", copyHead + turn, false},
	} {
		dir := t.TempDir()
		file, asked := filepath.Join(dir, "b_two.jsonl"), filepath.Join(dir, "a_one.jsonl")
		put(t, dir, "b_two.jsonl", c.copied)
		if c.original != "" {
			put(t, dir, "a_one.jsonl", c.original)
		}
		if got := UnusedCopy(file, asked); got != c.unused {
			t.Errorf("%s: %t", c.name, got)
		}
		// Asked for by another copy's file, the original is found by its name.
		if got := UnusedCopy(file, filepath.Join(dir, "other.jsonl")); got != c.unused {
			t.Errorf("%s, by name: %t", c.name, got)
		}
	}
}
