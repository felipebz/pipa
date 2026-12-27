//go:build unix

package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

// keptRuns is a RunLog that keeps what it is told.
type keptRuns struct {
	mu      sync.Mutex
	kept    []string
	dropped []string
}

func (k *keptRuns) Keep(r Run, session string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.kept = append(k.kept, session)
}

func (k *keptRuns) Drop(ids ...string) {
	k.mu.Lock()
	defer k.mu.Unlock()
	k.dropped = append(k.dropped, ids...)
}

// folder is a folder on host "box" with conversations.
type folder struct {
	dir  string // the fake omp's
	opts Options
	runs *keptRuns
	// asked is what Choose was given, nil when it was not called.
	asked *HostSessions
}

// listed is a row as list.ts gives it; its file is made here, with text.
func (f *folder) listed(t *testing.T, id, title, text string) map[string]any {
	t.Helper()
	file := filepath.Join(f.dir, id+".jsonl")
	if err := os.WriteFile(file, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
	return map[string]any{"id": id, "file": file, "title": title, "modified": "2026-12-01T10:00:00.000Z", "model": "a/m"}
}

func hostFolder(t *testing.T, pick func(HostSessions) (HostPick, error)) *folder {
	t.Helper()
	f := &folder{dir: t.TempDir(), runs: &keptRuns{}}
	f.opts = Options{ID: "tab-1", Host: "box", Cwd: "/", Executable: fakeSSH(t), Runs: f.runs,
		Env: []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + f.dir, "PIPA_FAKE_LIST=" + filepath.Join(f.dir, "list"), "TMPDIR=" + f.dir, "XDG_RUNTIME_DIR="}}
	f.opts.Choose = func(ctx context.Context, l HostSessions) (HostPick, error) {
		f.asked = &l
		if len(f.runs.kept) != 0 {
			t.Errorf("runs kept before the choice: %q", f.runs.kept)
		}
		if _, err := os.Stat(filepath.Join(f.dir, "launch-1")); err == nil {
			t.Error("omp started before the choice")
		}
		return pick(l)
	}
	return f
}

func (f *folder) has(t *testing.T, more bool, rows ...map[string]any) {
	t.Helper()
	b, err := json.Marshal(map[string]any{"more": more, "sessions": rows})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(f.dir, "list"), b, 0o644); err != nil {
		t.Fatal(err)
	}
}

func (f *folder) open(t *testing.T) (*Tab, error) {
	t.Helper()
	tab, err := Start(context.Background(), f.opts, newTestSink())
	if err == nil {
		t.Cleanup(tab.Close)
	}
	if left, _ := filepath.Glob(filepath.Join(f.dir, "pipa-list-*")); len(left) != 0 {
		t.Errorf("left %v", left)
	}
	return tab, err
}

func first(l HostSessions) (HostPick, error) { return HostPick{File: l.Sessions[0].File}, nil }

const leftInPlan = `{"type":"mode_change","mode":"plan","id":"m1"}` + "\n"

func TestChoosingAConversationOnAHost(t *testing.T) {
	old := Run{ID: "0ld", Gone: true}
	f := hostFolder(t, func(l HostSessions) (HostPick, error) {
		return HostPick{File: l.Sessions[0].File, ApprovalMode: "write", Left: []Run{old}}, nil
	})
	f.opts.Profile = "work"
	row := f.listed(t, "one", "One", leftInPlan)
	f.has(t, true, row, f.listed(t, "two", "Two", ""))
	tab, err := f.open(t)
	if err != nil {
		t.Fatal(err)
	}
	if f.asked.Dir != "/" || !f.asked.More || len(f.asked.Sessions) != 2 || f.asked.Sessions[1].Title != "Two" || f.asked.Sessions[0].Modified.IsZero() {
		t.Errorf("asked with %+v", f.asked)
	}
	file := row["file"].(string)
	if got, want := launchedProfile(t, f.dir, 1), fmt.Sprintf("true %q %s", "work", rpcArgs("--resume", file, "--approval-mode", "write", "--allow-home")); got != want {
		t.Errorf("omp ran as %s, want %s", got, want)
	}
	// It was in plan mode, and is before anything else reaches the agent.
	if got := prompts(f.dir, 1); !slices.Equal(got, []string{"/plan on"}) || tab.PlanLost != "" {
		t.Errorf("sent %q, lost %q", got, tab.PlanLost)
	}
	if tab.SessionFile() != file || tab.ApprovalMode() != "write" || tab.Cwd() != "/" {
		t.Errorf("on %q in %q, mode %q", tab.SessionFile(), tab.Cwd(), tab.ApprovalMode())
	}
	if f.runs.kept[0] != file || !slices.Contains(f.runs.dropped, old.ID) {
		t.Errorf("runs: %+v", f.runs)
	}
}

func TestChoosingANewConversationOnAHost(t *testing.T) {
	f := hostFolder(t, func(HostSessions) (HostPick, error) { return HostPick{}, nil })
	f.has(t, false, f.listed(t, "one", "One", leftInPlan))
	if _, err := f.open(t); err != nil {
		t.Fatal(err)
	}
	if got, want := launchedProfile(t, f.dir, 1), rpcArgs("--allow-home"); !strings.HasSuffix(got, want) || strings.Join(prompts(f.dir, 1), "") != "" {
		t.Errorf("omp ran as %s, sent %q", got, prompts(f.dir, 1))
	}
	// Nothing to choose from: not asked.
	f = hostFolder(t, func(HostSessions) (HostPick, error) { return HostPick{}, errors.New("asked") })
	f.has(t, false)
	if _, err := f.open(t); err != nil || f.asked != nil {
		t.Errorf("%v, asked with %+v", err, f.asked)
	}
}

// Another omp goes on with the conversation: omp's --resume would make a copy
// by itself, and lead there whoever opens the original later.
func TestAConversationAnotherOmpHasOpen(t *testing.T) {
	f := hostFolder(t, func(l HostSessions) (HostPick, error) {
		if !l.Sessions[0].Held || l.Sessions[1].Held {
			t.Errorf("held: %+v", l.Sessions)
		}
		return HostPick{File: l.Sessions[0].File, Copy: true, ApprovalMode: "yolo"}, nil
	})
	row := f.listed(t, "one", "One", leftInPlan)
	row["held"] = true
	f.has(t, false, row, f.listed(t, "two", "Two", ""))
	if err := os.WriteFile(filepath.Join(f.dir, "held"), []byte(`"one"`), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, err := f.open(t)
	if err != nil {
		t.Fatal(err)
	}
	file := row["file"].(string)
	if got, want := launchedProfile(t, f.dir, 1), rpcArgs("--fork", file, "--approval-mode", "yolo", "--allow-home"); !strings.HasSuffix(got, want) {
		t.Errorf("omp ran as %s, want %s", got, want)
	}
	if copied := strings.TrimSuffix(file, ".jsonl") + "-copy.jsonl"; tab.SessionFile() != copied || lastMode(copied) != "plan" {
		t.Errorf("on %q, in %q", tab.SessionFile(), lastMode(copied))
	}
	// What may be left of the run is the copy's, never the original's.
	if slices.Contains(f.runs.kept, file) {
		t.Errorf("runs kept for %q", f.runs.kept)
	}

	// Opened there since it was listed: refused, and omp does not start.
	f = hostFolder(t, first)
	f.has(t, false, f.listed(t, "one", "One", ""))
	if err := os.WriteFile(filepath.Join(f.dir, "held"), []byte(`"one"`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := f.open(t); hostKind(err) != HostInUse {
		t.Errorf("%v", err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "launch-1")); err == nil {
		t.Error("omp started")
	}
}

// What a host says is data, whatever it holds and however long it is, and only
// what it listed can be opened.
func TestWhatAHostListsIsData(t *testing.T) {
	mark := filepath.Join(t.TempDir(), "ran")
	titles := []string{`"it's" $(touch ` + mark + `) ` + "`touch " + mark + "`" + ` \ ; & | #`, "two\nlines \r\n of it", "🪁 ção " + strings.Repeat("🧵", 600)}
	f := hostFolder(t, func(l HostSessions) (HostPick, error) { return HostPick{File: l.Sessions[len(l.Sessions)-1].File}, nil })
	var rows []map[string]any
	for i := range 100 {
		rows = append(rows, f.listed(t, fmt.Sprintf("s%d", i), titles[i%3], ""))
	}
	evil := f.listed(t, "it's $(touch "+strings.ReplaceAll(filepath.Base(mark), "/", "")+")", "last", "")
	evil["id"] = "last"
	rows = append(rows, evil,
		map[string]any{"id": "x", "file": "/etc/passwd", "title": "no"}, map[string]any{"id": "x", "file": "--alias=x.jsonl", "title": "no"},
		map[string]any{"id": "$(x)", "file": "/x.jsonl", "title": "no"}, map[string]any{"id": "x", "file": "/a\nb.jsonl", "title": "no"})
	f.has(t, false, rows...)
	if st, _ := os.Stat(filepath.Join(f.dir, "list")); st.Size() < 64<<10 {
		t.Fatalf("a list of %d bytes", st.Size())
	}
	tab, err := f.open(t)
	if err != nil {
		t.Fatal(err)
	}
	if len(f.asked.Sessions) != 101 {
		t.Fatalf("listed %d", len(f.asked.Sessions))
	}
	for i, s := range f.asked.Sessions[:100] {
		if s.Title != titles[i%3] {
			t.Errorf("title %q", s.Title)
		}
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil || tab.SessionFile() != evil["file"] {
		t.Errorf("on %q", tab.SessionFile())
	}
	if _, err := os.Stat(mark); err == nil {
		t.Error("a title ran")
	}

	f = hostFolder(t, func(HostSessions) (HostPick, error) { return HostPick{File: "/s/not-listed.jsonl"}, nil })
	f.has(t, false, f.listed(t, "one", "One", ""))
	if _, err := f.open(t); err == nil || !strings.Contains(err.Error(), "not one of the conversations listed") {
		t.Errorf("%v", err)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "launch-1")); err == nil {
		t.Error("omp started")
	}
}

// A host whose omp cannot list still opens a new conversation, over the same connection.
func TestAHostThatCannotList(t *testing.T) {
	for want, body := range map[string]string{
		"fake omp: `no` \"$such\" module": "",
		"Error: no such module":           `{"error":"Error: no such module"}`,
		"omp gave no list":                "silent",
	} {
		f := hostFolder(t, func(HostSessions) (HostPick, error) { return HostPick{}, nil })
		if body != "" {
			if err := os.WriteFile(filepath.Join(f.dir, "list"), []byte(body), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := f.open(t); err != nil {
			t.Fatal(err)
		}
		if f.asked == nil || f.asked.Error != want || len(f.asked.Sessions) != 0 {
			t.Errorf("asked with %+v, want %q", f.asked, want)
		}
	}
	c := &choosing{}
	if c.heard("nolist", "124 "); c.list.Error != ErrListTimeout {
		t.Errorf("too long: %+v", c.list)
	}
	if c.heard("nolist", "1 "); c.list.Error == "" {
		t.Error("no reason")
	}
}

// An omp with no account there lists, and then ends for want of a model: with
// the accounts of this machine that is how a host usually is.
func TestAHostWithoutAccountsLists(t *testing.T) {
	f := hostFolder(t, first)
	f.opts.Env = append(f.opts.Env, "PIPA_FAKE_NO_MODEL=1")
	row := f.listed(t, "one", "One", "")
	f.has(t, false, row)
	if _, err := f.open(t); err != nil {
		t.Fatal(err)
	}
	if f.asked == nil || f.asked.Error != "" || len(f.asked.Sessions) != 1 {
		t.Errorf("asked with %+v", f.asked)
	}
	// None there is no failure either: a new one opens at once.
	f = hostFolder(t, first)
	f.opts.Env = append(f.opts.Env, "PIPA_FAKE_NO_MODEL=1")
	f.has(t, false)
	if _, err := f.open(t); err != nil || f.asked != nil {
		t.Errorf("%v, asked with %+v", err, f.asked)
	}
}

// waiting starts to open a folder, and returns once the choice is asked for,
// with the PID of ssh, which is the host's script too.
func waiting(t *testing.T, ctx context.Context, answer <-chan HostPick) (pid string, done <-chan error) {
	t.Helper()
	asked := make(chan struct{})
	f := hostFolder(t, nil)
	f.has(t, false, f.listed(t, "one", "One", ""))
	f.opts.Choose = func(ctx context.Context, l HostSessions) (HostPick, error) {
		close(asked)
		select {
		case p := <-answer:
			return p, nil
		case <-ctx.Done():
			return HostPick{}, ctx.Err()
		}
	}
	file := filepath.Join(t.TempDir(), "pid")
	f.opts.Executable = script(t, filepath.Join(t.TempDir(), "ssh"), `echo $$ > '`+file+`'; exec '`+f.opts.Executable+`' "$@"`)
	end := make(chan error, 1)
	go func() {
		tab, err := Start(ctx, f.opts, newTestSink())
		if err == nil {
			tab.Close()
		}
		if _, statErr := os.Stat(filepath.Join(f.dir, "launch-1")); (statErr == nil) != (err == nil) {
			t.Errorf("omp started: %v; opened: %v", statErr == nil, err)
		}
		if err != nil && len(f.runs.kept) != 0 {
			t.Errorf("runs kept: %+v", f.runs)
		}
		end <- err
	}()
	<-asked
	b, _ := os.ReadFile(file)
	return strings.TrimSpace(string(b)), end
}

func TestGivingUpTheChoice(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	pid, done := waiting(t, ctx, nil)
	cancel()
	if err := <-done; hostKind(err) != HostCancelled {
		t.Errorf("%v", err)
	}
	if alive(t, pid) {
		t.Error("the script is still there")
	}

	// The connection goes meanwhile.
	pid, done = waiting(t, context.Background(), nil)
	n := 0
	_, _ = fmt.Sscan(pid, &n)
	p, err := os.FindProcess(n)
	if err != nil {
		t.Fatal(err)
	}
	_ = p.Kill()
	select {
	case err := <-done:
		if hostKind(err) != HostUnreachable {
			t.Errorf("%v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("still waiting")
	}
}

// The time to choose is the user's, and the host hears of pipa meanwhile.
func TestTheChoiceTakesNoStartTime(t *testing.T) {
	beat, limit := hostBeat, startTimeout
	hostBeat, startTimeout = 20*time.Millisecond, 2*time.Second
	t.Cleanup(func() { hostBeat, startTimeout = beat, limit })
	answer := make(chan HostPick)
	_, done := waiting(t, context.Background(), answer)
	time.Sleep(startTimeout + 200*time.Millisecond)
	answer <- HostPick{}
	if err := <-done; err != nil {
		t.Error(err)
	}
}

// The script cut short is not run in part.
func TestTheRestOfTheScriptComesWhole(t *testing.T) {
	c := &choosing{ctx: context.Background(), gone: make(chan struct{}), pick: func(context.Context, HostSessions) (string, error) { return "a; b", nil }}
	var sent strings.Builder
	if err := c.answer("/", &sent); err != nil || sent.String() != "8\n{ a; b\n}" {
		t.Errorf("%q, %v", sent.String(), err)
	}
}

// Listing changes nothing on the host, and starts nothing of the host's.
func TestListingArguments(t *testing.T) {
	f := hostFolder(t, func(HostSessions) (HostPick, error) { return HostPick{}, nil })
	f.opts.Profile, f.opts.ExtraArgs = "work", []string{"--model", "x"}
	if _, err := f.open(t); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(f.dir, "list-args"))
	args, ext, _ := strings.Cut(string(b), ` "-e" "`)
	if want := `"work" ["--mode" "rpc" "--no-session" "--no-title" "--no-extensions" "--no-lsp" "--no-skills" "--only-mcp=pipa-none"`; args != want || !strings.HasSuffix(ext, `/list.ts"]`) {
		t.Errorf("omp lists as %s", b)
	}
	if strings.ContainsAny(listExtension, "\n\r") || strings.Contains(listExtension, "//") {
		t.Errorf("not in one line: %s", listExtension)
	}
	// The listing that writes: it makes the folder's place, and puts backups back.
	if strings.Contains(listExtension, "SessionManager") || !strings.Contains(listExtension, "listRecentSessions") {
		t.Error("not the listing that only reads")
	}
}

// The token is asked for once there is a conversation, not to list them.
func TestTheTokenWaitsForTheChoice(t *testing.T) {
	ssh, args := lendingSSH(t, "Allocated port 4321 for remote forward to 127.0.0.1:99")
	chosen := false
	f := hostFolder(t, func(l HostSessions) (HostPick, error) { chosen = true; return first(l) })
	f.has(t, false, f.listed(t, "one", "One", ""))
	f.opts.Executable = ssh
	f.opts.Gateway = &Gateway{Port: 99, Later: func() (*Gateway, error) {
		if !chosen {
			t.Error("asked for before the choice")
		}
		return &Gateway{Port: 99, Token: lentToken, Providers: []string{"a"}}, nil
	}}
	if _, err := f.open(t); err != nil {
		t.Fatal(err)
	}
	m := lentFilesRe.FindStringSubmatch(launchedProfile(t, f.dir, 1))
	if m == nil {
		t.Fatal("omp got no files")
	}
	if b, _ := os.ReadFile(filepath.Join(m[1], "gateway.json")); !strings.Contains(string(b), lentToken) {
		t.Errorf("given %s", b)
	}
	if b, _ := os.ReadFile(args); strings.Contains(string(b), lentToken) {
		t.Error("the token is in ssh's arguments")
	}

	f = hostFolder(t, first)
	f.has(t, false, f.listed(t, "one", "One", ""))
	f.opts.Executable, _ = lendingSSH(t, "Allocated port 4321 for remote forward to 127.0.0.1:99")
	f.opts.Gateway = &Gateway{Port: 99, Later: func() (*Gateway, error) { return nil, &HostError{Kind: HostNoAccounts} }}
	if _, err := f.open(t); hostKind(err) != HostNoAccounts {
		t.Errorf("%v", err)
	}
}
