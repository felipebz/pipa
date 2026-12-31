package agent

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestOmpGetsTheToolsThatAreOnInOneList(t *testing.T) {
	for _, c := range []struct {
		suggest, notify, schedule bool
		policies                  string
		want                      []string
	}{
		{true, true, true, `{"bash":"deny"}`, []string{SuggestTool, NotifyTool, ScheduleTool}},
		{true, true, false, `{}`, []string{SuggestTool, NotifyTool}},
		{true, false, true, `{}`, []string{SuggestTool, ScheduleTool}},
		{true, false, false, `{}`, []string{SuggestTool}},
		{false, true, true, `{}`, []string{NotifyTool, ScheduleTool}},
		{false, true, false, `{}`, []string{NotifyTool}},
		{false, false, true, `{}`, []string{ScheduleTool}},
		{false, false, false, `{}`, nil},
		// The user's config denies one, all, or cannot be read.
		{true, true, true, `{"pipa_schedule":"deny","pipa_suggest_conversation":"prompt"}`, []string{SuggestTool, NotifyTool}},
		{true, true, true, `{"pipa_notify":"deny","pipa_suggest_conversation":"deny","pipa_schedule":"deny"}`, nil},
		{true, true, true, `broken`, nil},
	} {
		opts, dir := fakeOptions(t, "PIPA_FAKE_POLICIES="+c.policies)
		opts.ID, opts.Cwd, opts.ConfigOverlay = "tab-1", dir, "/overlay.yml"
		opts.Suggest, opts.Notify = func() bool { return c.suggest }, func() bool { return c.notify }
		opts.Schedule, opts.SetSchedule = func() bool { return c.schedule }, noSchedule
		tab, err := Start(context.Background(), opts, newTestSink())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		// The fake keeps the last list it was given, as omp does.
		b, _ := os.ReadFile(filepath.Join(dir, "set_host_tools-1"))
		var sent struct{ Tools []struct{ Name string } }
		_ = json.Unmarshal(b, &sent)
		var got []string
		for _, tool := range sent.Tools {
			got = append(got, tool.Name)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("suggest %v, notify %v, schedule %v, %s: %v", c.suggest, c.notify, c.schedule, c.policies, got)
		}
	}
}

func noSchedule(string, string, ScheduleRequest) (ScheduleAnswer, error) {
	return ScheduleAnswer{}, nil
}

// omp goes back to the tools of the point a move goes to: the tab's are given
// again by the time the move is answered, for the prompt that may follow.
func TestAMoveInTheConversationGivesTheToolsAgain(t *testing.T) {
	for _, on := range []bool{true, false} {
		opts, dir := fakeOptions(t, "PIPA_FAKE_POLICIES={}")
		opts.ID, opts.Cwd, opts.ConfigOverlay = "tab-1", dir, "/overlay.yml"
		opts.Suggest, opts.Notify = func() bool { return on }, func() bool { return on }
		tab, err := Start(context.Background(), opts, newTestSink())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		given := filepath.Join(dir, "set_host_tools-1")
		names := func() (names []string) {
			b, _ := os.ReadFile(given)
			var sent struct{ Tools []struct{ Name string } }
			_ = json.Unmarshal(b, &sent)
			for _, tool := range sent.Tools {
				names = append(names, tool.Name)
			}
			return names
		}
		first := names()
		_ = os.Remove(given)
		if _, err := tab.Call(context.Background(), "get_entries", nil); err != nil {
			t.Fatal(err)
		}
		if got := names(); got != nil {
			t.Errorf("on %v: given again without a move: %v", on, got)
		}
		if _, err := tab.Call(context.Background(), "navigate_tree", map[string]any{"entryId": "e1"}); err != nil {
			t.Fatal(err)
		}
		if got := names(); !slices.Equal(got, first) || on == (got == nil) {
			t.Errorf("on %v: after the move %v, at the start %v", on, got, first)
		}
	}
}
