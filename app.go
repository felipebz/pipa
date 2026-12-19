package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/fileindex"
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
}

// TabInfo describes a freshly opened tab.
type TabInfo struct {
	ID  string `json:"id"`
	Cwd string `json:"cwd"`
	// Profile is the omp profile the tab runs, "" for the default.
	Profile string          `json:"profile"`
	State   json.RawMessage `json:"state"`
}

// RecentProject is a recently opened folder and the profile last used there.
type RecentProject struct {
	Dir     string `json:"dir"`
	Profile string `json:"profile"`
}

// AppInfo describes the environment the UI runs in.
type AppInfo struct {
	OmpVersion string `json:"ompVersion"`
	// OmpError is the system's error when omp did not answer, "" when it did.
	OmpError string `json:"ompError"`
	// OmpFrom says where OmpPath came from: "located" (chosen in pipa),
	// "env" (PIPA_OMP) or "path" (PATH or the usual install folders; OmpPath
	// is "omp" when none had it).
	OmpFrom  string `json:"ompFrom"`
	AgentDir string `json:"agentDir"`
	Home     string `json:"home"`
	Cwd      string `json:"cwd"`
	// Locale is the system language (LC_ALL, LC_MESSAGES or LANG), e.g.
	// pt_BR.UTF-8. The UI picks its language from it unless the user chose one.
	Locale string `json:"locale"`
	// Version is pipa's; OmpPath the omp executable tabs run; ConfigDir the
	// folder pipa keeps its state in.
	Version   string `json:"version"`
	OmpPath   string `json:"ompPath"`
	ConfigDir string `json:"configDir"`
}

// OmpService is the bridge between the UI and the omp processes.
type OmpService struct {
	mu   sync.Mutex
	tabs map[string]*agent.Tab
	// indexes holds each tab's folder listing for @ mentions.
	indexes map[string]*fileindex.Index
	nextID  atomic.Uint64
	state   *persisted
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
	stop     context.CancelFunc
	// overlay is the omp config overlay every tab runs with (overlay.go), "" without one.
	overlay string
	// accountsRun logs profiles in and out of providers (accounts.go).
	accountsRun accountsRun
	// updates checks for and installs omp's updates (update.go).
	updates ompUpdates
}

func NewOmpService() *OmpService {
	s := &OmpService{
		tabs:     map[string]*agent.Tab{},
		indexes:  map[string]*fileindex.Index{},
		state:    loadPersisted(),
		sessions: agent.NewSessionIndex(),
		overlay:  writeOverlay(),
	}
	if s.state.path != "" {
		s.tabsFile.path = filepath.Join(filepath.Dir(s.state.path), "tabs.json")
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
	return nil
}

// Info reports the omp version and useful paths.
func (s *OmpService) Info() AppInfo {
	home, _ := os.UserHomeDir()
	cwd, _ := os.Getwd()
	exe, from := s.omp()
	info := AppInfo{AgentDir: agent.AgentDir(""), Home: home, Cwd: cwd, Locale: systemLocale(), Version: version, OmpPath: exe, OmpFrom: from, ConfigDir: s.configDir()}
	if v, err := agent.OmpVersion(context.Background(), exe); err != nil {
		info.OmpError = err.Error()
	} else {
		info.OmpVersion = v
	}
	return info
}

// LocateOmp asks for the omp executable and, when it answers --version,
// keeps it in pipa's settings for every tab from then on. "" when the
// dialog was cancelled.
func (s *OmpService) LocateOmp(title string) (string, error) {
	exe, err := application.Get().Dialog.OpenFile().SetTitle(title).CanChooseFiles(true).CanChooseDirectories(false).PromptForSingleSelection()
	if err != nil || exe == "" {
		return "", err
	}
	if _, err := agent.OmpVersion(context.Background(), exe); err != nil {
		return "", fmt.Errorf("%s: %w", exe, err)
	}
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	s.state.OmpPath = exe
	s.state.save()
	return exe, nil
}

// StartupFolders returns the folders passed on the command line
// (`pipa ~/src/project`), so they open as tabs at launch.
func (s *OmpService) StartupFolders() []string {
	var out []string
	for _, arg := range os.Args[1:] {
		if strings.HasPrefix(arg, "-") {
			continue
		}
		abs, err := filepath.Abs(arg)
		if err != nil {
			continue
		}
		if st, err := os.Stat(abs); err == nil && st.IsDir() {
			out = append(out, abs)
		}
	}
	return out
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
// approval is the tab's own approval mode, "" for its profile's.
func (s *OmpService) OpenTab(cwd, sessionFile, profile, approval string) (TabInfo, error) {
	if cwd == "" {
		return TabInfo{}, errors.New("no folder given")
	}
	if st, err := os.Stat(cwd); err != nil || !st.IsDir() {
		return TabInfo{}, fmt.Errorf("not a folder: %s", cwd)
	}
	if sessionFile != "" {
		if p, ok := agent.ProfileOf(sessionFile); ok {
			profile = p.Name
		}
	}
	if profile != "" && !agent.ValidProfile(profile) {
		return TabInfo{}, fmt.Errorf("invalid omp profile: %q", profile)
	}
	if approval != "" && !agent.ValidApprovalMode(approval) {
		return TabInfo{}, fmt.Errorf("unknown approval mode %q", approval)
	}
	// A conversation reopened without a mode of its own gets the one chosen for it before.
	if approval == "" {
		approval = s.state.sessionApproval(sessionFile)
	}
	id := fmt.Sprintf("tab-%d", s.nextID.Add(1))
	ctx := context.Background()
	// omp resumes the session as it starts, as `omp --resume` does: a goal it
	// was working on comes back paused, where switching a running process to
	// it would go on with it at once.
	tab, err := agent.Start(ctx, agent.Options{ID: id, Cwd: cwd, Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile, RecordDir: os.Getenv("PIPA_RECORD"), ConfigOverlay: s.overlay, Resume: sessionFile, ApprovalMode: approval}, eventSink{s})
	if err != nil {
		return TabInfo{}, err
	}
	state, err := tab.Call(ctx, "get_state", nil)
	if err != nil {
		tab.Close()
		return TabInfo{}, err
	}
	// A chosen mode stays with the conversation (a fork's too, from the tab it came from).
	if approval != "" {
		s.state.setSessionApproval(tab.SessionFile(), approval)
	}
	s.mu.Lock()
	s.tabs[id] = tab
	s.indexes[id] = fileindex.New(cwd)
	s.mu.Unlock()
	s.state.addRecent(cwd, tab.Profile)
	return TabInfo{ID: id, Cwd: cwd, Profile: tab.Profile, State: trimState(state)}, nil
}

// CloseTab stops a tab's omp process.
func (s *OmpService) CloseTab(id string) {
	s.mu.Lock()
	tab := s.tabs[id]
	delete(s.tabs, id)
	delete(s.indexes, id)
	s.mu.Unlock()
	if tab != nil {
		tab.Close()
	}
}

// MentionCandidates lists the files and folders of a tab's folder that match
// query, best first, for @ mentions: paths relative to the folder, with
// forward slashes.
func (s *OmpService) MentionCandidates(id, query string) ([]fileindex.Entry, error) {
	s.mu.Lock()
	ix := s.indexes[id]
	s.mu.Unlock()
	if ix == nil {
		return nil, fmt.Errorf("no tab %s", id)
	}
	return ix.Search(query, 50), nil
}

// RestartTab starts omp again in a tab whose process stopped for good.
func (s *OmpService) RestartTab(id string) error {
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	return tab.Restart()
}

// ApprovalInfo is a tab's tool approval mode: its own when it has one, else
// its profile's.
type ApprovalInfo struct {
	// Profile is tools.approvalMode in the tab's profile, under its project's
	// config; "" when omp could not say (an omp without the setting).
	Profile string `json:"profile"`
	// Own is the mode the tab runs with over Profile, "" for none.
	Own string `json:"own"`
}

// ApprovalMode reads a tab's approval mode from omp's config.
func (s *OmpService) ApprovalMode(id string) (ApprovalInfo, error) {
	tab, err := s.tab(id)
	if err != nil {
		return ApprovalInfo{}, err
	}
	return approvalInfo(tab), nil
}

// approvalInfo reads tab's mode; an omp that cannot say leaves Profile "".
func approvalInfo(tab *agent.Tab) ApprovalInfo {
	info := ApprovalInfo{Own: tab.ApprovalMode()}
	if mode, err := tab.ProfileApprovalMode(context.Background()); err == nil {
		info.Profile = mode
	}
	return info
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
	s.state.setSessionApproval(file, mode)
	return nil
}

// SetProfileApprovalMode writes mode to the config of the tab's profile and
// reads the tab's mode back: a project config over the profile's keeps its
// own value.
func (s *OmpService) SetProfileApprovalMode(id, mode string) (ApprovalInfo, error) {
	tab, err := s.tab(id)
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
	if command == "get_state" {
		data = trimState(data)
	}
	if len(data) == 0 {
		return json.RawMessage("null"), nil
	}
	return data, nil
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

// SubagentTranscript returns the messages of subagent id of the saved
// session in sessionFile, in the shape of get_messages. It serves subagents
// of a reopened conversation, which the tab's omp process never ran.
func (s *OmpService) SubagentTranscript(sessionFile, id string) (json.RawMessage, error) {
	msgs, err := agent.SubagentMessages(sessionFile, id)
	if err != nil {
		return nil, err
	}
	return json.Marshal(msgs)
}

// Respond answers an extension UI request.
func (s *OmpService) Respond(id string, response map[string]any) error {
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	return tab.Respond(response)
}

// Sessions lists saved conversations, newest first.
func (s *OmpService) Sessions(limit int) []agent.SessionSummary {
	return s.sessions.List(limit)
}

// RenameSession gives a saved conversation a title and returns the title as
// omp stored it. A tab that has the conversation open renames it itself;
// otherwise a short-lived omp process does.
func (s *OmpService) RenameSession(file, title string) (string, error) {
	ctx := context.Background()
	if tab := s.tabWithSession(file); tab != nil {
		if _, err := tab.Call(ctx, "set_session_name", map[string]any{"name": title}); err != nil {
			return "", err
		}
		return strings.TrimSpace(title), nil
	}
	return agent.RenameSession(ctx, agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS"))}, file, title)
}

// DeleteSessions deletes saved conversations: each file with its artifacts.
// It deletes none when a tab has one of them open.
func (s *OmpService) DeleteSessions(files []string) error {
	for _, f := range files {
		if s.tabWithSession(f) != nil {
			return fmt.Errorf("the conversation is open in a tab: %s", f)
		}
	}
	var errs []error
	for _, f := range files {
		err := agent.DeleteSession(f)
		if err == nil {
			s.state.setSessionApproval(f, "")
		}
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

func (s *OmpService) tabWithSession(file string) *agent.Tab {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, tab := range s.tabs {
		if agent.SameFile(tab.SessionFile(), file) {
			return tab
		}
	}
	return nil
}

// RecentProjects lists recently opened folders that still exist, with the
// profile last used in each.
func (s *OmpService) RecentProjects() []RecentProject {
	dirs := s.state.recent()
	profiles := agent.Profiles()
	out := make([]RecentProject, len(dirs))
	for i, d := range dirs {
		out[i] = RecentProject{Dir: d, Profile: s.folderProfile(d, profiles)}
	}
	return out
}

// FolderProfile returns the profile last used in dir, "" for the default or
// when that profile is gone.
func (s *OmpService) FolderProfile(dir string) string {
	return s.folderProfile(dir, agent.Profiles())
}

func (s *OmpService) folderProfile(dir string, profiles []agent.Profile) string {
	name := s.state.profile(dir)
	if name != "" && slices.ContainsFunc(profiles, func(p agent.Profile) bool { return p.Name == name }) {
		return name
	}
	return ""
}

// OpenURL opens a link in the system browser.
func (s *OmpService) OpenURL(url string) error {
	if !strings.HasPrefix(url, "http://") && !strings.HasPrefix(url, "https://") {
		return errors.New("only http(s) links can be opened")
	}
	return application.Get().Browser.OpenURL(url)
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
type eventSink struct{ s *OmpService }

func (e eventSink) Frames(tabID string, frames []json.RawMessage) {
	application.Get().Event.Emit("omp:frames", FrameBatch{Tab: tabID, Frames: frames})
}

func (e eventSink) Restarting(tabID string, attempt, max int, reason string) {
	application.Get().Event.Emit("omp:restarting", TabRestarting{Tab: tabID, Attempt: attempt, Max: max, Reason: reason})
}

func (e eventSink) Restarted(tabID string, state json.RawMessage, newSession bool) {
	application.Get().Event.Emit("omp:restarted", TabRestarted{Tab: tabID, State: trimState(state), NewSession: newSession})
}

func (e eventSink) Closed(tabID string, reason string) {
	application.Get().Event.Emit("omp:closed", TabClosed{Tab: tabID, Reason: reason})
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

// omp is the omp executable tabs run and where it came from (AppInfo.OmpFrom):
// PIPA_OMP first, chosen for this run, then the one located in pipa, then PATH.
func (s *OmpService) omp() (exe, from string) {
	if exe := os.Getenv("PIPA_OMP"); exe != "" {
		return exe, "env"
	}
	s.state.mu.Lock()
	located := s.state.OmpPath
	s.state.mu.Unlock()
	if located != "" {
		return located, "located"
	}
	return ompInPath(), "path"
}

// ForgetOmp drops the omp located in pipa: PATH and the usual install
// folders are looked in again.
func (s *OmpService) ForgetOmp() {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	s.state.OmpPath = ""
	s.state.save()
}

func (s *OmpService) ompExecutable() string {
	exe, _ := s.omp()
	return exe
}

func ompInPath() string {
	if p, err := exec.LookPath("omp"); err == nil {
		return p
	}
	// GUI launchers often start with a minimal PATH.
	for _, p := range ompCandidates() {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return "omp"
}

func ompCandidates() []string {
	home, _ := os.UserHomeDir()
	if runtime.GOOS != "windows" {
		var out []string
		for _, dir := range []string{".bun/bin", ".local/bin", ".npm-global/bin", ".omp/bin"} {
			out = append(out, filepath.Join(home, dir, "omp"))
		}
		return out
	}
	var out []string
	// Locations used by omp's install.ps1, bun install -g and npm install -g.
	// npm also writes omp.ps1, which needs PowerShell to run.
	if dir := os.Getenv("PI_INSTALL_DIR"); dir != "" {
		out = append(out, filepath.Join(dir, "omp.exe"))
	}
	if dir := os.Getenv("LOCALAPPDATA"); dir != "" {
		out = append(out, filepath.Join(dir, "omp", "omp.exe"))
	}
	out = append(out, filepath.Join(home, ".bun", "bin", "omp.exe"))
	if dir := os.Getenv("APPDATA"); dir != "" {
		out = append(out, filepath.Join(dir, "npm", "omp.cmd"))
	}
	return out
}

// persisted is the small amount of state kept between runs.
type persisted struct {
	mu     sync.Mutex
	path   string
	Recent []string `json:"recent"`
	// Profiles maps a folder to the named profile last used there.
	Profiles map[string]string `json:"profiles,omitempty"`
	// Notify is nil until the notification settings are first changed.
	Notify *NotifySettings `json:"notify,omitempty"`
	// Window is nil until the window is first closed.
	Window *windowSize `json:"window,omitempty"`
	// ReopenTabs is nil until the option is first changed: on by default.
	ReopenTabs *bool `json:"reopenTabs,omitempty"`
	// Editor is nil until an editor is chosen: the first one found in PATH.
	Editor *EditorChoice `json:"editor,omitempty"`
	// OmpUpdate is the last omp update check (update.go), nil before the first.
	OmpUpdate *agent.UpdateCheck `json:"ompUpdate,omitempty"`
	// OmpPath is the omp executable located in pipa, "" to look for one.
	OmpPath string `json:"ompPath,omitempty"`
	// UIScale and CodeScale are percents, 0 until first changed: 100.
	UIScale   int `json:"uiScale,omitempty"`
	CodeScale int `json:"codeScale,omitempty"`
	// SessionApprovals maps a session file to the approval mode chosen in its
	// tab (approvals.go); a session that follows its profile's has none.
	SessionApprovals map[string]string `json:"sessionApprovals,omitempty"`
}

func loadPersisted() *persisted {
	dir, err := os.UserConfigDir()
	if err != nil {
		return &persisted{}
	}
	p := &persisted{path: filepath.Join(dir, "pipa", "state.json")}
	b, err := os.ReadFile(p.path)
	if errors.Is(err, fs.ErrNotExist) {
		// First run after the rename from omp-gui: carry the recent projects over.
		// The next addRecent writes them to the new path.
		b, err = os.ReadFile(filepath.Join(dir, "omp-gui", "state.json"))
	}
	if err == nil {
		_ = json.Unmarshal(b, p)
	}
	if p.pruneSessionApprovals() {
		p.save()
	}
	return p
}

func (p *persisted) addRecent(dir, profile string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.Recent = slices.DeleteFunc(p.Recent, func(d string) bool { return d == dir })
	p.Recent = append([]string{dir}, p.Recent...)
	if len(p.Recent) > 15 {
		p.Recent = p.Recent[:15]
	}
	if profile == "" {
		delete(p.Profiles, dir)
	} else {
		if p.Profiles == nil {
			p.Profiles = map[string]string{}
		}
		p.Profiles[dir] = profile
	}
	p.save()
}

// save writes the state; the caller holds mu.
func (p *persisted) save() {
	if p.path == "" {
		return
	}
	if b, err := json.MarshalIndent(p, "", "  "); err == nil {
		_ = os.MkdirAll(filepath.Dir(p.path), 0o755)
		_ = os.WriteFile(p.path, b, 0o644)
	}
}

func (p *persisted) profile(dir string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.Profiles[dir]
}

func (p *persisted) recent() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]string, 0, len(p.Recent))
	for _, d := range p.Recent {
		if st, err := os.Stat(d); err == nil && st.IsDir() {
			out = append(out, d)
		}
	}
	return out
}

// systemLocale returns the POSIX locale messages are shown in.
func systemLocale() string {
	for _, k := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if v := os.Getenv(k); v != "" {
			return v
		}
	}
	return ""
}
