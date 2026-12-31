package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// startSuggesting opens a tab on the fake omp with plan, whose agent gets the tool while on says so.
func startSuggesting(t *testing.T, plan string, on func() bool) (*Tab, *testSink, string) {
	t.Helper()
	opts, dir := fakeOptions(t, "PIPA_FAKE_OMP="+plan, "PIPA_FAKE_SESSION=/s/one.jsonl")
	opts.ID, opts.Cwd, opts.ConfigOverlay, opts.Suggest, opts.Notify = "tab-1", dir, "/overlay.yml", on, on
	opts.Schedule, opts.SetSchedule = on, func(file, id string, r ScheduleRequest) (ScheduleAnswer, error) {
		return ScheduleAnswer{Text: fmt.Sprintf("%t %t %+v", file != "", id != "", r), Next: "2026-01-01T09:00:00Z"}, nil
	}
	sink := newTestSink()
	tab, err := Start(context.Background(), opts, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	return tab, sink, dir
}

func offered(dir string, launch int) bool {
	b, _ := os.ReadFile(filepath.Join(dir, fmt.Sprintf("set_host_tools-%d", launch)))
	return strings.Contains(string(b), SuggestTool)
}

func TestEachOmpGetsTheToolWhileItIsOn(t *testing.T) {
	fastRestarts(t, time.Millisecond, time.Millisecond, time.Millisecond)
	on := true
	tab, sink, dir := startSuggesting(t, "ok", func() bool { return on })
	if !offered(dir, 1) {
		t.Error("the first omp did not get the tool")
	}
	again := func() {
		t.Helper()
		crash(t, tab)
		sink.next(t, "restarting")
		sink.next(t, "restarted")
	}
	again()
	if !offered(dir, 2) {
		t.Error("the omp started again did not get the tool")
	}
	on = false
	again()
	if offered(dir, 3) {
		t.Error("the tool was offered with the option off")
	}
}

func TestNoToolWithoutTheOverlayThatAllowsIt(t *testing.T) {
	_, _, dir := startSuggesting(t, "noconfig", func() bool { return true })
	if n := launches(t, dir); n != 2 {
		t.Fatalf("%d launches", n)
	}
	if offered(dir, 1) || offered(dir, 2) {
		t.Error("omp would ask for approval of each call")
	}
}

func TestAnOmpThatDoesNotTakeTheToolStillOpens(t *testing.T) {
	old := hostToolsWait
	hostToolsWait = 20 * time.Millisecond
	t.Cleanup(func() { hostToolsWait = old })
	for _, plan := range []string{"notools", "mutetools"} {
		tab, _, _ := startSuggesting(t, plan, func() bool { return true })
		if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
			t.Errorf("%s: %v", plan, err)
		}
	}
}

func TestPipasToolsAnswerTheAgent(t *testing.T) {
	tab, _, dir := startSuggesting(t, "ok", func() bool { return true })
	for _, c := range []struct {
		name, tool, call, args, says string
		failed                       bool
	}{
		{"direct", SuggestTool, "call_1", `{"title":"Fix the parser","prompt":"In a.go, ..."}`, "shown to the user", false},
		{"eval", SuggestTool, "js-" + SuggestTool + "-9495d0c1", `{"title":"Fix the parser","prompt":"In a.go, ..."}`, "directly", true},
		{"empty", SuggestTool, "call_2", `{"title":"Fix the parser","prompt":"  "}`, "needs a title and a prompt", true},
		{"told", NotifyTool, "call_3", `{"message":"The deploy failed"}`, "may not have seen it", false},
		{"set", ScheduleTool, "call_5", `{"prompt":" Look at it ","at":"9:00","daily":true,"every_minutes":null}`, "true true {Cancel:false Prompt:Look at it InMinutes:0 At:09:00 Rule:{Every:0 Daily:09:00}}", false},
		{"set-eval", ScheduleTool, "js-" + ScheduleTool + "-9495d0c1", `{"prompt":"Look","in_minutes":5}`, "directly", true},
		{"set-bad", ScheduleTool, "call_6", `{"prompt":"Look"}`, "it needs a time", true},
		{"told-eval", NotifyTool, "js-" + NotifyTool + "-9495d0c1", `{"message":"The deploy failed"}`, "directly", true},
		{"told-empty", NotifyTool, "call_4", `{"message":" \n "}`, "the message is empty", true},
	} {
		frame := fmt.Sprintf(`{"type":"host_tool_call","id":%q,"toolCallId":%q,"toolName":%q,"arguments":%s}`, c.name, c.call, c.tool, c.args)
		if _, err := tab.Call(context.Background(), "emit", map[string]any{"message": frame}); err != nil {
			t.Fatal(err)
		}
		var got struct {
			IsError bool
			Result  struct{ Content []struct{ Text string } }
		}
		for end := time.Now().Add(5 * time.Second); len(got.Result.Content) == 0; time.Sleep(5 * time.Millisecond) {
			if time.Now().After(end) {
				t.Fatalf("%s: no answer", c.name)
			}
			b, _ := os.ReadFile(filepath.Join(dir, "tool-result-"+c.name))
			_ = json.Unmarshal(b, &got)
		}
		if got.IsError != c.failed || !strings.Contains(got.Result.Content[0].Text, c.says) {
			t.Errorf("%s: %+v", c.name, got)
		}
	}
}
