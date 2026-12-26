package agent

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// startOnHost opens a tab of host "box" on the fake omp.
func startOnHost(t *testing.T, opts Options, env ...string) (*Tab, *testSink, string) {
	t.Helper()
	dir := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	opts.ID, opts.Host, opts.Executable = "tab-1", "box", exe
	opts.Env = append([]string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}, env...)
	sink := newTestSink()
	tab, err := Start(context.Background(), opts, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	return tab, sink, dir
}

// Nothing of another machine's tab is on this disk: not its folder, not its
// conversation, which a restart goes on with all the same.
func TestHostTabDoesNotLookAtThisDisk(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	const session = "/nowhere/here/a.jsonl"
	tab, sink, dir := startOnHost(t, Options{Cwd: "/nowhere/here", Resume: session, ConfigOverlay: "/this/machine/overlay.yml"})
	args, err := os.ReadFile(filepath.Join(dir, "profile-1"))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(args); !strings.Contains(got, session) || strings.Contains(got, "overlay") {
		t.Errorf("omp's arguments: %s", got)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); e.newSession {
		t.Errorf("the conversation was left behind: %+v", e)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "switch-2")); string(got) != session {
		t.Errorf("went on with %q", got)
	}
}

// omp opens a session that never had a file as an empty one: nothing was in it.
func TestHostRestartOnAnEmptySessionIsANewOne(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, _ := startOnHost(t, Options{Cwd: "/srv"}, "PIPA_FAKE_SESSION=/nowhere/here/new.jsonl", "PIPA_FAKE_MESSAGES=0")
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); !e.newSession {
		t.Errorf("want a new session: %+v", e)
	}
}

func TestHostTabNeedsAWayThere(t *testing.T) {
	for _, opts := range []Options{{Host: "box"}, {Host: "-oProxyCommand=x", Executable: "omp"}} {
		if tab, err := Start(context.Background(), opts, newTestSink()); err == nil {
			tab.Close()
			t.Errorf("started: %+v", opts)
		}
	}
}
