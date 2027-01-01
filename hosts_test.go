package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/fileindex"
)

// TestMain turns the test binary into an omp that answers every command when
// PIPA_FAKE_OMP is set, to its session: the omp of a tab. /move <dir> moves the
// session there and says so; one named empty.jsonl has no messages, and gets no
// session-move; with PIPA_FAKE_NO_MOVE it refuses.
func TestMain(m *testing.M) {
	if len(os.Args) > 1 && os.Getenv("PIPA_FAKE_HERE") != "" {
		fakeHere(os.Args[1])
		return
	}
	if answers := os.Getenv("PIPA_FAKE_FAMILY"); answers != "" && os.Getenv("PIPA_FAMILY") != "" {
		fakeFamily(answers)
		return
	}
	if session := os.Getenv("PIPA_FAKE_OMP"); session != "" {
		fakeOmp(session)
		os.Exit(0)
	}
	os.Exit(m.Run())
}

type fakeCommand struct{ ID, Type, Message string }

func fakeOmp(session string) {
	if len(os.Args) > 1 && os.Args[1] == "config" {
		fmt.Println(`{"value":"write"}`)
		return
	}
	fmt.Println(`{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}`)
	for in := bufio.NewScanner(os.Stdin); in.Scan(); {
		var cmd fakeCommand
		if json.Unmarshal(in.Bytes(), &cmd) != nil || !fakePrompt(cmd) {
			continue
		}
		session = fakeMove(session, cmd.Message)
		fmt.Printf(`{"type":"response","id":%q,"command":%q,"success":true,"data":{"sessionFile":%q,"sessionId":"s1","messageCount":1,"entries":[{"type":"message","id":"e1","message":{"role":"user","content":"hi"}}],"leafId":"e1"}}`+"\n", cmd.ID, cmd.Type, session)
	}
}

// fakePrompt adds a prompt to the file PIPA_FAKE_PROMPTS names, when it is set.
// One with "die now" ends this omp, and one with "refuse" is refused: false,
// for it is answered already.
func fakePrompt(cmd fakeCommand) bool {
	log := os.Getenv("PIPA_FAKE_PROMPTS")
	if log == "" || cmd.Type != "prompt" {
		return true
	}
	f, _ := os.OpenFile(log, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	fmt.Fprintf(f, "%q\n", cmd.Message)
	f.Close()
	if strings.Contains(cmd.Message, "die now") {
		os.Exit(1)
	}
	if strings.Contains(cmd.Message, "refuse") {
		fmt.Printf(`{"type":"response","id":%q,"command":"prompt","success":false,"error":"refused"}`+"\n", cmd.ID)
		return false
	}
	return true
}

// fakeMove does a /move, and returns where the session is after message.
func fakeMove(session, message string) string {
	to, ok := strings.CutPrefix(message, "/move ")
	if !ok {
		return session
	}
	if why := os.Getenv("PIPA_FAKE_NO_MOVE"); why != "" {
		fmt.Printf(`{"type":"command_output","text":%q}`+"\n", why)
		return session
	}
	file := filepath.Join(to, filepath.Base(session))
	_ = os.Rename(session, file)
	// As omp does: on Windows a folder a process works in cannot be deleted.
	_ = os.Chdir(to)
	if filepath.Base(file) != "empty.jsonl" {
		fmt.Printf(`{"type":"message_start","message":{"role":"custom","customType":"session-move","content":"moved","display":true,"timestamp":1,"details":{"fromCwd":"/","cwd":%q}}}`+"\n", to)
	}
	fmt.Printf(`{"type":"command_output","text":%q}`+"\n", "Moved to "+to+".")
	return file
}

// fakeHere is the omp of this machine, with an account of provider "a": its
// broker, its gateway, and the omp that answers /usage.
func fakeHere(command string) {
	switch command {
	case "models":
		fmt.Print(`{"models":[{"provider":"a","id":"one"}]}`)
		return
	case "--mode":
		fmt.Println(`{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}`)
		for in := bufio.NewScanner(os.Stdin); in.Scan(); {
			var cmd struct{ ID string }
			_ = json.Unmarshal(in.Bytes(), &cmd)
			fmt.Printf(`{"type":"command_output","text":"used of %s"}`+"\n", os.Getenv("OMP_PROFILE"))
			fmt.Printf(`{"type":"response","id":%q,"command":"prompt","success":true,"data":{"agentInvoked":false}}`+"\n", cmd.ID)
		}
		return
	}
	addr := "127.0.0.1:0"
	for _, a := range os.Args {
		if bind, ok := strings.CutPrefix(a, "--bind="); ok {
			addr = bind
		}
	}
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		os.Exit(1)
	}
	if command == "auth-broker" {
		token := filepath.Join(os.Getenv("PIPA_FAKE_HERE"), "token")
		_ = os.WriteFile(token, []byte("t"), 0o600)
		fmt.Printf(`{"message":"auth-broker listening","url":"http://%s"}`+"\n", ln.Addr())
		fmt.Printf(`{"message":"auth-broker bearer token loaded","path":%q}`+"\n", token)
	} else {
		fmt.Printf("auth-gateway listening on http://%s\n", ln.Addr())
	}
	_ = http.Serve(ln, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, `{"data":[{"id":"a/one"}]}`) }))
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
		ssh:       fakeSSH(t, session),
	}
	t.Cleanup(func() {
		for id := range s.tabs {
			s.CloseTab(id)
		}
	})
	return s
}

// fakeSSH is an ssh to a machine that is this one, whose shell puts this test
// binary in the PATH as omp (TestMain).
func fakeSSH(t *testing.T, session string) string {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("the hosts' scripts need sh")
	}
	dir := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(exe, filepath.Join(dir, "omp")); err != nil {
		t.Fatal(err)
	}
	ssh := filepath.Join(dir, "ssh")
	body := fmt.Sprintf("#!/bin/sh\nfor c; do :; done\nexec env -i HOME='%s' PIPA_FAKE_OMP='%s' PATH='%s:/usr/bin:/bin' /bin/sh -c \"$c\"\n", dir, session, dir)
	if err := os.WriteFile(ssh, []byte(body), 0o755); err != nil {
		t.Fatal(err)
	}
	return ssh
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
	const session = "/nowhere/here/sessions/-app/a.jsonl"
	s := hostService(t, session)
	// The home there, as the host names it.
	cwd := filepath.Join(filepath.Dir(s.ssh), "it's $HOME")
	if err := os.Mkdir(cwd, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, err := s.OpenTab("~/it's $HOME", session, "", "", "", "", false); err == nil {
		t.Fatal("opened on this machine")
	}
	info, err := s.OpenTab("~/it's $HOME", session, "", "write", "box", "", false)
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
		if _, err := s.OpenTab(c.cwd, c.session, "", "", c.host, "", false); err == nil {
			t.Errorf("opened: %+v", c)
		}
	}
}

func TestOpenTabWithoutSSH(t *testing.T) {
	s := hostService(t, "/s/a.jsonl")
	s.ssh = ""
	t.Setenv("PATH", t.TempDir())
	if _, err := s.OpenTab("/", "", "", "", "box", "", false); err == nil || !strings.HasPrefix(err.Error(), "host(ssh): ") {
		t.Errorf("%v", err)
	}
}

func TestCancelOpen(t *testing.T) {
	s := hostService(t, "/s/a.jsonl")
	s.CancelOpen()
	if err := os.WriteFile(s.ssh, []byte("#!/bin/sh\nexec sleep 60\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	failed := make(chan error, 1)
	go func() {
		_, err := s.OpenTab("/", "", "", "", "box", "", false)
		failed <- err
	}()
	for {
		select {
		case err := <-failed:
			if err == nil || !strings.HasPrefix(err.Error(), "host(cancelled): ") {
				t.Errorf("%v", err)
			}
			return
		case <-time.After(20 * time.Millisecond):
			s.CancelOpen()
		}
	}
}

// The same path may name a conversation here and one there.
func TestAHostsConversationIsNotTheOneHere(t *testing.T) {
	file := session(t, t.TempDir(), "a.jsonl")
	s := hostService(t, file)
	if _, err := s.OpenTab("/", "", "", "", "box", "", false); err != nil {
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
		"SubagentTranscript", "SavedSubagents", "SessionTitle", "ExportTab", "IndexDirs", "MentionCandidates",
		"Changes", "GitRefs", "Worktree", "RemoveWorktree", "FileDiff", "CopyPatch", "RevertFile", "TrustRepo",
		"McpPairs", "SetMcpPairs", "McpOAuth", "SetMcpOAuth", "Plugins",
		"RunSchedule", "FollowSchedule", "ContinueTab", "SleepTab", "WakeTab", "SessionSplit", "SetProfileApprovalMode", "ModelRoles", "SetModelRoles", "OmpConfig",
		"AgentModels", "SetAgentModels", "ListAgents",
	}
	// These go through the tab's omp, or keep nothing but pipa's own state.
	anyTab = []string{
		"OpenTab", "OpenHostFolder", "CloseTab", "RestartTab", "ReconnectTab", "ReloadTab", "ForkTab", "Call", "Messages", "Entries", "OlderEntries", "EntryPage", "EntryText", "Respond",
		"ApprovalMode", "SetTabApprovalMode", "Notify", "Withdraw",
	}
	// These belong to the window: no tab, and no path a conversation names.
	// PickFiles and ReadFiles take files the user picked or copied here; the
	// session ones, the conversations listed here; OpenExport, pages made here.
	noTab = []string{
		"ServiceStartup", "ServiceShutdown", "Info", "LocateOmp", "ForgetOmp", "Preferences", "SetPreferences", "OpenConfigDir", "Editors",
		"PickFolder", "PickFiles", "ReadFiles", "StartupFolders", "RecentProjects", "FolderProfile", "Profiles", "SaveTabs", "RestoreTabs",
		"Sessions", "SessionFamily", "ContinueSession", "RenameSession", "SessionsTrashable", "DeleteSessions", "DiscardCopy", "SearchSessions", "CancelSearch", "ExportSession", "OpenExport",
		"OpenURL", "WindowFocused", "RequestAttention", "SetPending", "CloseSeen", "Quit",
		"LoginProviders", "LoginAccounts", "Login", "LoginRespond", "Logout", "CloseAccounts", "StartLogin", "SendLoginInput", "StopLogin",
		"CancelOpen", "SSHHosts", "AnswerSSH", "ChooseHostSession", "HostAccounts", "UsageHere", "MagicKeywords", "HideThinking", "SetHideThinking", "ThinkingTitles", "SetThinkingTitles", "Models", "SetOmpConfig", "ResetOmpConfig",
		"Schedules", "EndSchedule", "RunScheduleNow", "PauseSchedule", "ResumeSchedule", "CancelSchedule", "SessionHeld",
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
	info, err := s.OpenTab("/", "", "", "", "box", "", false)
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
			if id == "" && slices.Contains([]string{"ModelRoles", "SetModelRoles", "AgentModels", "SetAgentModels", "ListAgents"}, name) {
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
	// So does the whole text of one of its entries.
	if got, err := s.EntryText(info.ID, "e1", ""); err != nil || !slices.Equal(got, []string{"hi"}) {
		t.Errorf("entry: %q, %v", got, err)
	}
	if got, err := s.EntryText(info.ID, "gone", ""); err == nil {
		t.Errorf("an entry that is not there: %q", got)
	}
	if got, err := s.ApprovalMode(info.ID); err != nil || got != (ApprovalInfo{Profile: "write"}) {
		t.Errorf("approval mode: %+v, %v", got, err)
	}
}
