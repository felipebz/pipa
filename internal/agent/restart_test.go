package agent

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

// TestMain turns the test binary into a fake omp when PIPA_FAKE_OMP is set,
// so the restart tests run real processes on every OS.
func TestMain(m *testing.M) {
	if plan := os.Getenv("PIPA_FAKE_OMP"); plan != "" {
		os.Exit(fakeOmp(plan, os.Getenv("PIPA_FAKE_OMP_DIR")))
	}
	os.Exit(m.Run())
}

// fakeOmp speaks enough of the RPC protocol for a tab. Launch n (counted by
// the launch-n files it leaves in dir, holding its PID) behaves as the nth
// comma-separated mode of plan, the last one repeating:
//   - ok: serves until stdin closes
//   - dead: exits with status 2 before ready
//   - slow: never gets ready
//   - crashsoon: exits with status 4 right after answering get_state
//   - noconfig: exits with status 2 before ready when given --config, as
//     an omp without overlays would; serves otherwise
//
// In every serving mode the "crash" command exits with status 3, and "ping"
// sends a notice frame before its response. get_state reports the session
// --resume or switch_session opened, else PIPA_FAKE_SESSION. As omp does,
// switching a running process to a session whose goal is active goes on
// with it: the fake writes goal-turn-n. set_session_name writes the name to
// name-n and, with PIPA_FAKE_SIBLING set, moves the session there as omp
// does when another process owns it.
//
// As omp config, it keeps tools.approvalMode per profile (OMP_PROFILE) in
// config-<profile>.yml and logs each run to config-calls; see fakeConfig.
func fakeOmp(plan, dir string) int {
	if len(os.Args) > 1 && os.Args[1] == "config" {
		return fakeConfig(dir, os.Args[2:])
	}
	modes := strings.Split(plan, ",")
	previous, _ := filepath.Glob(filepath.Join(dir, "launch-*"))
	n := len(previous) + 1
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("launch-%d", n)), []byte(strconv.Itoa(os.Getpid())), 0o644)
	profile, set := os.LookupEnv("OMP_PROFILE")
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("profile-%d", n)), []byte(fmt.Sprintf("%v %q %q", set, profile, os.Args[1:])), 0o644)
	mode := modes[min(n, len(modes))-1]
	switch mode {
	case "dead":
		fmt.Fprintln(os.Stderr, "fake omp: cannot start")
		return 2
	case "slow":
		time.Sleep(time.Minute)
		return 0
	case "noconfig":
		if slices.Contains(os.Args[1:], "--config") {
			fmt.Fprintln(os.Stderr, "fake omp: unknown option --config")
			return 2
		}
	}
	send := func(line string) { _, _ = os.Stdout.WriteString(line + "\n") }
	send(`{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}`)
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 64<<10), 1<<20)
	session, name := os.Getenv("PIPA_FAKE_SESSION"), ""
	if i := slices.Index(os.Args, "--resume"); i > 0 && i+1 < len(os.Args) {
		session = os.Args[i+1]
	}
	for in.Scan() {
		var cmd struct {
			ID          string `json:"id"`
			Type        string `json:"type"`
			SessionPath string `json:"sessionPath"`
			Name        string `json:"name"`
		}
		if json.Unmarshal(in.Bytes(), &cmd) != nil {
			continue
		}
		data := "{}"
		switch cmd.Type {
		case "crash":
			fmt.Fprintln(os.Stderr, "fake omp: boom")
			return 3
		case "ping":
			send(`{"type":"notice","level":"info","message":"pong"}`)
		case "get_state":
			data = fmt.Sprintf(`{"sessionFile":%q,"sessionName":%q}`, session, name)
		case "switch_session":
			_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("switch-%d", n)), []byte(cmd.SessionPath), 0o644)
			session = cmd.SessionPath
			if goalActive(session) {
				_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("goal-turn-%d", n)), nil, 0o644)
			}
		case "set_session_name":
			name = strings.TrimSpace(cmd.Name)
			_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("name-%d", n)), []byte(name), 0o644)
			if sibling := os.Getenv("PIPA_FAKE_SIBLING"); sibling != "" {
				_ = os.WriteFile(sibling, []byte(`{"type":"session","id":"sib","cwd":"/"}`+"\n"), 0o644)
				session = sibling
			}
		}
		send(fmt.Sprintf(`{"type":"response","id":%q,"command":%q,"success":true,"data":%s}`, cmd.ID, cmd.Type, data))
		if mode == "crashsoon" && cmd.Type == "get_state" {
			fmt.Fprintln(os.Stderr, "fake omp: crashed again")
			return 4
		}
	}
	return 0
}

// fakeConfig answers omp config get and set for tools.approvalMode. The mode
// in PIPA_FAKE_PROJECT_MODE stands for a project config over the profile's;
// PIPA_FAKE_OLD_OMP fails as an omp without the setting would.
func fakeConfig(dir string, args []string) int {
	profile := os.Getenv("OMP_PROFILE")
	cwd, _ := os.Getwd()
	if f, err := os.OpenFile(filepath.Join(dir, "config-calls"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
		fmt.Fprintf(f, "%q %q %q\n", profile, cwd, args)
		f.Close()
	}
	if os.Getenv("PIPA_FAKE_OLD_OMP") != "" || len(args) < 2 || args[1] != "tools.approvalMode" {
		fmt.Fprintln(os.Stderr, "Error: Unknown setting: tools.approvalMode")
		return 1
	}
	file := filepath.Join(dir, "config-"+profile+".yml")
	switch args[0] {
	case "get":
		value := "yolo"
		if b, err := os.ReadFile(file); err == nil {
			value = string(b)
		}
		if p := os.Getenv("PIPA_FAKE_PROJECT_MODE"); p != "" {
			value = p
		}
		fmt.Printf(`{"key":"tools.approvalMode","value":%q,"type":"enum"}`+"\n", value)
	case "set":
		if len(args) < 3 || !ValidApprovalMode(args[2]) {
			fmt.Fprintln(os.Stderr, "Error: Invalid value")
			return 1
		}
		_ = os.WriteFile(file, []byte(args[2]), 0o644)
		fmt.Println("✓ Set tools.approvalMode = " + args[2])
	}
	return 0
}

// goalActive reports whether a session's last mode change left a goal
// running, as omp reads it when it opens the session.
func goalActive(file string) bool {
	b, err := os.ReadFile(file)
	if err != nil {
		return false
	}
	active := false
	for line := range strings.SplitSeq(string(b), "\n") {
		var e struct {
			Type string `json:"type"`
			Mode string `json:"mode"`
		}
		if json.Unmarshal([]byte(line), &e) == nil && e.Type == "mode_change" {
			active = e.Mode == "goal"
		}
	}
	return active
}

type event struct {
	kind       string // restarting, restarted, closed
	attempt    int
	max        int
	reason     string
	state      string
	newSession bool
}

// testSink collects what a tab reports.
type testSink struct {
	events chan event
	frames chan string
}

func newTestSink() *testSink {
	return &testSink{events: make(chan event, 32), frames: make(chan string, 256)}
}

func (s *testSink) Frames(_ string, frames []json.RawMessage) {
	for _, f := range frames {
		s.frames <- string(f)
	}
}

func (s *testSink) Restarting(_ string, attempt, max int, reason string) {
	s.events <- event{kind: "restarting", attempt: attempt, max: max, reason: reason}
}

func (s *testSink) Restarted(_ string, state json.RawMessage, newSession bool) {
	s.events <- event{kind: "restarted", state: string(state), newSession: newSession}
}

func (s *testSink) Closed(_ string, reason string) {
	s.events <- event{kind: "closed", reason: reason}
}

func (s *testSink) next(t *testing.T, kind string) event {
	t.Helper()
	select {
	case e := <-s.events:
		if e.kind != kind {
			t.Fatalf("want %s, got %+v", kind, e)
		}
		return e
	case <-time.After(10 * time.Second):
		t.Fatalf("no %s event", kind)
	}
	return event{}
}

func (s *testSink) none(t *testing.T) {
	t.Helper()
	select {
	case e := <-s.events:
		t.Fatalf("unexpected event %+v", e)
	case <-time.After(300 * time.Millisecond):
	}
}

func (s *testSink) frame(t *testing.T, substr string) {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case f := <-s.frames:
			if strings.Contains(f, substr) {
				return
			}
		case <-timeout:
			t.Fatalf("no frame with %q", substr)
		}
	}
}

// fastRestarts shortens the restart delays for one test.
func fastRestarts(t *testing.T, delays ...time.Duration) {
	old := restartDelays
	restartDelays = delays
	t.Cleanup(func() { restartDelays = old })
}

// startFake opens a tab on the fake omp with plan; env is added to the fake's.
func startFake(t *testing.T, plan string, env ...string) (*Tab, *testSink, string) {
	t.Helper()
	dir := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	sink := newTestSink()
	tab, err := Start(context.Background(), Options{
		ID:         "tab-1",
		Cwd:        dir,
		Executable: exe,
		Env:        append([]string{"PIPA_FAKE_OMP=" + plan, "PIPA_FAKE_OMP_DIR=" + dir}, env...),
		RecordDir:  filepath.Join(dir, "rec"),
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	return tab, sink, dir
}

func launches(t *testing.T, dir string) int {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "launch-*"))
	if err != nil {
		t.Fatal(err)
	}
	return len(files)
}

// crash makes the fake omp exit with status 3.
func crash(t *testing.T, tab *Tab) {
	t.Helper()
	if _, err := tab.Call(context.Background(), "crash", nil); err == nil {
		t.Fatal("crash got a response")
	}
}

func TestRestartAfterCrash(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, sink, dir := startFake(t, "ok", "PIPA_FAKE_SESSION="+session)
	ctx := context.Background()
	if _, err := tab.Call(ctx, "get_state", nil); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)

	e := sink.next(t, "restarting")
	if e.attempt != 1 || e.max != 3 || !strings.Contains(e.reason, "exit status 3") || !strings.Contains(e.reason, "fake omp: boom") {
		t.Fatalf("restarting: %+v", e)
	}
	e = sink.next(t, "restarted")
	if e.newSession || !strings.Contains(e.state, "session.jsonl") {
		t.Fatalf("restarted: %+v", e)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "switch-2")); err != nil || string(b) != session {
		t.Fatalf("switch_session on the new process: %q %v", b, err)
	}
	// Calls and frames reach the new process.
	if _, err := tab.Call(ctx, "ping", nil); err != nil {
		t.Fatal(err)
	}
	sink.frame(t, "pong")

	tab.Close()
	sink.none(t)
	if n := launches(t, dir); n != 2 {
		t.Fatalf("want 2 launches, got %d", n)
	}

	// One recording across both processes, with the crash and the restart.
	files, _ := filepath.Glob(filepath.Join(dir, "rec", "*.ndjson"))
	if len(files) != 1 {
		t.Fatalf("want one recording, got %v", files)
	}
	b, err := os.ReadFile(files[0])
	if err != nil {
		t.Fatal(err)
	}
	var marks []string
	for line := range strings.SplitSeq(strings.TrimSpace(string(b)), "\n") {
		var m struct {
			Pipa    string `json:"pipa"`
			Command string `json:"command"`
		}
		if json.Unmarshal([]byte(line), &m) == nil && m.Pipa != "" && m.Pipa != "sent" && m.Pipa != "response" {
			marks = append(marks, m.Pipa)
		}
	}
	if got := strings.Join(marks, " "); got != "start crash restarting restarted closed" {
		t.Fatalf("marks: %s", got)
	}
}

func TestRestartStartsNewSessionWithoutFile(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	missing := filepath.Join(t.TempDir(), "not-saved-yet.jsonl")
	tab, sink, dir := startFake(t, "ok", "PIPA_FAKE_SESSION="+missing)
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); !e.newSession {
		t.Fatalf("want a new session: %+v", e)
	}
	if _, err := os.Stat(filepath.Join(dir, "switch-2")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("switch_session sent for a session without a file: %v", err)
	}
}

func TestRestartGivesUpThenRestartsOnRequest(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok,dead,dead,dead,ok")
	crash(t, tab)

	if e := sink.next(t, "restarting"); e.attempt != 1 || !strings.Contains(e.reason, "exit status 3") {
		t.Fatalf("attempt 1: %+v", e)
	}
	for attempt := 2; attempt <= 3; attempt++ {
		if e := sink.next(t, "restarting"); e.attempt != attempt || !strings.Contains(e.reason, "fake omp: cannot start") {
			t.Fatalf("attempt %d: %+v", attempt, e)
		}
	}
	if e := sink.next(t, "closed"); !strings.Contains(e.reason, "fake omp: cannot start") {
		t.Fatalf("closed: %+v", e)
	}
	if n := launches(t, dir); n != 4 {
		t.Fatalf("want 4 launches, got %d", n)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); !errors.Is(err, ErrStopped) {
		t.Fatalf("call on a stopped tab: %v", err)
	}

	// Reopen: the same tab restarts at once, through the same events.
	if err := tab.Restart(); err != nil {
		t.Fatal(err)
	}
	if e := sink.next(t, "restarting"); e.attempt != 1 || e.reason != "" {
		t.Fatalf("manual restart: %+v", e)
	}
	sink.next(t, "restarted")
	if _, err := tab.Call(context.Background(), "ping", nil); err != nil {
		t.Fatal(err)
	}
	if err := tab.Restart(); err == nil {
		t.Fatal("Restart on a running tab should fail")
	}
}

func TestCrashRightAfterRestartCountsAsFailure(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok,crashsoon")
	crash(t, tab)
	for attempt := 1; attempt <= 3; attempt++ {
		if e := sink.next(t, "restarting"); e.attempt != attempt {
			t.Fatalf("want attempt %d, got %+v", attempt, e)
		}
		sink.next(t, "restarted")
	}
	if e := sink.next(t, "closed"); !strings.Contains(e.reason, "exit status 4") || !strings.Contains(e.reason, "crashed again") {
		t.Fatalf("closed: %+v", e)
	}
	if n := launches(t, dir); n != 4 {
		t.Fatalf("want 4 launches, got %d", n)
	}
}

func TestCloseDuringBackoffCancelsRestart(t *testing.T) {
	fastRestarts(t, time.Minute, time.Minute, time.Minute)
	tab, sink, dir := startFake(t, "ok")
	crash(t, tab)
	sink.next(t, "restarting")

	begin := time.Now()
	if _, err := tab.Call(context.Background(), "get_state", nil); !errors.Is(err, ErrRestarting) {
		t.Fatalf("call while restarting: %v", err)
	}
	if d := time.Since(begin); d > time.Second {
		t.Fatalf("call while restarting took %v", d)
	}

	begin = time.Now()
	tab.Close()
	if d := time.Since(begin); d > 5*time.Second {
		t.Fatalf("Close took %v", d)
	}
	sink.none(t)
	if n := launches(t, dir); n != 1 {
		t.Fatalf("want 1 launch, got %d", n)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); !errors.Is(err, ErrTabClosed) {
		t.Fatalf("call after Close: %v", err)
	}
}

func TestCloseDuringRestartKillsNewProcess(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok,slow")
	crash(t, tab)
	sink.next(t, "restarting")

	// Wait for the restarted omp, which never gets ready.
	var pid int
	for deadline := time.Now().Add(10 * time.Second); pid == 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("omp was not restarted")
		}
		b, err := os.ReadFile(filepath.Join(dir, "launch-2"))
		if err == nil && len(b) > 0 {
			pid, _ = strconv.Atoi(string(b))
		}
	}
	tab.Close()
	sink.none(t)
	if processAlive(pid) {
		t.Fatalf("restarted omp (pid %d) outlived Close", pid)
	}
}

func TestCloseDoesNotRestart(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok")
	tab.Close()
	sink.none(t)
	if n := launches(t, dir); n != 1 {
		t.Fatalf("want 1 launch, got %d", n)
	}
}

func TestTabPassesConfigOverlayAndResume(t *testing.T) {
	overlay := filepath.Join(t.TempDir(), "overlay.yml")
	session := filepath.Join(t.TempDir(), "session.jsonl")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	start := func(plan string) (*Tab, *testSink, string) {
		dir := t.TempDir()
		sink := newTestSink()
		tab, err := Start(context.Background(), Options{
			ID: "tab-1", Cwd: dir, Executable: exe, ConfigOverlay: overlay, Resume: session,
			Env: []string{"PIPA_FAKE_OMP=" + plan, "PIPA_FAKE_OMP_DIR=" + dir},
		}, sink)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		return tab, sink, dir
	}
	args := func(a ...string) string {
		return fmt.Sprintf("%q", append([]string{"--mode", "rpc-ui", "--no-title"}, a...))
	}

	_, _, dir := start("ok")
	if got, want := launchedProfile(t, dir, 1), args("--config", overlay, "--resume", session); !strings.HasSuffix(got, want) {
		t.Errorf("fake omp saw %s, want %s", got, want)
	}

	// An omp that will not start with the overlay opens the tab without it,
	// and its restarts do not try it again; they switch to the session
	// rather than resume it.
	fastRestarts(t, time.Millisecond)
	tab, sink, dir := start("noconfig")
	if n := launches(t, dir); n != 2 {
		t.Fatalf("want a launch with the overlay and one without, got %d", n)
	}
	if got, want := launchedProfile(t, dir, 2), args("--resume", session); !strings.HasSuffix(got, want) {
		t.Errorf("second launch: %s, want %s", got, want)
	}
	crash(t, tab)
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	if got, want := launchedProfile(t, dir, 3), args(); !strings.HasSuffix(got, want) {
		t.Errorf("restart: %s, want %s", got, want)
	}
}
