package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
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

// localTabs are the tabs of a service with one on this machine, "tab".
func localTabs() map[string]*agent.Tab {
	return map[string]*agent.Tab{"tab": {ID: "tab"}}
}

// What each method the UI can call does for a tab on another machine: a new
// one is not safe there until it is listed here.
var (
	// These act on this machine for a tab: a host's is refused.
	localOnly = []string{
		"OpenPath", "OpenLink", "OpenInEditor", "ExistingFiles", "ReadText", "ReadImage", "ShowInFolder",
		"SubagentTranscript", "SessionTitle", "ExportTab", "IndexDirs", "MentionCandidates",
		"Changes", "FileDiff", "CopyPatch", "RevertFile", "TrustRepo",
		"McpPairs", "SetMcpPairs", "McpOAuth", "SetMcpOAuth", "Plugins",
		"SetProfileApprovalMode", "ModelRoles", "SetModelRoles", "OmpConfig",
	}
	// These go through the tab's omp, or keep nothing but pipa's own state.
	anyTab = []string{
		"OpenTab", "CloseTab", "RestartTab", "ReloadTab", "Call", "Messages", "Entries", "Respond",
		"ApprovalMode", "SetTabApprovalMode", "Notify", "Withdraw",
	}
	// These belong to the window: no tab, and no path a conversation names.
	// PickFiles and ReadFiles take files the user picked or copied here; the
	// session ones, the conversations listed here; OpenExport, pages made here.
	noTab = []string{
		"ServiceStartup", "ServiceShutdown", "Info", "LocateOmp", "ForgetOmp", "Preferences", "SetPreferences", "OpenConfigDir", "Editors",
		"PickFolder", "PickFiles", "ReadFiles", "StartupFolders", "RecentProjects", "FolderProfile", "Profiles", "SaveTabs", "RestoreTabs",
		"Sessions", "RenameSession", "SessionsTrashable", "DeleteSessions", "SearchSessions", "CancelSearch", "ExportSession", "OpenExport",
		"OpenURL", "WindowFocused", "RequestAttention", "SetPending", "CloseSeen", "Quit",
		"LoginProviders", "LoginAccounts", "Login", "LoginRespond", "Logout", "CloseAccounts", "StartLogin", "SendLoginInput", "StopLogin",
		"MagicKeywords", "HideThinking", "SetHideThinking", "ThinkingTitles", "SetThinkingTitles", "Models", "SetOmpConfig", "ResetOmpConfig",
		"CheckPipaUpdate", "DismissPipaUpdate", "StartOmpUpdates", "OmpUpdateStatus", "CheckOmpUpdate", "InstallOmpUpdate", "OmpAutoUpdate", "SetOmpAutoUpdate",
	}
)

func TestEveryMethodIsSafeOnAHost(t *testing.T) {
	known := slices.Concat(localOnly, anyTab, noTab)
	typ := reflect.TypeFor[*OmpService]()
	for i := range typ.NumMethod() {
		if name := typ.Method(i).Name; !slices.Contains(known, name) {
			t.Errorf("%s: say in this test what it does for a tab on another machine", name)
		}
	}

	// A file that is here too, under the same name.
	file := session(t, t.TempDir(), "a.jsonl")
	s := hostService(t, file)
	info, err := s.OpenTab("/srv", "", "", "", "box")
	if err != nil {
		t.Fatal(err)
	}
	call := func(name, id string) error {
		m := reflect.ValueOf(s).MethodByName(name)
		args := make([]reflect.Value, m.Type().NumIn())
		for i := range args {
			in := m.Type().In(i)
			switch {
			case i == 0:
				args[i] = reflect.ValueOf(id)
			case name == "OmpConfig" && i == 2:
				args[i] = reflect.ValueOf("project")
			case in.Kind() == reflect.String:
				args[i] = reflect.ValueOf(file)
			case in.Kind() == reflect.Slice:
				args[i] = reflect.MakeSlice(in, 1, 1)
			default:
				args[i] = reflect.Zero(in)
			}
		}
		out := m.Call(args)
		err, _ := out[len(out)-1].Interface().(error)
		return err
	}
	refused := errOnHost(s.tabs[info.ID]).Error()
	for _, name := range localOnly {
		if err := call(name, info.ID); err == nil || err.Error() != refused {
			t.Errorf("%s on a host: %v", name, err)
		}
		for _, id := range []string{"tab-gone", ""} {
			// "" is the settings, which belong to no tab.
			if id == "" && (name == "ModelRoles" || name == "SetModelRoles") {
				continue
			}
			if err := call(name, id); err == nil || !strings.HasSuffix(err.Error(), "is not open") {
				t.Errorf("%s of the tab %q: %v", name, id, err)
			}
		}
	}
	// Web links lead nowhere on either machine's disk; a file: one does.
	if err := s.OpenURL("file://" + file); err == nil {
		t.Error("a file: address opened as a page")
	}
	if err := s.OpenExport(file, false); err == nil {
		t.Error("a file nobody exported opened as a page")
	}
	// Its tree comes from its omp.
	if got, err := s.Entries(info.ID, ""); err != nil || len(got.Entries) != 1 || got.Entries[0].Text != "hi" || got.LeafID != "e1" {
		t.Errorf("entries: %+v, %v", got, err)
	}
	if got, err := s.ApprovalMode(info.ID); err != nil || got.Error != refused || got.Profile != "" {
		t.Errorf("approval mode: %+v, %v", got, err)
	}
}
