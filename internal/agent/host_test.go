//go:build unix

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
)

// startOnHost opens a tab of host "box" on the fake omp.
func startOnHost(t *testing.T, opts Options, env ...string) (*Tab, *testSink, string) {
	t.Helper()
	dir := t.TempDir()
	opts.ID, opts.Host, opts.Executable = "tab-1", "box", fakeSSH(t)
	opts.Env = append([]string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}, env...)
	sink := newTestSink()
	tab, err := Start(context.Background(), opts, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	return tab, sink, dir
}

// Nothing of another machine's tab is on this disk: not its conversation,
// and no config of pipa's goes there. Its folder is the path the host gives.
func TestHostTabDoesNotLookAtThisDisk(t *testing.T) {
	const session = "/nowhere/here/a.jsonl"
	tab, _, dir := startOnHost(t, Options{Cwd: "~", Resume: session, ConfigOverlay: "/this/machine/overlay.yml", Suggest: func() bool { return true }})
	if offered(dir, 1) {
		t.Error("a tool whose approval is in the overlay was offered without it")
	}
	args, err := os.ReadFile(filepath.Join(dir, "profile-1"))
	if err != nil {
		t.Fatal(err)
	}
	if got := string(args); !strings.Contains(got, session) || strings.Contains(got, "overlay") {
		t.Errorf("omp's arguments: %s", got)
	}
	if want := filepath.Dir(tab.opts.Executable); tab.Cwd() != want {
		t.Errorf("in %q, want %q", tab.Cwd(), want)
	}
}

// omp opens a session that never had a file as an empty one: nothing was in it.
func TestHostRestartOnAnEmptySessionIsANewOne(t *testing.T) {
	tab, sink, _ := startOnHost(t, Options{Cwd: "/"}, "PIPA_FAKE_SESSION=/nowhere/here/new.jsonl", "PIPA_FAKE_MESSAGES=0")
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	if err := tab.Reload(); err != nil {
		t.Fatal(err)
	}
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); !e.newSession {
		t.Errorf("want a new session: %+v", e)
	}
}

func TestHostTabNeedsAWayThere(t *testing.T) {
	for _, opts := range []Options{{Host: "box", Cwd: "/srv"}, {Host: "-oProxyCommand=x", Cwd: "/srv", Executable: "ssh"}, {Host: "box", Cwd: "srv", Executable: "ssh"}} {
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
	for _, e := range newerEvents {
		if slices.Contains(known, e) {
			t.Errorf("the SDK knows %s by now: it goes to sessionEvents, and traces.frame takes its type", e)
		}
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
	_, _, dir := startOnHost(t, Options{Cwd: "/"})
	level, events := asked(dir)
	if level != "progress" || len(events) != len(sessionEvents)+len(newerEvents)-1 || slices.Contains(events, "tool_execution_update") {
		t.Errorf("a host's tab: %s, %d events: %v", level, len(events), events)
	}
	for _, want := range []string{"agent_start", "message_update", "tool_execution_end", "queue_update", "notice", "advisor_reviewing_changed"} {
		if !slices.Contains(events, want) {
			t.Errorf("%s is left out", want)
		}
	}
	_, _, dir = startFake(t, "ok")
	if level, events := asked(dir); level != "events" || events != nil {
		t.Errorf("a tab here: %s, %v", level, events)
	}
}

// A conversation comes back as it was left: in plan mode before the tab takes
// anything, however often it is opened, and never when it was left without it.
func TestReopeningKeepsPlanMode(t *testing.T) {
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte(`{"type":"mode_change","mode":"plan"}`+"\n"+`{"type":"message","message":{"role":"user","content":"\"type\":\"mode_change\",\"mode\":\"none\""}}`+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, host := range []bool{false, true} {
		open := func(kind string) (*Tab, *testSink, string) {
			t.Helper()
			if host {
				return startOnHost(t, Options{Cwd: "/", Resume: session}, "PIPA_FAKE_OMP="+kind)
			}
			opts, dir := fakeOptions(t, "PIPA_FAKE_OMP="+kind)
			opts.ID, opts.Cwd, opts.Resume = "tab-1", t.TempDir(), session
			sink := newTestSink()
			tab, err := Start(context.Background(), opts, sink)
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(tab.Close)
			return tab, sink, dir
		}
		for range 2 {
			tab, sink, dir := open("ok")
			if got := prompts(dir, 1); !slices.Equal(got, []string{"/plan on"}) || tab.PlanLost != "" {
				t.Errorf("host %v: sent %q, lost %q", host, got, tab.PlanLost)
			}
			if state, _ := tab.Call(context.Background(), "get_state", nil); !strings.Contains(string(state), `"planModeEnabled":true`) {
				t.Errorf("host %v: %s", host, state)
			}
			sink.frame(t, "before it")
			for len(sink.frames) > 0 {
				if f := <-sink.frames; strings.Contains(f, "command_output") {
					t.Errorf("host %v: in the conversation: %s", host, f)
				}
			}
			tab.Close()
		}
		// omp has it off now: the next open has nothing to turn on.
		if tab, _, _ := open("noplan"); tab.PlanLost != "Plan mode is disabled." {
			t.Errorf("host %v: refused: %q", host, tab.PlanLost)
		} else {
			tab.Close()
		}
		tab, _, dir := open("ok")
		if got := prompts(dir, 1); got[0] != "" || tab.PlanLost != "" {
			t.Errorf("host %v: left without plan mode: sent %q, lost %q", host, got, tab.PlanLost)
		}
		// As it is left for the next.
		prompt(t, tab, "/plan on")
		tab.Close()
	}
}
