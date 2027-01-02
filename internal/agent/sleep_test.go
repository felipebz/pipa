package agent

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// drowsy is a tab whose fake omp has nothing that keeps it from sleeping.
func drowsy(t *testing.T, plan string, env ...string) (tab *Tab, sink *testSink, dir, session string) {
	t.Helper()
	session = filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, sink, dir = startFake(t, plan, append(env, "PIPA_FAKE_SESSION="+session)...)
	put(t, dir, "commands", `{"name":"jobs","source":"builtin"},{"name":"tan","source":"builtin"},{"name":"advisor","source":"builtin"},{"name":"model","aliases":["models"],"source":"builtin"},{"name":"plan-review","source":"builtin"},{"name":"late","source":"extension"},{"name":"review","source":"custom"}`)
	put(t, dir, "jobs", "No background jobs running.")
	return tab, sink, dir, session
}

func put(t *testing.T, dir, name, text string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func say(t *testing.T, tab *Tab, command, text string) {
	t.Helper()
	key := "message"
	if command == "bash" {
		key = "command"
	}
	if _, err := tab.Call(context.Background(), command, map[string]any{key: text}); err != nil {
		t.Fatal(err)
	}
}

// emit has the fake omp send a frame, which the tab has taken in when it returns.
func emit(t *testing.T, tab *Tab, sink *testSink, frame string) {
	t.Helper()
	say(t, tab, "emit", frame)
	say(t, tab, "ping", "")
	sink.frame(t, "pong")
}

func fallAsleep(t *testing.T, tab *Tab, sink *testSink) {
	t.Helper()
	if why, err := tab.Sleep(context.Background()); why != "" || err != nil {
		t.Fatalf("it did not sleep: %q, %v", why, err)
	}
	sink.next(t, "slept")
}

func bash(command string) string {
	return fmt.Sprintf(`{"type":"tool_execution_start","toolCallId":"c","toolName":"bash","args":{"command":%q}}`, command)
}

func TestSleepAndWake(t *testing.T) {
	tab, sink, dir, session := drowsy(t, "asleep")
	fallAsleep(t, tab, sink)
	if !tab.Asleep() || tab.SessionFile() != session {
		t.Fatalf("asleep %t on %s", tab.Asleep(), tab.SessionFile())
	}
	// No crash, no restart, no omp.
	sink.none(t)
	for _, read := range []string{"get_state", "get_messages"} {
		if _, err := tab.Call(context.Background(), read, nil); !errors.Is(err, ErrAsleep) {
			t.Errorf("%s: %v", read, err)
		}
	}
	if why, err := tab.Sleep(context.Background()); why != "" || !errors.Is(err, ErrAsleep) {
		t.Errorf("asleep twice: %q, %v", why, err)
	}
	if n := launches(t, dir); n != 1 {
		t.Fatalf("%d omps", n)
	}
	if err := tab.Wake(context.Background()); err != nil {
		t.Fatal(err)
	}
	if e := sink.next(t, "woke"); e.changed || e.newSession || !strings.Contains(e.state, "session.jsonl") {
		t.Fatalf("woke: %+v", e)
	}
	if got, want := launchedProfile(t, dir, 2), rpcArgs("--resume", session); !strings.HasSuffix(got, want) {
		t.Fatalf("the new process: %s, want %s", got, want)
	}
	if err := tab.Wake(context.Background()); err != nil {
		t.Fatal(err)
	}
	sink.none(t)
	if n := launches(t, dir); n != 2 {
		t.Fatalf("%d omps", n)
	}
	// A crash after it is a crash as any other.
	fastRestarts(t, time.Millisecond)
	crash(t, tab)
	sink.next(t, "restarting")
	sink.next(t, "restarted")
}

// omp says in the session where it was as it exits, which the next one goes on
// from: it has the time to. One that does not exit is ended all the same.
func TestTheOmpThatEndsHasTimeToWriteItsLastEntry(t *testing.T) {
	tab, sink, _, session := drowsy(t, "asleep", "PIPA_FAKE_LAST_ENTRY=1")
	fallAsleep(t, tab, sink)
	if b, _ := os.ReadFile(session); !strings.Contains(string(b), "session_exit") {
		t.Errorf("it was ended before its last entry: %s", b)
	}
	tab, sink, dir, _ := drowsy(t, "asleep", "PIPA_FAKE_LINGERS=1")
	start := time.Now()
	fallAsleep(t, tab, sink)
	if d := time.Since(start); d > 3*stopGrace {
		t.Errorf("took %v to end", d)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "launch-1"))
	if pid, err := strconv.Atoi(string(b)); err != nil || processAlive(pid) {
		t.Errorf("process %s still runs (%v)", b, err)
	}
}

func TestWhatKeepsATabAwake(t *testing.T) {
	status := func(text string) string {
		return fmt.Sprintf(`{"type":"extension_ui_request","id":"u","method":"setStatus","statusKey":"k","statusText":%q}`, text)
	}
	const started = `{"type":"agent_start"}`
	tanResult := func(display bool) string {
		return fmt.Sprintf(`{"type":"message_start","message":{"role":"custom","customType":"tan-result","content":"look","display":%t,"timestamp":1}}`, display)
	}
	for name, c := range map[string]struct {
		state, jobs string
		frames      []string
		say, shell  string
		unsaved     bool
		sleeps      bool
	}{
		"a reply":                {state: `,"isStreaming":true`},
		"a compaction":           {state: `,"isCompacting":true`},
		"subagents":              {state: `,"isSettled":false`},
		"jobs that hold it":      {state: `,"hasPendingAsyncWork":true`},
		"queued messages":        {state: `,"queuedMessageCount":1`},
		"a loop":                 {state: `,"loop":{"mode":"count"}`},
		"no loop":                {state: `,"loop":null`, sleeps: true},
		"a pause":                {state: `,"paused":true`},
		"no pause":               {state: `,"paused":false`, sleeps: true},
		"a goal":                 {state: `,"goal":{"enabled":true}`},
		"a paused goal":          {state: `,"goal":{"enabled":false}`, sleeps: true},
		"no thinking level":      {state: `,"thinkingLevels":["off","high"]`},
		"a thinking level":       {state: `,"thinkingLevels":["off","high"],"thinkingLevel":"high"`, sleeps: true},
		"jobs omp's state hides": {jobs: "Background jobs\nRunning: 2\n"},
		"no file":                {unsaved: true},
		"the user's export":      {shell: "export A=1"},
		"the user's command":     {shell: "ls", sleeps: true},
		"the agent's export":     {frames: []string{bash("export A=1")}},
		"the agent's command":    {frames: []string{bash("go test ./...")}, sleeps: true},
		"a service":              {frames: []string{`{"type":"tool_execution_start","toolCallId":"c","toolName":"bash","args":{"command":"npm run dev","name":"web"}}`}},
		"an MCP server mounted":  {frames: []string{bash("o2ctl mcp mount x -- y")}},
		"eval":                   {frames: []string{`{"type":"tool_execution_start","toolCallId":"c","toolName":"eval","args":{"code":"x = 1; sh('export A=1')"}}`}, sleeps: true},
		"bash in eval":           {frames: []string{`{"type":"tool_execution_start","toolCallId":"c","toolName":"eval","args":{"code":"await tool.bash({command: 'export A=1'})"}}`}},
		"a subagent's export":    {frames: []string{`{"type":"subagent_event","payload":{"id":"S","event":` + bash("export A=1") + `}}`}, sleeps: true},
		"a subagent's server":    {frames: []string{`{"type":"subagent_event","payload":{"id":"S","event":` + bash("o2ctl mcp mount x -- y") + `}}`}},
		"the advisor turned on":  {say: "/advisor on"},
		"the advisor asked":      {say: "/advisor status", sleeps: true},
		"another omp's command":  {say: "/unheard of"},
		"an extension's command": {say: "/late"},
		"a prompt as a command":  {say: "/review this", sleeps: true},
		"a command by its alias": {say: "/models x", sleeps: true},
		"a /tan over":            {say: "/tan look", sleeps: true},
		"a /tan that runs":       {say: "/tan look", jobs: "Background Jobs\nRunning: 1\n\n```text\n[tan-run] task (running) — 2s\n  /tan look\n```"},
		"a /tan not told of":     {frames: []string{started, tanResult(true), `{"type":"agent_end","messages":[]}`}},
		"a /tan told of":         {frames: []string{started, tanResult(true), `{"type":"agent_end","messages":[]}`, started, tanResult(false), `{"type":"agent_end","messages":[]}`}, sleeps: true},
		"a /tan at rest":         {frames: []string{started, `{"type":"agent_end","messages":[]}`, tanResult(true)}, sleeps: true},
		"an advisor's review":    {state: `,"advisors":[{"name":"a","status":"running","reviewing":false},{"name":"b","status":"running","reviewing":true}]`},
		"advisors at rest":       {state: `,"advisors":[{"name":"a","status":"running","reviewing":false}]`, sleeps: true},
		"an older omp's advisor": {state: `,"advisors":[{"name":"a","status":"running"}]`, sleeps: true},
		"a plan reviewed":        {say: "/plan-review", sleeps: true},
		"a path":                 {say: "/usr/bin/env is gone", sleeps: true},
		"a question":             {frames: []string{`{"type":"extension_ui_request","id":"q1","method":"confirm","title":"t","message":"m"}`}},
		"a question withdrawn":   {frames: []string{`{"type":"extension_ui_request","id":"q1","method":"confirm","title":"t","message":"m"}`, `{"type":"extension_ui_request","id":"x","method":"cancel","targetId":"q1"}`}, sleeps: true},
		"a side question":        {frames: []string{`{"type":"btw_record","record":{"id":"b","leafId":null,"question":"q","answer":"","status":"running","createdAt":1,"updatedAt":1}}`}},
		"a side question over":   {frames: []string{`{"type":"btw_record","record":{"id":"b","leafId":null,"question":"q","answer":"","status":"running","createdAt":1,"updatedAt":1}}`, `{"type":"btw_record","record":{"id":"b","leafId":null,"question":"q","answer":"a","status":"complete","createdAt":1,"updatedAt":2}}`}, sleeps: true},
		"a status from start":    {frames: []string{status("idle"), started, status("busy"), status("idle")}, sleeps: true},
		"a status set later":     {frames: []string{status("idle"), started, status("3 left")}},
		"a title set later":      {frames: []string{started, `{"type":"extension_ui_request","id":"u","method":"setTitle","title":"Mine"}`}},
		"a widget taken away":    {frames: []string{started, `{"type":"extension_ui_request","id":"u","method":"setWidget","widgetKey":"w","widgetLines":["a"]}`, `{"type":"extension_ui_request","id":"u","method":"setWidget","widgetKey":"w"}`}, sleeps: true},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			tab, sink, dir, session := drowsy(t, "asleep")
			for _, f := range c.frames {
				emit(t, tab, sink, f)
			}
			if c.say != "" {
				say(t, tab, "prompt", c.say)
			}
			if c.shell != "" {
				say(t, tab, "bash", c.shell)
			}
			if c.jobs != "" {
				put(t, dir, "jobs", c.jobs)
			}
			put(t, dir, "state", c.state)
			if c.unsaved {
				_ = os.Remove(session)
			}
			why, err := tab.Sleep(context.Background())
			if err != nil || (why == "") != c.sleeps {
				t.Fatalf("kept awake by %q, %v", why, err)
			}
			if !c.sleeps {
				sink.none(t)
				if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
					t.Error(err)
				}
				return
			}
			// What an omp that is gone did says nothing of the next one.
			sink.next(t, "slept")
			say(t, tab, "ping", "")
			sink.next(t, "woke")
			fallAsleep(t, tab, sink)
		})
	}
}

// A review that never ends keeps the tab awake for a while only; a new one, or
// one that follows another reply, has its own time.
func TestAStuckReviewLetsTheTabSleep(t *testing.T) {
	event := func(name string) string {
		return fmt.Sprintf(`{"type":"advisor_reviewing_changed","name":%q,"reviewing":true}`, name)
	}
	tab, sink, dir, _ := drowsy(t, "asleep")
	put(t, dir, "state", `,"advisors":[{"name":"a","status":"running","reviewing":true}]`)
	kept := func(when string) {
		t.Helper()
		if why, err := tab.Sleep(context.Background()); why != "an advisor reviews" || err != nil {
			t.Fatalf("%s: kept awake by %q, %v", when, why, err)
		}
	}
	late := func() {
		l := &tab.proc.traces
		l.mu.Lock()
		for name, since := range l.reviewed {
			l.reviewed[name] = since.Add(-reviewWait)
		}
		l.mu.Unlock()
	}
	kept("at first")
	kept("still")
	late()
	emit(t, tab, sink, event("a"))
	kept("another review")
	late()
	emit(t, tab, sink, `{"type":"agent_start"}`)
	kept("after another reply")
	late()
	// What another advisor does says nothing of this one.
	emit(t, tab, sink, event("b"))
	fallAsleep(t, tab, sink)
}

// The SDK reads the event, and the UI still gets it as omp sent it.
func TestTheReviewOfAnAdvisorReachesTheUI(t *testing.T) {
	const event = `{"type":"advisor_reviewing_changed","name":"b c","reviewing":true}`
	tab, sink, _, _ := drowsy(t, "asleep")
	say(t, tab, "emit", event)
	sink.frame(t, event)
}

func TestATraceEndsWithItsOmp(t *testing.T) {
	fastRestarts(t, time.Millisecond)
	tab, sink, _, _ := drowsy(t, "asleep")
	emit(t, tab, sink, bash("export A=1"))
	if why, err := tab.Sleep(context.Background()); why == "" || err != nil {
		t.Fatalf("%q, %v", why, err)
	}
	if err := tab.Reload(); err != nil {
		t.Fatal(err)
	}
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	fallAsleep(t, tab, sink)
}

func TestSleepWaitsForNoCall(t *testing.T) {
	tab, sink, _, _ := drowsy(t, "asleep")
	_, done, err := tab.use(context.Background(), true)
	if err != nil {
		t.Fatal(err)
	}
	if why, err := tab.Sleep(context.Background()); why == "" || err != nil {
		t.Fatalf("asleep under a call: %q, %v", why, err)
	}
	done()
	fallAsleep(t, tab, sink)
}

// Messages sent as the tab falls asleep, sleeps and wakes each reach an omp once.
func TestNoMessageIsLostToSleep(t *testing.T) {
	tab, sink, dir, _ := drowsy(t, "asleep")
	go func() {
		for range sink.events {
		}
	}()
	defer close(sink.events)
	const rounds, each = 12, 3
	for r := range rounds {
		var wg sync.WaitGroup
		wg.Go(func() { _, _ = tab.Sleep(context.Background()) })
		for i := range each {
			wg.Go(func() {
				time.Sleep(time.Duration(r*i) * time.Millisecond)
				if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": fmt.Sprintf("message %d.%d.", r, i)}); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
	}
	tab.Close()
	files, _ := filepath.Glob(filepath.Join(dir, "prompts-*"))
	all := ""
	for _, f := range files {
		b, _ := os.ReadFile(f)
		all += string(b)
	}
	for r := range rounds {
		for i := range each {
			if n := strings.Count(all, fmt.Sprintf("message %d.%d.", r, i)); n != 1 {
				t.Errorf("message %d.%d arrived %d times", r, i, n)
			}
		}
	}
	if n := launches(t, dir); n < 2 {
		t.Errorf("it never slept: %d omps", n)
	}
}

func TestWakeSeesWhatAnotherOmpWrote(t *testing.T) {
	tab, sink, _, session := drowsy(t, "asleep")
	fallAsleep(t, tab, sink)
	f, err := os.OpenFile(session, os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	fmt.Fprintln(f, `{"type":"message","id":"other"}`)
	f.Close()
	say(t, tab, "ping", "")
	if e := sink.next(t, "woke"); !e.changed {
		t.Fatalf("woke: %+v", e)
	}
}

func TestWakeThatFails(t *testing.T) {
	t.Run("the folder is gone", func(t *testing.T) {
		tab, sink, _, _ := drowsy(t, "asleep")
		fallAsleep(t, tab, sink)
		gone := filepath.Join(t.TempDir(), "gone")
		tab.mu.Lock()
		tab.cwd = gone
		tab.mu.Unlock()
		if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": "hi"}); !errors.Is(err, ErrStopped) {
			t.Errorf("a message to it: %v", err)
		}
		if e := sink.next(t, "closed"); !strings.Contains(e.reason, gone) {
			t.Errorf("closed: %+v", e)
		}
	})
	t.Run("omp does not start", func(t *testing.T) {
		fastRestarts(t, time.Millisecond, time.Millisecond)
		tab, sink, _, _ := drowsy(t, "asleep,dead")
		fallAsleep(t, tab, sink)
		if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": "hi"}); !errors.Is(err, ErrStopped) {
			t.Errorf("a message to it: %v", err)
		}
		if e := sink.next(t, "restarting"); e.attempt != 2 || !strings.Contains(e.reason, "cannot start") {
			t.Errorf("restarting: %+v", e)
		}
		sink.next(t, "closed")
	})
	t.Run("omp starts at the second try", func(t *testing.T) {
		fastRestarts(t, time.Millisecond, time.Millisecond)
		tab, sink, dir, _ := drowsy(t, "asleep,dead,asleep")
		fallAsleep(t, tab, sink)
		say(t, tab, "prompt", "hi")
		sink.next(t, "restarting")
		sink.next(t, "woke")
		if b, _ := os.ReadFile(filepath.Join(dir, "prompts-3")); string(b) != "hi\n" {
			t.Errorf("it got %q", b)
		}
	})
}

func TestApprovalModeOfASleepingTab(t *testing.T) {
	tab, sink, dir, session := drowsy(t, "asleep")
	fallAsleep(t, tab, sink)
	if err := tab.SetApprovalMode("yolo"); err != nil {
		t.Fatal(err)
	}
	if !tab.Asleep() {
		t.Error("it woke for a mode")
	}
	say(t, tab, "ping", "")
	sink.next(t, "woke")
	if got := launchedProfile(t, dir, 2); !strings.Contains(got, `"--resume"`) || !strings.Contains(got, `"yolo"`) || !strings.Contains(got, filepath.Base(session)) {
		t.Errorf("the new process: %s", got)
	}
}

func TestPlanModeComesBackFromSleep(t *testing.T) {
	tab, sink, dir, _ := drowsy(t, "asleep")
	say(t, tab, "prompt", "/plan on")
	put(t, dir, "commands", `{"name":"plan","source":"builtin"}`)
	fallAsleep(t, tab, sink)
	say(t, tab, "ping", "")
	if e := sink.next(t, "woke"); e.planLost != "" || !strings.Contains(e.state, `"planModeEnabled":true`) {
		t.Errorf("woke: %+v", e)
	}
}

func TestCloseASleepingTab(t *testing.T) {
	tab, sink, dir, _ := drowsy(t, "asleep")
	fallAsleep(t, tab, sink)
	tab.Close()
	if _, err := tab.Call(context.Background(), "ping", nil); !errors.Is(err, ErrTabClosed) {
		t.Errorf("a call: %v", err)
	}
	if n := launches(t, dir); n != 1 {
		t.Errorf("%d omps", n)
	}

	// As it wakes: those who wait hear of it.
	tab, sink, _, _ = drowsy(t, "asleep,slow")
	fallAsleep(t, tab, sink)
	heard := make(chan error, 1)
	go func() {
		_, err := tab.Call(context.Background(), "ping", nil)
		heard <- err
	}()
	time.Sleep(100 * time.Millisecond)
	tab.Close()
	select {
	case err := <-heard:
		if !errors.Is(err, ErrTabClosed) {
			t.Errorf("a call: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Error("a call waits for a closed tab")
	}
}

func TestChangesShell(t *testing.T) {
	for command, want := range map[string]bool{
		"export A=1":                                true,
		"cd x && export A=1":                        true,
		"source .venv/bin/activate":                 true,
		". ./env.sh; make":                          true,
		"unset A":                                   true,
		"declare -x A=1":                            true,
		"if true; then export A=1; fi":              true,
		"{ export A=1; }":                           true,
		"set -euo pipefail\nmake":                   true,
		"A=1":                                       true,
		"D=$(mktemp -d); ls $D":                     true,
		"PATH=\"/x y:$PATH\"\nmake":                 true,
		"micromamba activate dev":                   true,
		"eval \"$(direnv export bash)\"":            true,
		"A=1 make":                                  false,
		"GIT_CONFIG_GLOBAL=/dev/null go test ./.. ": false,
		"cd sub && go test ./...":                   false,
		"find . -name '*.go'":                       false,
		"git log --format=%H -- .":                  false,
		"(export A=1; make)":                        false,
		"grep -rn 'export default' src":             false,
		"npm run -s check --flag=1; ls":             false,
	} {
		if changesShell(command) != want {
			t.Errorf("%q: %t", command, !want)
		}
	}
}
