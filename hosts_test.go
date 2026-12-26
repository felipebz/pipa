package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/fileindex"
)

// TestMain turns the test binary into an omp that answers every command when
// PIPA_FAKE_OMP is set: the omp of a tab on another machine.
func TestMain(m *testing.M) {
	if session := os.Getenv("PIPA_FAKE_OMP"); session != "" {
		fmt.Println(`{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}`)
		for in := bufio.NewScanner(os.Stdin); in.Scan(); {
			var cmd struct{ ID, Type string }
			if json.Unmarshal(in.Bytes(), &cmd) == nil {
				fmt.Printf(`{"type":"response","id":%q,"command":%q,"success":true,"data":{"sessionFile":%q,"entries":[{"type":"message","id":"e1","message":{"role":"user","content":"hi"}}],"leafId":"e1"}}`+"\n", cmd.ID, cmd.Type, session)
			}
		}
		os.Exit(0)
	}
	os.Exit(m.Run())
}

// hostService is a service that can open tabs on the host "box", whose omp
// reports session as its conversation.
func hostService(t *testing.T, session string) *OmpService {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("PI_CODING_AGENT_DIR", filepath.Join(home, ".omp", "agent"))
	t.Setenv("PIPA_FAKE_OMP", session)
	s := &OmpService{
		tabs:      map[string]*agent.Tab{},
		indexes:   map[string][]*fileindex.Index{},
		entryLogs: map[string]*entryLog{},
		state:     &persisted{path: filepath.Join(home, "state.json")},
		overlay:   filepath.Join(home, "overlay.yml"),
		hostOmp:   func(string) (string, error) { return os.Executable() },
	}
	t.Cleanup(func() {
		for id := range s.tabs {
			s.CloseTab(id)
		}
	})
	return s
}

func TestHostNames(t *testing.T) {
	for _, c := range []struct{ host, path, want string }{
		{"", "/srv/app", "/srv/app"},
		{"", `C:\work`, `C:\work`},
		{"box", "/srv/app/", "ssh://box/srv/app"},
		{"me@box.lan", "/srv", "ssh://me@box.lan/srv"},
		{"box", "", ""},
	} {
		if got := onHost(c.host, c.path); got != c.want {
			t.Errorf("onHost(%q, %q) = %q; want %q", c.host, c.path, got, c.want)
		}
	}
	if host, p := splitHost("ssh://me@box.lan/srv/a b"); host != "me@box.lan" || p != "/srv/a b" {
		t.Errorf("splitHost: %q %q", host, p)
	}
	if host, p := splitHost("/srv/app"); host != "" || p != "/srv/app" {
		t.Errorf("splitHost of a local path: %q %q", host, p)
	}
}

// A folder and a conversation of another machine are not on this disk: the
// tab opens all the same, and what pipa keeps of it does not pass for this
// machine's folder of the same name.
func TestOpenTabOnAHost(t *testing.T) {
	const cwd, session = "/nowhere/here/app", "/nowhere/here/sessions/-app/a.jsonl"
	s := hostService(t, session)
	if _, err := s.OpenTab(cwd, session, "", "", ""); err == nil {
		t.Fatal("opened on this machine")
	}
	info, err := s.OpenTab(cwd, session, "", "write", "box")
	if err != nil {
		t.Fatal(err)
	}
	if info.Host != "box" || info.Cwd != cwd {
		t.Errorf("tab: %+v", info)
	}
	if got := s.RecentProjects(); !slices.Equal(got, []RecentProject{{Host: "box", Dir: cwd}}) {
		t.Errorf("recent: %+v", got)
	}
	// The mode chosen stays with the conversation there, a start after too.
	if s.state.pruneSessionApprovals() || s.state.sessionApproval(onHost("box", session)) != "write" {
		t.Errorf("approvals: %v", s.state.SessionApprovals)
	}
	if got := s.state.sessionApproval(session); got != "" {
		t.Errorf("a conversation here took the mode: %q", got)
	}
}

func TestOpenTabRefusesABadHost(t *testing.T) {
	s := hostService(t, "/s/a.jsonl")
	for _, c := range []struct{ host, cwd, session string }{
		{"-oProxyCommand=evil", "/srv", ""},
		{"box evil", "/srv", ""},
		{"box/evil", "/srv", ""},
		{"box", "srv", ""},
		{"box", "/srv", "--alias=evil"},
		{"box", "/srv", "a.jsonl"},
		{"box", "/srv", "/s/notes.txt"},
	} {
		if _, err := s.OpenTab(c.cwd, c.session, "", "", c.host); err == nil {
			t.Errorf("opened: %+v", c)
		}
	}
	s.hostOmp = nil
	if _, err := s.OpenTab("/srv", "", "", "", "box"); err == nil {
		t.Error("opened with nothing to reach the host")
	}
}

// The same path may name a conversation here and one there.
func TestAHostsConversationIsNotTheOneHere(t *testing.T) {
	file := session(t, t.TempDir(), "a.jsonl")
	s := hostService(t, file)
	if _, err := s.OpenTab("/srv", "", "", "", "box"); err != nil {
		t.Fatal(err)
	}
	if tab := s.tabWithSession(file); tab != nil {
		t.Errorf("tab %s on %q taken for the conversation here", tab.ID, tab.Host)
	}
}

func TestRestoreKeepsHostTabs(t *testing.T) {
	tab := SavedTab{Host: "box", Cwd: "/there", Session: "/there/a.jsonl", Profile: "theirs"}
	got := restore(SavedTabs{Tabs: []SavedTab{tab}}, func(string) bool { return false }, []agent.Profile{{}})
	if len(got.Dropped) != 0 || !slices.Equal(got.Tabs, []SavedTab{tab}) {
		t.Errorf("restored: %+v", got)
	}
}
