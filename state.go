package main

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/private"
)

// persisted is the small amount of state kept between runs.
type persisted struct {
	mu   sync.Mutex
	path string
	// Recent are the folders last opened; one on another machine is named as onHost says.
	Recent []string `json:"recent"`
	// Profiles maps a folder, named as in Recent, to the named profile last used there.
	Profiles map[string]string `json:"profiles,omitempty"`
	// Notify is nil until the notification settings are first changed.
	Notify *savedNotify `json:"notify,omitempty"`
	// Window is nil until the window is first closed.
	Window *windowSize `json:"window,omitempty"`
	// ReopenTabs is nil until the option is first changed: on by default.
	ReopenTabs *bool `json:"reopenTabs,omitempty"`
	// Editor is nil until an editor is chosen: the first one found in PATH.
	Editor *EditorChoice `json:"editor,omitempty"`
	// OmpUpdate is the last omp update check (update.go), nil before the first.
	OmpUpdate *agent.UpdateCheck `json:"ompUpdate,omitempty"`
	// PipaUpdate is what the checks for a new pipa found (pipaupdate.go), nil before the first.
	PipaUpdate *pipaUpdate `json:"pipaUpdate,omitempty"`
	// CheckUpdates is nil until the option is first changed: on by default.
	CheckUpdates *bool `json:"checkUpdates,omitempty"`
	// SleepAfter is in minutes, nil until first changed: 30.
	SleepAfter *int `json:"sleepAfter,omitempty"`
	// SuggestConversations is nil until the option is first changed: on by default.
	SuggestConversations *bool `json:"suggestConversations,omitempty"`
	// ScheduleMessages is nil until the option is first changed: on by default.
	ScheduleMessages *bool `json:"scheduleMessages,omitempty"`
	// Schedules maps a session file, as SessionApprovals does, to what runs in it later (schedules.go).
	Schedules map[string]*savedSchedule `json:"schedules,omitempty"`
	// OmpPath is the omp executable located in pipa, "" to look for one.
	OmpPath string `json:"ompPath,omitempty"`
	// UIScale and CodeScale are percents, 0 until first changed: 100.
	UIScale   int `json:"uiScale,omitempty"`
	CodeScale int `json:"codeScale,omitempty"`
	// SessionApprovals maps a session file, named as in Recent, to the approval mode chosen in its
	// tab (approvals.go); a session that follows its profile's has none.
	SessionApprovals map[string]string `json:"sessionApprovals,omitempty"`
	// HostAccounts maps a host to the accounts chosen for it last (lend.go); one that uses its own has none.
	HostAccounts map[string]string `json:"hostAccounts,omitempty"`
	// HostRuns are the omps that may be on a host still (runs.go).
	HostRuns []hostRun `json:"hostRuns,omitempty"`
	// TrustedRepos maps a repository's top folder to the commands of its own
	// config the user let git run there (changes.Repo.Commands, one per line);
	// a repository whose commands changed since is not trusted.
	TrustedRepos map[string]string `json:"trustedRepos,omitempty"`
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
	approvals, schedules := p.pruneSessionApprovals(), p.pruneSchedules()
	if approvals || schedules {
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
	_ = p.write()
}

// write is save for what must be on the disk before going on.
func (p *persisted) write() error {
	if p.path == "" {
		return errors.New("no folder for pipa's settings")
	}
	b, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	return private.WriteFile(p.path, b)
}

func (p *persisted) profile(dir string) string {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.Profiles[dir]
}

// recent are the folders last opened that still are there; those on another
// machine are not looked at.
func (p *persisted) recent() []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]string, 0, len(p.Recent))
	for _, d := range p.Recent {
		if host, _ := splitHost(d); host != "" {
			out = append(out, d)
		} else if st, err := os.Stat(d); err == nil && st.IsDir() {
			out = append(out, d)
		}
	}
	return out
}
