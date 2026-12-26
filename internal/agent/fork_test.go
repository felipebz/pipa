package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// A conversation with two branches after u1; b2 is the newest entry.
const twoBranches = `{"type":"message","id":"u1","parentId":null}
{"type":"message","id":"a1","parentId":"u1"}
{"type":"message","id":"b1","parentId":"u1"}
{"type":"message","id":"b2","parentId":"b1"}
`

// forkTab is a tab on a conversation with two branches, told what is typed in it.
func forkTab(t *testing.T, plan string, typed ...string) (tab *Tab, sink *testSink, dir, own string) {
	t.Helper()
	fastRestarts(t, time.Millisecond, time.Millisecond, time.Millisecond)
	own = filepath.Join(t.TempDir(), "s.jsonl")
	if err := os.WriteFile(own, []byte(twoBranches), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, sink, dir = startFake(t, plan, "PIPA_FAKE_SESSION="+own)
	for _, text := range typed {
		prompt(t, tab, text)
	}
	return tab, sink, dir, own
}

func planning(t *testing.T, tab *Tab) bool {
	t.Helper()
	state, err := tab.Call(context.Background(), "get_state", nil)
	if err != nil {
		t.Fatal(err)
	}
	return strings.Contains(string(state), `"planModeEnabled":true`)
}

// omp leaves plan mode in both conversations as it opens them: it is on again
// in both before the tab takes anything.
func TestAForkKeepsPlanMode(t *testing.T) {
	tab, sink, dir, own := forkTab(t, "ok", "/plan on")
	hold := filepath.Join(dir, "hold-plan")
	if err := os.WriteFile(hold, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	type result struct {
		Fork
		err error
	}
	done := make(chan result, 1)
	go func() {
		f, err := tab.Fork(context.Background(), "u1", lastEntry(own))
		done <- result{f, err}
	}()
	for deadline := time.Now().Add(10 * time.Second); len(prompts(dir, 1)) < 2; time.Sleep(time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("omp was sent %q", prompts(dir, 1))
		}
	}
	// omp is on the copy, out of plan mode.
	if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": "/retry"}); !errors.Is(err, ErrMoving) {
		t.Errorf("a prompt during the fork: %v", err)
	}
	if _, err := tab.Fork(context.Background(), "u1", ""); !errors.Is(err, ErrMoving) {
		t.Errorf("a fork during the fork: %v", err)
	}
	if got := tab.SessionFile(); got != own {
		t.Errorf("the tab's session is %s meanwhile", got)
	}
	_ = os.Remove(hold)
	f := <-done
	copied := strings.TrimSuffix(own, ".jsonl") + "-copy.jsonl"
	if f.err != nil || f.Fork != (Fork{File: copied}) {
		t.Fatalf("%+v", f)
	}
	if a, b := lastMode(own), lastMode(copied); a != "plan" || b != "plan" {
		t.Errorf("left in %q, the copy in %q", a, b)
	}
	if !planning(t, tab) || tab.SessionFile() != own {
		t.Errorf("plan mode is off, or the tab is on %s", tab.SessionFile())
	}
	if got := prompts(dir, 1); !slices.Equal(got, []string{"/plan on", "/plan on", "/plan on"}) {
		t.Errorf("omp was sent %q", got)
	}
	// It was at the end: nothing to go back to, past what omp recorded on opening it.
	if _, err := os.Stat(filepath.Join(dir, "navigate-1")); err == nil {
		t.Error("moved in the conversation")
	}
	// The user's own /plan has its output shown; pipa's do not.
	time.Sleep(3 * flushInterval)
	shown := 0
	for len(sink.frames) > 0 {
		shown += strings.Count(<-sink.frames, "command_output")
	}
	if shown != 1 {
		t.Errorf("%d outputs in the conversation", shown)
	}
}

func TestAForkGoesBackToTheBranch(t *testing.T) {
	tab, _, dir, own := forkTab(t, "ok", "/plan on")
	if f, err := tab.Fork(context.Background(), "u1", "a1"); err != nil || f.PlanLost != "" || f.Problem != "" {
		t.Fatalf("%+v, %v", f, err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "navigate-1")); string(b) != "a1" {
		t.Errorf("went to %q", b)
	}
	if !planning(t, tab) || lastMode(own) != "plan" {
		t.Error("plan mode is off")
	}
}

// Both follow the mode the tab is in, whatever the point copied was in.
func TestAForkLeavesPlanModeOff(t *testing.T) {
	tab, _, dir, _ := forkTab(t, "ok", "/plan on", "/plan off")
	f, err := tab.Fork(context.Background(), "u1", "")
	if err != nil || f.PlanLost != "" || f.CopyPlanLost != "" {
		t.Fatalf("%+v, %v", f, err)
	}
	if planning(t, tab) || lastMode(f.File) != "none" || len(prompts(dir, 1)) != 2 {
		t.Errorf("the copy is left in %q; omp was sent %q", lastMode(f.File), prompts(dir, 1))
	}
}

func TestAForkThatLosesPlanModeSaysSo(t *testing.T) {
	tab, _, _, _ := forkTab(t, "noplanagain", "/plan on")
	f, err := tab.Fork(context.Background(), "u1", "")
	if err != nil || f.File == "" || f.PlanLost != "Plan mode is disabled." || f.CopyPlanLost != "Plan mode is disabled." {
		t.Fatalf("%+v, %v", f, err)
	}
	prompt(t, tab, "go on")
}

func TestARefusedForkChangesNothing(t *testing.T) {
	tab, sink, dir, _ := forkTab(t, "forkbusy", "/plan on")
	if f, err := tab.Fork(context.Background(), "u1", ""); err == nil || f.File != "" {
		t.Fatalf("%+v, %v", f, err)
	}
	if !planning(t, tab) || launches(t, dir) != 1 {
		t.Error("plan mode is off, or omp started again")
	}
	sink.none(t)
}

// Whatever cuts it short, the tab goes on in its own conversation, in plan mode.
func TestAForkCutShort(t *testing.T) {
	for mode, copied := range map[string]bool{"forkdies": false, "noswitch": true, "backdies": true} {
		tab, sink, dir, own := forkTab(t, mode+",ok", "/plan on")
		f, err := tab.Fork(context.Background(), "u1", "")
		if (err == nil) != copied || (f.File != "") != copied || (f.Problem != "") != copied || f.PlanLost != "" {
			t.Errorf("%s: %+v, %v", mode, f, err)
		}
		if copied && lastMode(f.File) != "plan" {
			t.Errorf("%s: the copy is left in %q", mode, lastMode(f.File))
		}
		sink.next(t, "restarting")
		if e := sink.next(t, "restarted"); e.planLost != "" || e.newSession || !strings.Contains(e.state, `"planModeEnabled":true`) {
			t.Errorf("%s: %+v", mode, e)
		}
		if got, want := launchedProfile(t, dir, 2), rpcArgs("--resume", own); !strings.HasSuffix(got, want) || tab.SessionFile() != own {
			t.Errorf("%s: started again with %s, want %s", mode, got, want)
		}
		tab.Close()
	}
}
