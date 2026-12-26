package agent

import (
	"context"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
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

// set_event_filter names what passes: an event the SDK gains and this list
// does not would never reach a tab on another machine.
func TestSessionEventsAreAllTheSDKKnows(t *testing.T) {
	out, err := exec.Command("go", "list", "-f", "{{.Dir}}", "github.com/can1357/oh-my-pi/sdk/go/omp-rpc").Output()
	if err != nil {
		t.Fatal(err)
	}
	file, err := parser.ParseFile(token.NewFileSet(), filepath.Join(strings.TrimSpace(string(out)), "wire.go"), nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	// The cases by which the SDK tells an agent event from another.
	var known []string
	for _, d := range file.Decls {
		fn, ok := d.(*ast.FuncDecl)
		if !ok || fn.Name.Name != "decodeFrom" || fn.Recv == nil {
			continue
		}
		star, _ := fn.Recv.List[0].Type.(*ast.StarExpr)
		if star == nil || star.X.(*ast.Ident).Name != "RpcAgentEvent" {
			continue
		}
		ast.Inspect(fn, func(n ast.Node) bool {
			if c, ok := n.(*ast.CaseClause); ok {
				for _, e := range c.List {
					name, _ := strconv.Unquote(e.(*ast.BasicLit).Value)
					known = append(known, name)
				}
			}
			return true
		})
	}
	listed := slices.Sorted(slices.Values(sessionEvents))
	slices.Sort(known)
	if len(known) == 0 || !slices.Equal(known, listed) {
		t.Errorf("events of the SDK:\n%v\nlisted in events.go:\n%v", known, listed)
	}
}

func TestHostTabAsksForLess(t *testing.T) {
	asked := func(dir string) (level string, events []string) {
		t.Helper()
		var sub struct{ Level string }
		var filter struct {
			Events         []string
			MessageUpdates string
		}
		for name, v := range map[string]any{"set_subagent_subscription-1": &sub, "set_event_filter-1": &filter} {
			b, err := os.ReadFile(filepath.Join(dir, name))
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(b, v); err != nil {
				t.Fatal(err)
			}
		}
		if filter.MessageUpdates != "delta" {
			t.Errorf("message updates: %q", filter.MessageUpdates)
		}
		return sub.Level, filter.Events
	}
	_, _, dir := startOnHost(t, Options{Cwd: "/srv"})
	level, events := asked(dir)
	if level != "progress" || len(events) != len(sessionEvents)-1 || slices.Contains(events, "tool_execution_update") {
		t.Errorf("a host's tab: %s, %d events: %v", level, len(events), events)
	}
	for _, want := range []string{"agent_start", "message_update", "tool_execution_end", "queue_update", "notice"} {
		if !slices.Contains(events, want) {
			t.Errorf("%s is left out", want)
		}
	}
	_, _, dir = startFake(t, "ok")
	if level, events := asked(dir); level != "events" || events != nil {
		t.Errorf("a tab here: %s, %v", level, events)
	}
}
