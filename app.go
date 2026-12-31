package main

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
	"sync/atomic"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/fileindex"
	"github.com/felipebz/pipa/internal/gateway"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// FrameBatch carries omp frames for one tab, in order.
type FrameBatch struct {
	Tab    string            `json:"tab"`
	Frames []json.RawMessage `json:"frames"`
}

// TabClosed reports that a tab's omp process stopped and could not be
// restarted. The tab stays open: RestartTab tries again.
type TabClosed struct {
	Tab    string `json:"tab"`
	Reason string `json:"reason"`
}

// TabRestarting reports that omp stopped and restart attempt Attempt of Max
// is coming. Reason says how omp ended, with the end of its stderr; it is
// empty for a restart RestartTab asked for.
type TabRestarting struct {
	Tab     string `json:"tab"`
	Attempt int    `json:"attempt"`
	Max     int    `json:"max"`
	Reason  string `json:"reason"`
}

// TabRestarted reports a new omp process for the tab, on its old session or,
// when that one had not been saved yet, on a new one (NewSession).
type TabRestarted struct {
	Tab        string          `json:"tab"`
	State      json.RawMessage `json:"state"`
	NewSession bool            `json:"newSession"`
	// PlanLost says why plan mode, on in the omp before, is now off; "" when it is not lost.
	PlanLost string `json:"planLost"`
	// MoveLost is as in TabInfo, after ContinueTab.
	MoveLost string `json:"moveLost"`
}

// TabWoke reports a new omp on the session of a tab that slept, as TabRestarted
// does; Changed: the conversation is not what it was as the tab fell asleep.
type TabWoke struct {
	Tab        string          `json:"tab"`
	State      json.RawMessage `json:"state"`
	Changed    bool            `json:"changed"`
	NewSession bool            `json:"newSession"`
	PlanLost   string          `json:"planLost"`
}

// TabInfo describes a freshly opened tab.
type TabInfo struct {
	ID string `json:"id"`
	// Host is the machine the tab's omp runs on, "" for this one: Cwd and the
	// paths in State are then paths there.
	Host string `json:"host"`
	// Accounts are those of a tab on another machine (lend.go).
	Accounts string `json:"accounts"`
	Cwd      string `json:"cwd"`
	// Profile is the omp profile the tab runs, "" for the default.
	Profile string          `json:"profile"`
	State   json.RawMessage `json:"state"`
	// PlanLost is as in TabRestarted, for a conversation left in plan mode.
	PlanLost string `json:"planLost"`
	// MoveLost says why the file of a conversation continued in another folder
	// (ContinueSession) stayed among those of the one before; "" when it did not.
	MoveLost string `json:"moveLost"`
}

// OmpService is the bridge between the UI and the omp processes.
type OmpService struct {
	mu   sync.Mutex
	tabs map[string]*agent.Tab
	// indexes holds each tab's folder listings for @ mentions: its own, then those added to the conversation.
	indexes map[string][]*fileindex.Index
	// entryLogs holds what each tab has read of its session file (entries.go).
	entryLogs map[string]*entryLog
	// nested holds the repositories found under each tab's folder (changes.go).
	nested nestedRepos
	// ending holds the tabs being closed, each until its omp has ended.
	ending map[*agent.Tab]chan struct{}
	nextID atomic.Uint64
	state  *persisted
	// tabsFile keeps the open tabs for the next start (tabs.go).
	tabsFile tabsFile
	closing  closeGate
	// win and notes show attention outside the window (attention.go).
	win   *application.WebviewWindow
	notes notifier
	// sessions lists the saved conversations (watch.go); search is the
	// search in them in progress (search.go).
	sessions *agent.SessionIndex
	search   searchRun
	// families says which folders are checkouts of one repository (family.go).
	families families
	stop     context.CancelFunc
	// overlay is the omp config overlay every tab runs with (overlay.go), "" without one.
	overlay string
	// accountsRun logs profiles in and out of providers (accounts.go).
	accountsRun accountsRun
	// loginTerm is the login dialog's `omp login` (loginterm.go).
	loginTerm loginTerm
	// updates checks for and installs omp's updates (update.go).
	updates ompUpdates
	// pipaCheck is held by a check for a new pipa (pipaupdate.go).
	pipaCheck sync.Mutex
	// launches holds the folders of the command lines (instance.go).
	launches launches
	// exports are the pages ExportSession wrote (exportsession.go).
	exports map[string]bool
	// ssh is the program that reaches other machines, for the tests; "" for the system's.
	ssh string
	// sshQuestions holds what the ssh of a tab being opened asks (sshask.go).
	sshQuestions sshQuestions
	// hostChoices holds the conversations of a host the user is choosing from (hostfolder.go).
	hostChoices hostChoices
	// gateways lend the models of this machine's accounts to the hosts, and
	// leases are the tabs that use them (lend.go).
	gateways gateway.Service
	leases   map[string]*gateway.Lease
	// cancelOpen ends the OpenTab in progress, if any (CancelOpen).
	cancelOpen context.CancelFunc
	// clock runs what is scheduled in the conversations (schedules.go).
	clock scheduleClock
}

func NewOmpService() *OmpService {
	s := &OmpService{
		tabs:      map[string]*agent.Tab{},
		indexes:   map[string][]*fileindex.Index{},
		entryLogs: map[string]*entryLog{},
		state:     loadPersisted(),
		sessions:  agent.NewSessionIndex(),
		overlay:   writeOverlay(),
		clock:     scheduleClock{poke: make(chan struct{}, 1)},
	}
	if s.state.path != "" {
		s.tabsFile.path = filepath.Join(filepath.Dir(s.state.path), "tabs.json")
	}
	s.gateways.Executable, s.gateways.Changed = s.ompExecutable, s.gatewayChanged
	s.launches.shown = make(chan struct{})
	if dir, err := os.Getwd(); err == nil {
		s.launches.add(foldersIn(os.Args[1:], dir))
	}
	s.sessions.Load(sessionsCache())
	return s
}

// ServiceStartup watches the session folders, telling the UI when the list
// changes.
func (s *OmpService) ServiceStartup(context.Context, application.ServiceOptions) error {
	ctx, stop := context.WithCancel(context.Background())
	s.stop = stop
	go s.watchSessions(ctx)
	go s.runClock(ctx)
	return nil
}

func (s *OmpService) ServiceShutdown() error {
	if s.stop != nil {
		s.stop()
	}
	s.CloseAccounts()
	_ = s.sessions.Save(sessionsCache())
	s.mu.Lock()
	tabs := make([]*agent.Tab, 0, len(s.tabs))
	for _, t := range s.tabs {
		tabs = append(tabs, t)
	}
	s.tabs = map[string]*agent.Tab{}
	s.mu.Unlock()
	var wg sync.WaitGroup
	for _, t := range tabs {
		wg.Go(t.Close)
	}
	wg.Wait()
	// After the tabs, which use them; the leases end with them.
	s.gateways.Close()
	return nil
}

// PickFolder asks for a project folder. title is the dialog title, in the
// UI language.
func (s *OmpService) PickFolder(title string) (string, error) {
	return application.Get().Dialog.OpenFile().
		SetTitle(title).
		CanChooseDirectories(true).
		CanChooseFiles(false).
		PromptForSingleSelection()
}

// Profiles lists the omp profiles: the default one ("") first.
func (s *OmpService) Profiles() []agent.Profile {
	return agent.Profiles()
}

// OpenTab starts omp in cwd with profile ("" for the default). With
// sessionFile it resumes that session, in the profile that saved it.
// approval is the tab's own approval mode, "" for its profile's. host is the
// machine it runs on, "" for this one: cwd and sessionFile are then paths
// there, which are not looked at here; cwd may be one from the home ("~/src").
// accounts are those it uses there (lend.go), "" for that machine's. anyway
// opens a conversation there even if the omp before may go on with it (ReconnectTab).
func (s *OmpService) OpenTab(cwd, sessionFile, profile, approval, host, accounts string, anyway bool) (TabInfo, error) {
	return s.openTab(tabRequest{cwd: cwd, sessionFile: sessionFile, profile: profile, approval: approval, host: host, accounts: accounts, anyway: anyway})
}

// ContinueSession opens a conversation of this machine whose folder is gone in
// dir, another one: omp takes its file to where it keeps those of dir.
func (s *OmpService) ContinueSession(dir, sessionFile, profile, approval string) (TabInfo, error) {
	return s.openTab(tabRequest{cwd: dir, sessionFile: sessionFile, profile: profile, approval: approval, relocate: sessionFile != ""})
}

// tabRequest is what a tab is asked to open on, as OpenTab takes it; with
// choose the user says which conversation of the host's folder (OpenHostFolder).
type tabRequest struct {
	cwd, sessionFile, profile, approval, host, accounts string
	anyway, choose, relocate                            bool
}

func (s *OmpService) openTab(r tabRequest) (TabInfo, error) {
	cwd, sessionFile, profile, approval, host, accounts := r.cwd, r.sessionFile, r.profile, r.approval, r.host, r.accounts
	if cwd == "" {
		return TabInfo{}, errors.New("no folder given")
	}
	exe, sessionProfile, err := s.checkOpen(host, cwd, sessionFile)
	if err != nil {
		return TabInfo{}, err
	}
	if sessionProfile != nil {
		profile = sessionProfile.Name
	}
	if profile != "" && !agent.ValidProfile(profile) {
		return TabInfo{}, fmt.Errorf("invalid omp profile: %q", profile)
	}
	if approval != "" && !agent.ValidApprovalMode(approval) {
		return TabInfo{}, fmt.Errorf("unknown approval mode %q", approval)
	}
	if !validAccounts(host, accounts) {
		return TabInfo{}, fmt.Errorf("unknown accounts %q", accounts)
	}
	// A conversation reopened without a mode of its own gets the one chosen for it before.
	if approval == "" {
		approval = s.state.sessionApproval(onHost(host, sessionFile))
	}
	id := fmt.Sprintf("tab-%d", s.nextID.Add(1))
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if host != "" {
		// Only a connection is given up; a tab here may start beside it.
		s.mu.Lock()
		s.cancelOpen = cancel
		s.mu.Unlock()
	}
	if host == "" && sessionFile != "" {
		s.waitEnding(ctx, sessionFile)
	}
	var lend *agent.Gateway
	var choose func(context.Context, agent.HostSessions) (agent.HostPick, error)
	if r.choose {
		choose = s.chooseOn(host)
		// The conversations there show without waiting for the gateway here.
		lend, err = s.lendLater(ctx, id, host, accounts)
	} else {
		lend, err = s.lend(ctx, id, host, accounts)
	}
	if err != nil {
		return TabInfo{}, err
	}
	// omp resumes the session as it starts, as `omp --resume` does: a goal it
	// was working on comes back paused, where switching a running process to
	// it would go on with it at once.
	tab, err := agent.Start(ctx, agent.Options{ID: id, Host: host, Cwd: cwd, Executable: exe, ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile, RecordDir: os.Getenv("PIPA_RECORD"), ConfigOverlay: s.overlay, Suggest: func() bool { return s.Preferences().SuggestConversations }, Notify: func() bool { return s.Preferences().Notify.Message }, Schedule: func() bool { return s.Preferences().ScheduleMessages }, SetSchedule: s.setSchedule, Resume: sessionFile, Relocate: r.relocate, ApprovalMode: approval, Ask: s.askSSH(host), Runs: runLog{s.state, host}, Left: s.leftRuns(host, sessionFile), Anyway: r.anyway, Choose: choose, Gateway: lend}, eventSink{s, host})
	if err != nil {
		cancel()
		if lend != nil {
			_, _ = lend.Ready()
		}
		s.endLease(id)
		return TabInfo{}, err
	}
	state, err := tab.Call(ctx, "get_state", nil)
	if err != nil {
		tab.Close()
		s.endLease(id)
		return TabInfo{}, err
	}
	if host != "" {
		s.state.setHostAccounts(host, accounts)
	}
	if r.choose {
		approval = tab.ApprovalMode()
	}
	// A chosen mode stays with the conversation (a fork's too, from the tab it came from).
	if approval != "" {
		s.state.setSessionApproval(onHost(host, tab.SessionFile()), approval)
	}
	s.mu.Lock()
	s.tabs[id] = tab
	if host != "" {
		s.cancelOpen = nil
	} else {
		s.indexes[id] = []*fileindex.Index{fileindex.New(tab.Cwd())}
	}
	s.mu.Unlock()
	s.state.addRecent(onHost(host, tab.Cwd()), tab.Profile)
	return TabInfo{ID: id, Host: host, Accounts: accounts, Cwd: tab.Cwd(), Profile: tab.Profile, State: trimState(state), PlanLost: tab.PlanLost, MoveLost: tab.MoveLost}, nil
}

// CancelOpen gives up the tab being opened: its OpenTab fails.
func (s *OmpService) CancelOpen() {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.cancelOpen != nil {
		s.cancelOpen()
	}
}

// SSHHosts lists the names of hosts in the user's ssh config, to suggest.
func (s *OmpService) SSHHosts() []string {
	return agent.SSHHosts()
}

// checkOpen checks what a tab is asked to open on, and returns the executable
// that runs its omp, ssh for a host's, and the profile that saved the session, nil when that is
// not known. Only this machine's folder and session are looked at.
func (s *OmpService) checkOpen(host, cwd, sessionFile string) (string, *agent.Profile, error) {
	if host != "" {
		if !agent.ValidHost(host) {
			return "", nil, fmt.Errorf("invalid host: %q", host)
		}
		if !agent.ValidHostDir(cwd) {
			return "", nil, fmt.Errorf("not a folder: %s", cwd)
		}
		if sessionFile != "" {
			if err := agent.CheckHostSession(sessionFile); err != nil {
				return "", nil, err
			}
		}
		if s.ssh != "" {
			return s.ssh, nil, nil
		}
		exe, err := agent.FindSSH()
		return exe, nil, err
	}
	if err := agent.CheckFolder(cwd); err != nil {
		return "", nil, err
	}
	if sessionFile == "" {
		return s.ompExecutable(), nil, nil
	}
	// It goes to omp's command line: a session of a profile, as listed,
	// never another of its options.
	if err := agent.CheckTopLevelSession(sessionFile); err != nil {
		return "", nil, err
	}
	if p, ok := agent.ProfileOf(sessionFile); ok {
		return s.ompExecutable(), &p, nil
	}
	return s.ompExecutable(), nil, nil
}

// CloseTab stops a tab's omp process.
func (s *OmpService) CloseTab(id string) {
	s.mu.Lock()
	tab := s.tabs[id]
	delete(s.tabs, id)
	delete(s.indexes, id)
	delete(s.entryLogs, id)
	ended := make(chan struct{})
	if tab != nil {
		if s.ending == nil {
			s.ending = map[*agent.Tab]chan struct{}{}
		}
		s.ending[tab] = ended
	}
	s.mu.Unlock()
	s.nested.forget(id)
	if tab != nil {
		tab.Close()
		s.mu.Lock()
		delete(s.ending, tab)
		s.mu.Unlock()
		close(ended)
	}
	s.endLease(id)
}

// waitEnding waits for the tabs being closed on conversations kept with file:
// their omp still has its own, and another opening it, or the one it is a copy
// of, would go on in a copy.
func (s *OmpService) waitEnding(ctx context.Context, file string) {
	var wait []chan struct{}
	s.mu.Lock()
	for tab, ended := range s.ending {
		if tab.Host == "" && filepath.Dir(tab.SessionFile()) == filepath.Dir(file) {
			wait = append(wait, ended)
		}
	}
	s.mu.Unlock()
	for _, ended := range wait {
		select {
		case <-ended:
		case <-ctx.Done():
			return
		}
	}
}

// IndexDirs lists the folders added to a tab's conversation for @ mentions,
// beside the tab's own, and forgets those no longer among them. A folder on
// another machine is not listed: that would reach the host.
func (s *OmpService) IndexDirs(id string, dirs []string) error {
	if _, err := s.localTab(id); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	old := s.indexes[id]
	if len(old) == 0 {
		return nil
	}
	next := old[:1:1]
	for _, dir := range dirs {
		if !filepath.IsAbs(dir) || networkPath(dir, dir) {
			continue
		}
		if i := slices.IndexFunc(old[1:], func(ix *fileindex.Index) bool { return ix.Root() == dir }); i >= 0 {
			next = append(next, old[1+i])
		} else {
			next = append(next, fileindex.New(dir))
		}
	}
	s.indexes[id] = next
	return nil
}

// MentionCandidates lists the files and folders of a tab's folder that match
// query, best first, for @ mentions: paths relative to the folder, with
// forward slashes; and those of the folders added to the conversation, each
// with its folder as Root.
func (s *OmpService) MentionCandidates(id, query string) ([]fileindex.Match, error) {
	if _, err := s.localTab(id); err != nil {
		return nil, err
	}
	s.mu.Lock()
	indexes := s.indexes[id]
	s.mu.Unlock()
	if len(indexes) == 0 {
		return nil, fmt.Errorf("no tab %s", id)
	}
	return fileindex.Search(indexes, query, 50), nil
}

// RestartTab starts omp again in a tab whose process stopped for good.
func (s *OmpService) RestartTab(id string) error {
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	return tab.Restart()
}

// ContinueTab starts omp again in a tab that stopped because its folder is
// gone, in dir: the conversation goes on there, and its file goes along.
func (s *OmpService) ContinueTab(id, dir string) error {
	tab, err := s.localTab(id)
	if err != nil {
		return err
	}
	if err := tab.ContinueIn(dir); err != nil {
		return err
	}
	s.state.addRecent(dir, tab.Profile)
	return nil
}

// ApprovalInfo is a tab's tool approval mode: its own when it has one, else
// its profile's.
type ApprovalInfo struct {
	// Profile is tools.approvalMode in the tab's profile, under its project's
	// config; "" when omp could not say, which Error then explains.
	Profile string `json:"profile"`
	// Own is the mode the tab runs with over Profile, "" for none.
	Own string `json:"own"`
	// Error is why Profile could not be read, "" when it was: the mode of a
	// tab without one of its own is then unknown, not the one read before.
	Error string `json:"error"`
}

// ApprovalMode reads a tab's approval mode from omp's config.
func (s *OmpService) ApprovalMode(id string) (ApprovalInfo, error) {
	tab, err := s.tab(id)
	if err != nil {
		return ApprovalInfo{}, err
	}
	return approvalInfo(tab), nil
}

// approvalInfo reads tab's mode; an omp that cannot say leaves Profile "",
// with why in Error.
func approvalInfo(tab *agent.Tab) ApprovalInfo {
	info := ApprovalInfo{Own: tab.ApprovalMode()}
	mode, err := tab.ProfileApprovalMode(context.Background())
	if err != nil {
		info.Error = err.Error()
	}
	info.Profile = mode
	return info
}

// McpPairs is the env (a stdio server) or headers (http and sse) of server
// name in the mcp.json of scope "user" or "project" for the tab, as the file has them.
func (s *OmpService) McpPairs(id, scope, name, field string) ([]agent.McpPair, error) {
	path, err := s.mcpConfigPath(id, scope)
	if err != nil {
		return nil, err
	}
	return agent.ReadMcpPairs(path, name, field)
}

// SetMcpPairs writes them: see agent.WriteMcpPairs. omp reads the file when it starts.
func (s *OmpService) SetMcpPairs(id, scope, name, field string, pairs []agent.McpPair, merge bool) error {
	path, err := s.mcpConfigPath(id, scope)
	if err != nil {
		return err
	}
	return agent.WriteMcpPairs(path, name, field, pairs, merge)
}

// McpOAuth is the oauth block of an http or sse server, as its mcp.json has it.
func (s *OmpService) McpOAuth(id, scope, name string) (agent.McpOAuth, error) {
	path, err := s.mcpConfigPath(id, scope)
	if err != nil {
		return agent.McpOAuth{}, err
	}
	return agent.ReadMcpOAuth(path, name)
}

// SetMcpOAuth writes it: see agent.WriteMcpOAuth.
func (s *OmpService) SetMcpOAuth(id, scope, name string, oauth agent.McpOAuth) error {
	path, err := s.mcpConfigPath(id, scope)
	if err != nil {
		return err
	}
	return agent.WriteMcpOAuth(path, name, oauth)
}

func (s *OmpService) mcpConfigPath(id, scope string) (string, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	return tab.McpConfigPath(ctx, scope)
}

// Plugins is what omp plugin list --json prints for the tab: see agent.Tab.Plugins.
func (s *OmpService) Plugins(id string) (string, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return "", err
	}
	return tab.Plugins(context.Background())
}

// SleepTab ends the omp of a tab nothing goes on in, to give its memory back,
// and says whether it did (agent.Tab.Sleep). WakeTab starts it again.
func (s *OmpService) SleepTab(id string) (bool, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return false, err
	}
	why, err := tab.Sleep(context.Background())
	return err == nil && why == "", err
}

// WakeTab starts the omp of a tab that sleeps again, for the user is back in it.
func (s *OmpService) WakeTab(id string) error {
	tab, err := s.localTab(id)
	if err != nil {
		return err
	}
	return tab.Wake(context.Background())
}

// SetTabApprovalMode starts omp again on the tab's session with mode as its
// own approval mode, or with its profile's for "".
func (s *OmpService) SetTabApprovalMode(id, mode string) error {
	if mode != "" && !agent.ValidApprovalMode(mode) {
		return fmt.Errorf("unknown approval mode %q", mode)
	}
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	file := tab.SessionFile()
	if err := tab.SetApprovalMode(mode); err != nil {
		return err
	}
	s.state.setSessionApproval(onHost(tab.Host, file), mode)
	return nil
}

// SetProfileApprovalMode writes mode to the config of the tab's profile and
// reads the tab's mode back: a project config over the profile's keeps its
// own value.
func (s *OmpService) SetProfileApprovalMode(id, mode string) (ApprovalInfo, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return ApprovalInfo{}, err
	}
	if err := tab.SetProfileApprovalMode(context.Background(), mode); err != nil {
		return ApprovalInfo{}, err
	}
	return approvalInfo(tab), nil
}

// Call sends any RPC command to a tab and returns its response data.
func (s *OmpService) Call(id, command string, params map[string]any) (json.RawMessage, error) {
	tab, err := s.tab(id)
	if err != nil {
		return nil, err
	}
	var p any
	if params != nil {
		p = params
	}
	data, err := tab.Call(context.Background(), command, p)
	if err != nil {
		return nil, err
	}
	switch command {
	case "get_state":
		data = trimState(data)
	case "get_subagent_messages":
		data = agent.SlimMessages(data)
	}
	if len(data) == 0 {
		return json.RawMessage("null"), nil
	}
	return data, nil
}

// ForkTab copies a tab's conversation, up to the entry with the id entry, into
// a new session file for another tab; the tab goes on where it was, at leaf.
func (s *OmpService) ForkTab(id, entry, leaf string) (agent.Fork, error) {
	tab, err := s.tab(id)
	if err != nil {
		return agent.Fork{}, err
	}
	return tab.Fork(context.Background(), entry, leaf)
}

// Messages returns the active session's transcript.
func (s *OmpService) Messages(id string) (json.RawMessage, error) {
	tab, err := s.tab(id)
	if err != nil {
		return nil, err
	}
	msgs, err := tab.Messages(context.Background())
	if err != nil {
		return nil, err
	}
	return json.Marshal(msgs)
}

// SubagentTranscript returns the messages of subagent sub of the saved
// session in sessionFile, the one tab id has open, in the shape of
// get_messages. It serves subagents of a reopened conversation, which the
// tab's omp process never ran.
func (s *OmpService) SubagentTranscript(id, sessionFile, sub string) (json.RawMessage, error) {
	if _, err := s.localTab(id); err != nil {
		return nil, err
	}
	msgs, err := agent.SubagentMessages(sessionFile, sub)
	if err != nil {
		return nil, err
	}
	return json.Marshal(msgs)
}

// SavedSubagents says what the transcripts of the saved session in
// sessionFile, the one tab id has open, tell of its subagents ids and of the
// workers of its workpools named pools.
func (s *OmpService) SavedSubagents(id, sessionFile string, ids, pools []string) ([]agent.SavedSubagent, error) {
	if _, err := s.localTab(id); err != nil {
		return nil, err
	}
	return agent.SavedSubagents(sessionFile, ids, pools)
}

// Respond answers an extension UI request.
func (s *OmpService) Respond(id string, response map[string]any) error {
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	return tab.Respond(response)
}

// OpenURL opens a link in the system browser.
func (s *OmpService) OpenURL(url string) error {
	if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") {
		return errors.New("only http(s) links can be opened")
	}
	return openURL(url)
}

// localTab is tab id when what it names is on this machine. It is the one
// place that keeps a tab on another machine off this disk: a path of it may
// exist here too, and be something else. Every method the UI calls for a tab
// that reads, writes, opens or runs anything here goes through it; the tests
// hold each of them to that (TestEveryMethodIsSafeOnAHost).
func (s *OmpService) localTab(id string) (*agent.Tab, error) {
	tab, err := s.tab(id)
	if err == nil && tab.Host != "" {
		return nil, errOnHost(tab)
	}
	return tab, err
}

func errOnHost(tab *agent.Tab) error {
	return fmt.Errorf("not available in a conversation on another machine (%s)", tab.Host)
}

func (s *OmpService) tab(id string) (*agent.Tab, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tab := s.tabs[id]
	if tab == nil {
		return nil, fmt.Errorf("tab %s is not open", id)
	}
	return tab, nil
}

// eventSink forwards tab output to the UI as Wails events. It is a separate
// type so these methods are not exposed as bindings.
type eventSink struct {
	s *OmpService
	// host is the machine the tab's omp runs on, "" for this one.
	host string
}

func (e eventSink) Frames(tabID string, frames []json.RawMessage) {
	e.emit("omp:frames", FrameBatch{Tab: tabID, Frames: frames})
}

func (e eventSink) Restarting(tabID string, attempt, max int, reason string) {
	e.emit("omp:restarting", TabRestarting{Tab: tabID, Attempt: attempt, Max: max, Reason: reason})
}

func (e eventSink) Restarted(tabID string, state json.RawMessage, newSession bool, planLost, moveLost string) {
	e.emit("omp:restarted", TabRestarted{Tab: tabID, State: trimState(state), NewSession: newSession, PlanLost: planLost, MoveLost: moveLost})
}

func (e eventSink) Slept(tabID string) {
	e.emit("omp:slept", tabID)
}

func (e eventSink) Woke(tabID string, state json.RawMessage, changed, newSession bool, planLost string) {
	e.emit("omp:woke", TabWoke{Tab: tabID, State: trimState(state), Changed: changed, NewSession: newSession, PlanLost: planLost})
}

func (e eventSink) Closed(tabID string, reason string) {
	// A host's tab does not start again: what it was lent goes back.
	e.s.endLease(tabID)
	e.emit("omp:closed", TabClosed{Tab: tabID, Reason: reason})
}

// Moved has what this side keeps of the tab's folder be of the new one; the
// folders added to the conversation stay. The UI learns it from the frame that follows.
func (e eventSink) Moved(tabID, cwd string) {
	e.s.mu.Lock()
	if old := e.s.indexes[tabID]; len(old) > 0 {
		next := []*fileindex.Index{fileindex.New(cwd)}
		for _, ix := range old[1:] {
			if ix.Root() != cwd {
				next = append(next, ix)
			}
		}
		e.s.indexes[tabID] = next
	}
	e.s.mu.Unlock()
	e.s.nested.clear(tabID)
}

func (e eventSink) SessionMoved(_, from, to string) {
	e.s.state.moveSessionApproval(onHost(e.host, from), onHost(e.host, to))
	if e.host == "" {
		e.s.moveSchedule(from, to)
	}
}

// emit does nothing without an app, as in the tests.
func (eventSink) emit(name string, data any) {
	if app := application.Get(); app != nil {
		app.Event.Emit(name, data)
	}
}

// trimState drops the system prompt and tool dump, which are large and unused.
func trimState(raw json.RawMessage) json.RawMessage {
	var m map[string]json.RawMessage
	if json.Unmarshal(raw, &m) != nil {
		return raw
	}
	delete(m, "systemPrompt")
	delete(m, "dumpTools")
	out, err := json.Marshal(m)
	if err != nil {
		return raw
	}
	return out
}
