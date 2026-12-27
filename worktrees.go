package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/changes"
)

// WorktreeState is the git worktree a tab's folder is in, as one to remove.
type WorktreeState struct {
	Tree changes.Worktree `json:"tree"`
	// Tabs are the ids of the other tabs open in it.
	Tabs []string `json:"tabs"`
	// Busy: something goes on in the tab.
	Busy bool `json:"busy"`
	// Conversations counts the other saved ones of its folders: they stay in the history.
	Conversations int `json:"conversations"`
}

func (w WorktreeState) blocked() bool {
	return w.Tree.Blocked() || len(w.Tabs) > 0 || w.Busy
}

// WaitingTab is a tab of the window not started yet, which only the UI knows.
type WaitingTab struct {
	ID  string `json:"id"`
	Cwd string `json:"cwd"`
}

// WorktreeRemoval is what RemoveWorktree did.
type WorktreeRemoval struct {
	// State is set when nothing was done: the worktree cannot go, or is not as shown.
	State *WorktreeState `json:"state"`
	// Cwd is the tab's folder now, the repository's main one, and Warnings what
	// omp said as it took the conversation there.
	Cwd      string   `json:"cwd"`
	Warnings []string `json:"warnings"`
	// Error is git's, when it did not remove the worktree or not all of it, and
	// Left the folder that stayed: whole when git still lists the worktree
	// (Listed), else what git could not delete of it.
	Error  string `json:"error"`
	Left   string `json:"left"`
	Listed bool   `json:"listed"`
}

// Worktree reads the state of the worktree the tab's folder is in. waiting are
// the tabs of the window that have not started.
func (s *OmpService) Worktree(id string, waiting []WaitingTab) (WorktreeState, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return WorktreeState{}, err
	}
	state, _, err := s.worktree(context.Background(), tab, waiting)
	return state, err
}

func (s *OmpService) worktree(ctx context.Context, tab *agent.Tab, waiting []WaitingTab) (WorktreeState, *changes.Repo, error) {
	r, err := s.openRepo(ctx, tab.Cwd())
	if err != nil {
		return WorktreeState{}, nil, err
	}
	tree, err := r.Worktree(ctx)
	if err != nil {
		return WorktreeState{}, nil, err
	}
	state := WorktreeState{Tree: tree, Tabs: []string{}}
	if state.Busy, err = tab.AtWork(ctx); err != nil {
		return WorktreeState{}, nil, err
	}
	root := realPath(tree.Root)
	within := func(dir string) bool {
		rel, err := filepath.Rel(root, realPath(dir))
		return err == nil && filepath.IsLocal(rel)
	}
	s.mu.Lock()
	for _, t := range s.tabs {
		if t.Host == "" && t != tab {
			waiting = append(waiting, WaitingTab{t.ID, t.Cwd()})
		}
	}
	s.mu.Unlock()
	for _, t := range waiting {
		if within(t.Cwd) {
			state.Tabs = append(state.Tabs, t.ID)
		}
	}
	if s.sessions != nil {
		own := tab.SessionFile()
		// By their paths alone: one may be on another machine or a disk that is
		// away, and looking at it would reach it. One saved through a link is not counted.
		for _, c := range s.sessions.List(0) {
			if !samePath(c.File, own) && (underPath(tree.Root, c.Cwd) || underPath(root, c.Cwd)) {
				state.Conversations++
			}
		}
	}
	return state, r, nil
}

// underPath reports whether p is dir or in it, by their text as samePath
// compares it: the disk is not looked at.
func underPath(dir, p string) bool {
	if samePath(dir, p) {
		return true
	}
	dir = strings.TrimSuffix(filepath.Clean(dir), string(filepath.Separator)) + string(filepath.Separator)
	p = filepath.Clean(p)
	return len(p) > len(dir) && samePath(dir, p[:len(dir)])
}

// RemoveWorktree removes the worktree the tab's folder is in, which the user
// was shown as print (Tree.Print): the conversation goes to the repository's
// main folder first, and only once it is there git removes the worktree. If it
// cannot go, or is not as shown, nothing is done and State says how it is.
func (s *OmpService) RemoveWorktree(id, print string, waiting []WaitingTab) (WorktreeRemoval, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return WorktreeRemoval{}, err
	}
	ctx := context.Background()
	state, r, err := s.worktree(ctx, tab, waiting)
	if err != nil {
		return WorktreeRemoval{}, err
	}
	if state.Tree.Print != print || state.blocked() {
		return WorktreeRemoval{State: &state}, nil
	}
	warnings, err := tab.MoveTo(ctx, state.Tree.Main)
	if err != nil {
		return WorktreeRemoval{}, err
	}
	s.state.addRecent(tab.Cwd(), tab.Profile)
	done := WorktreeRemoval{Cwd: tab.Cwd(), Warnings: warnings}
	if done.Listed, err = r.Remove(ctx, state.Tree); err != nil {
		done.Error = err.Error()
	}
	if _, err := os.Lstat(state.Tree.Root); err == nil {
		done.Left = state.Tree.Root
	}
	return done, nil
}
