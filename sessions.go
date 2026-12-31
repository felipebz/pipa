package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"slices"
	"strings"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/trash"
)

// RecentProject is a recently opened folder and the profile last used there.
type RecentProject struct {
	// Host is the machine the folder is on, "" for this one.
	Host    string `json:"host"`
	Dir     string `json:"dir"`
	Profile string `json:"profile"`
}

// Sessions lists saved conversations, newest first.
func (s *OmpService) Sessions(limit int) []agent.SessionSummary {
	return s.sessions.List(limit)
}

// SessionTitle is what the list calls the conversation in the file, the one
// tab id has open.
func (s *OmpService) SessionTitle(id, file string) (string, error) {
	if _, err := s.localTab(id); err != nil {
		return "", err
	}
	return agent.SessionTitle(file), nil
}

// RenameSession gives a saved conversation a title and returns the title as
// omp stored it. A tab that has the conversation open renames it itself;
// otherwise a short-lived omp process does.
func (s *OmpService) RenameSession(file, title string) (string, error) {
	ctx := context.Background()
	if tab := s.tabWithSession(file); tab != nil && !tab.Asleep() {
		if _, err := tab.Call(ctx, "set_session_name", map[string]any{"name": title}); err != nil {
			return "", err
		}
		return strings.TrimSpace(title), nil
	}
	return agent.RenameSession(ctx, agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS"))}, file, title)
}

// SessionsTrashable reports whether deleting these conversations moves them
// all to the trash, where they can be taken back from: false when the system
// has no trash where one of them is, and deleting it is for good.
func (s *OmpService) SessionsTrashable(files []string) bool {
	return !slices.ContainsFunc(files, func(f string) bool { return !trash.Available(f) })
}

// DeleteSessions takes saved conversations away, each file with its
// artifacts: to the trash, or for good when permanent says the user was told
// there is no trash for them. It takes none when a tab has one of them open.
func (s *OmpService) DeleteSessions(files []string, permanent bool) error {
	for _, f := range files {
		if s.tabWithSession(f) != nil {
			return fmt.Errorf("the conversation is open in a tab: %s", f)
		}
	}
	remove := trash.Move
	if permanent {
		remove = os.RemoveAll
	}
	var errs []error
	for _, f := range files {
		err := agent.DeleteSession(f, remove)
		if err == nil {
			s.state.setSessionApproval(f, "")
			s.dropSchedule(f)
		}
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

// SessionSplit says whether tab id, asked to open the conversation of the file
// asked, is on a copy of it because another omp has it open.
func (s *OmpService) SessionSplit(id, asked string) (agent.Split, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return agent.Split{}, err
	}
	return tab.SplitFrom(context.Background(), asked)
}

// DiscardCopy moves to the trash the copy of a conversation omp made as
// SessionSplit says, once its tab is closed, if nothing was sent in it. It
// stays where the system has no trash for it.
func (s *OmpService) DiscardCopy(file, asked string) error {
	if !agent.UnusedCopy(file, asked) || !trash.Available(file) {
		return nil
	}
	return s.DeleteSessions([]string{file}, false)
}

// tabWithSession is the tab that has this machine's session file open. A tab
// on another machine may have one of the same name there: it is not that one.
func (s *OmpService) tabWithSession(file string) *agent.Tab {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, tab := range s.tabs {
		if tab.Host == "" && agent.SameFile(tab.SessionFile(), file) {
			return tab
		}
	}
	return nil
}

// RecentProjects lists recently opened folders that still exist, with the
// profile last used in each. Whether one on another machine does is not known.
func (s *OmpService) RecentProjects() []RecentProject {
	dirs := s.state.recent()
	profiles := agent.Profiles()
	out := make([]RecentProject, len(dirs))
	for i, d := range dirs {
		host, dir := splitHost(d)
		out[i] = RecentProject{Host: host, Dir: dir, Profile: s.folderProfile(d, profiles)}
	}
	return out
}

// FolderProfile returns the profile last used in dir, "" for the default or
// when that profile is gone.
func (s *OmpService) FolderProfile(dir string) string {
	return s.folderProfile(dir, agent.Profiles())
}

// folderProfile takes dir as state.json names it (onHost). The profiles of
// another machine are not known here: its last one is taken as it is.
func (s *OmpService) folderProfile(dir string, profiles []agent.Profile) string {
	name := s.state.profile(dir)
	if host, _ := splitHost(dir); host != "" {
		return name
	}
	if name != "" && slices.ContainsFunc(profiles, func(p agent.Profile) bool { return p.Name == name }) {
		return name
	}
	return ""
}
