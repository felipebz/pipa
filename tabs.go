package main

import (
	"encoding/json"
	"errors"
	"os"
	"slices"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/private"
)

// savedTabsVersion is the format of tabs.json; another one reads as no tabs.
const savedTabsVersion = 1

// SavedTab is a tab as pipa reopens it at the next start.
type SavedTab struct {
	// Host is the machine the tab runs on, "" for this one.
	Host string `json:"host,omitempty"`
	// Accounts are those the tab uses on another machine (lend.go), "" for that machine's.
	Accounts string `json:"accounts,omitempty"`
	Cwd      string `json:"cwd"`
	Profile  string `json:"profile"`
	// Session is the conversation's file, "" for a tab nothing was sent in:
	// it comes back as a new conversation in Cwd.
	Session string `json:"session,omitempty"`
	// Title is what the sidebar shows until the tab starts.
	Title string `json:"title,omitempty"`
	// Approval is the tab's own approval mode, "" for its profile's.
	Approval string `json:"approval,omitempty"`
	// Panel is the side panel the tab shows: subagents, changes, btw, pins or "".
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
	if !s.Preferences().ReopenTabs {
		return RestoredTabs{Active: -1}
	}
	// What only cannot be looked at now is kept: its tab says why as it opens.
	exists := func(path string) bool { return !agent.Missing(path) }
	return restore(s.tabsFile.load(), exists, agent.Profiles())
}

// restore keeps the saved tabs that can open: a gone folder, conversation or
// profile leaves a tab out. Those of a tab on another machine are there, not
// here: only opening it tells. Active follows its tab, or the nearest one kept.
func restore(saved SavedTabs, exists func(string) bool, profiles []agent.Profile) RestoredTabs {
	out := RestoredTabs{Tabs: []SavedTab{}, Dropped: []DroppedTab{}, Active: -1}
	for i, t := range saved.Tabs {
		reason := ""
		switch {
		case t.Host != "":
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

// save writes the tabs, through a temporary file (private.WriteFile): a crash
// in the middle leaves the previous list whole.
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
	return private.WriteFile(f.path, b)
}
