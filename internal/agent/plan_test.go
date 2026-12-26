package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// planTab is a tab in plan mode, turned on as its composer does with typed.
func planTab(t *testing.T, plan, typed string) (*Tab, *testSink, string) {
	t.Helper()
	fastRestarts(t, time.Millisecond, time.Millisecond, time.Millisecond)
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, sink, dir := startFake(t, plan, "PIPA_FAKE_SESSION="+session)
	prompt(t, tab, typed)
	return tab, sink, dir
}

func prompt(t *testing.T, tab *Tab, text string) {
	t.Helper()
	if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": text}); err != nil {
		t.Fatal(err)
	}
}

// prompts are what process n of the fake omp was sent, in order.
func prompts(dir string, n int) []string {
	b, _ := os.ReadFile(filepath.Join(dir, "prompts-"+strconv.Itoa(n)))
	return strings.Split(strings.TrimSpace(string(b)), "\n")
}

// omp leaves plan mode as it opens a session: a restart turns it on again
// before the tab takes anything else, a crash, an approval mode and new
// credentials alike.
func TestARestartKeepsPlanMode(t *testing.T) {
	for name, restart := range map[string]func(t *testing.T, tab *Tab){
		"crash":         crash,
		"approval mode": func(t *testing.T, tab *Tab) { _ = tab.SetApprovalMode("yolo") },
		"reload":        func(t *testing.T, tab *Tab) { _ = tab.Reload() },
	} {
		// A task with it: no get_state comes until its turn ends.
		tab, sink, dir := planTab(t, "ok", "/plan split the parser")
		hold := filepath.Join(dir, "hold-plan")
		if err := os.WriteFile(hold, nil, 0o644); err != nil {
			t.Fatal(err)
		}
		restart(t, tab)
		sink.next(t, "restarting")
		for deadline := time.Now().Add(10 * time.Second); !slices.Equal(prompts(dir, 2), []string{"/plan on"}); time.Sleep(time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("%s: the new omp was sent %q", name, prompts(dir, 2))
			}
		}
		// omp has started and is not in plan mode yet: nothing gets to it.
		if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": "/retry"}); !errors.Is(err, ErrRestarting) {
			t.Errorf("%s: a prompt before plan mode is on: %v", name, err)
		}
		_ = os.Remove(hold)
		if e := sink.next(t, "restarted"); e.planLost != "" || !strings.Contains(e.state, `"planModeEnabled":true`) {
			t.Errorf("%s: %+v", name, e)
		}
		prompt(t, tab, "go on")
		if got := prompts(dir, 2); !slices.Equal(got, []string{"/plan on", "go on"}) {
			t.Errorf("%s: the new omp was sent %q", name, got)
		}
		// What omp said before is still told; the answer to pipa's own /plan is not.
		sink.frame(t, "before it")
		for len(sink.frames) > 0 {
			if f := <-sink.frames; strings.Contains(f, "command_output") {
				t.Errorf("%s: in the conversation: %s", name, f)
			}
		}
		tab.Close()
	}
}

func TestARestartLeavesPlanModeOff(t *testing.T) {
	tab, sink, dir := planTab(t, "ok", "/plan on")
	prompt(t, tab, "/plan off")
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); e.planLost != "" || prompts(dir, 2)[0] != "" {
		t.Errorf("%+v, sent %q", e, prompts(dir, 2))
	}
}

// Without a file there is no conversation to go back to, but plan mode is still the user's.
func TestANewSessionKeepsPlanMode(t *testing.T) {
	fastRestarts(t, time.Millisecond)
	tab, sink, _ := startFake(t, "ok", "PIPA_FAKE_SESSION="+filepath.Join(t.TempDir(), "not-saved-yet.jsonl"))
	prompt(t, tab, "/plan on")
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); !e.newSession || e.planLost != "" || !strings.Contains(e.state, `"planModeEnabled":true`) {
		t.Errorf("%+v", e)
	}
}

func TestPlanModeThatDoesNotComeBack(t *testing.T) {
	tab, sink, dir := planTab(t, "ok,noplan", "/plan on")
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); e.planLost != "Plan mode is disabled." {
		t.Errorf("%+v", e)
	}
	if got := prompts(dir, 2); !slices.Equal(got, []string{"/plan on"}) {
		t.Errorf("sent %q", got)
	}

	// An omp that ends meanwhile is one more failed start, and the next turns it on.
	tab, sink, dir = planTab(t, "ok,plandies,ok", "/plan on")
	crash(t, tab)
	sink.next(t, "restarting")
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); e.planLost != "" || !strings.Contains(e.state, `"planModeEnabled":true`) {
		t.Errorf("%+v", e)
	}
	if got := prompts(dir, 3); !slices.Equal(got, []string{"/plan on"}) {
		t.Errorf("sent %q", got)
	}
}
