package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
)

// savedTabsVersion is the format of tabs.json; another one reads as no tabs.
const savedTabsVersion = 1

// SavedTab is a tab as pipa reopens it at the next start.
type SavedTab struct {
	Cwd     string `json:"cwd"`
	Profile string `json:"profile"`
	// Session is the conversation's file, "" for a tab nothing was sent in:
	// it comes back as a new conversation in Cwd.
	Session string `json:"session,omitempty"`
	// Title is what the sidebar shows until the tab starts.
	Title string `json:"title,omitempty"`
	// Approval is the tab's own approval mode, "" for its profile's.
	Approval string `json:"approval,omitempty"`
	// Panel is the side panel the tab shows: subagents, changes, btw or "".
	Panel string `json:"panel,omitempty"`
}

// SavedTabs is the tabs open in the window, in order, and the one on show.
type SavedTabs struct {
	Version int        `json:"version"`
	Tabs    []SavedTab `json:"tabs"`
	// Active is the index of the tab on show, -1 for none.
	Active int `json:"active"`
}

// RestoredTabs is what comes back at a start: the tabs to reopen and the ones
// left out, whose folder, conversation or profile is gone.
type RestoredTabs struct {
	Tabs    []SavedTab   `json:"tabs"`
	Active  int          `json:"active"`
	Dropped []DroppedTab `json:"dropped"`
}

// DroppedTab is a saved tab that cannot open, and why: its folder, session
// or profile is gone.
type DroppedTab struct {
	SavedTab
	// Reason is folder, session or profile.
	Reason string `json:"reason"`
}

// tabsFile keeps the open tabs; one SaveTabs writes at a time.
type tabsFile struct {
	mu   sync.Mutex
	path string
}

// SaveTabs records the open tabs, for the next start to reopen them. The UI
// calls it after each change.
func (s *OmpService) SaveTabs(t SavedTabs) error {
	t.Version = savedTabsVersion
	return s.tabsFile.save(t)
}

// RestoreTabs reads the tabs open when pipa last ran, when reopening them is
// on: those whose folder, conversation and profile still exist, and the rest.
func (s *OmpService) RestoreTabs() RestoredTabs {
	if !s.ReopenTabs() {
		return RestoredTabs{Active: -1}
	}
	return restore(s.tabsFile.load(), exists, agent.Profiles())
}

// ReopenTabs tells whether the tabs open at the last exit reopen at a start.
func (s *OmpService) ReopenTabs() bool {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	return s.state.ReopenTabs == nil || *s.state.ReopenTabs
}

// SetReopenTabs turns reopening the last tabs at a start on or off.
func (s *OmpService) SetReopenTabs(on bool) {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	s.state.ReopenTabs = &on
	s.state.save()
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

// restore keeps the saved tabs that can open: a gone folder, conversation or
// profile leaves a tab out. Active follows its tab, or the nearest one kept.
func restore(saved SavedTabs, exists func(string) bool, profiles []agent.Profile) RestoredTabs {
	out := RestoredTabs{Tabs: []SavedTab{}, Dropped: []DroppedTab{}, Active: -1}
	for i, t := range saved.Tabs {
		reason := ""
		switch {
		case t.Cwd == "" || !exists(t.Cwd):
			reason = "folder"
		case t.Session != "" && !exists(t.Session):
			reason = "session"
		case !slices.ContainsFunc(profiles, func(p agent.Profile) bool { return p.Name == t.Profile }):
			reason = "profile"
		}
		if reason != "" {
			out.Dropped = append(out.Dropped, DroppedTab{SavedTab: t, Reason: reason})
			continue
		}
		if t.Approval != "" && !agent.ValidApprovalMode(t.Approval) {
			t.Approval = ""
		}
		if i <= saved.Active || out.Active < 0 {
			out.Active = len(out.Tabs)
		}
		out.Tabs = append(out.Tabs, t)
	}
	return out
}

// load reads the saved tabs; a missing, unreadable or older file has none.
func (f *tabsFile) load() SavedTabs {
	none := SavedTabs{Version: savedTabsVersion, Active: -1}
	if f.path == "" {
		return none
	}
	b, err := os.ReadFile(f.path)
	if err != nil {
		return none
	}
	var t SavedTabs
	if json.Unmarshal(b, &t) != nil || t.Version != savedTabsVersion {
		return none
	}
	return t
}

// save writes the tabs through a temporary file renamed over the old one:
// a crash in the middle leaves the previous list whole.
func (f *tabsFile) save(t SavedTabs) error {
	if f.path == "" {
		return errors.New("no folder for pipa's settings")
	}
	b, err := json.MarshalIndent(t, "", "  ")
	if err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(f.path), 0o755); err != nil {
		return err
	}
	tmp := f.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, f.path)
}
