package agent

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// realDir is a new folder by the name a process in it knows it by.
func realDir(t *testing.T) string {
	t.Helper()
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return dir
}

func startedIn(dir, n string) string {
	b, _ := os.ReadFile(filepath.Join(dir, "cwd-"+n))
	return string(b)
}

// omp took the conversation elsewhere: the tab is there from the message that
// says so on, and an omp that starts after a crash too, on the file that moved.
func TestATabFollowsItsConversation(t *testing.T) {
	fastRestarts(t, time.Millisecond)
	from, to := realDir(t), realDir(t)
	session := filepath.Join(from, "a.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, sink, dir := startFake(t, "ok", "PIPA_FAKE_SESSION="+session)
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	prompt(t, tab, "/move "+to)
	if e := sink.next(t, "moved"); e.state != to || tab.Cwd() != to {
		t.Fatalf("told %q, in %q; want %q", e.state, tab.Cwd(), to)
	}
	// Without anyone asking for the state: a crash may come first.
	moved := filepath.Join(to, "a.jsonl")
	if e := sink.next(t, "session-moved"); e.state != session+" > "+moved || tab.SessionFile() != moved {
		t.Fatalf("told %q, on %q", e.state, tab.SessionFile())
	}
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); e.newSession {
		t.Errorf("a new session: %+v", e)
	}
	if got := startedIn(dir, "2"); got != to {
		t.Errorf("started again in %q, want %q", got, to)
	}
	if got, want := launchedProfile(t, dir, 2), rpcArgs("--resume", moved); !strings.HasSuffix(got, want) {
		t.Errorf("the new process: %s, want %s", got, want)
	}
	// Another session is no move of this one's file.
	other := filepath.Join(from, "b.jsonl")
	if _, err := tab.Call(context.Background(), "switch_session", map[string]any{"sessionPath": other}); err != nil {
		t.Fatal(err)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	if tab.SessionFile() != other {
		t.Fatalf("on %q", tab.SessionFile())
	}
	sink.none(t)
}
