package main

import (
	"context"
	"path"
	"sync"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// HostSessions are the conversations of a folder being opened on a host. Its
// OpenHostFolder waits for a ChooseHostSession with their ID.
type HostSessions struct {
	ID   int    `json:"id"`
	Host string `json:"host"`
	agent.HostSessions
}

// hostChoice is the answer: a new conversation without file, a copy of the one
// of file with copied.
type hostChoice struct {
	file   string
	copied bool
}

// hostChoices holds the folder waiting for one.
type hostChoices struct {
	mu      sync.Mutex
	last    int
	waiting chan hostChoice
}

// OpenHostFolder connects to host and opens a tab in its folder cwd, on the
// conversation the user chooses there: those it has go to the UI
// (pipa:host-sessions), which answers with ChooseHostSession. A folder without
// any opens on a new one. CancelOpen gives it up. The rest is as in OpenTab.
func (s *OmpService) OpenHostFolder(cwd, profile, host, accounts string) (TabInfo, error) {
	return s.openTab(tabRequest{cwd: cwd, profile: profile, host: host, accounts: accounts, choose: true})
}

// ChooseHostSession says what to open of the HostSessions with that id.
func (s *OmpService) ChooseHostSession(id int, file string, copied bool) {
	c := &s.hostChoices
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.waiting != nil && id == c.last {
		c.waiting <- hostChoice{file, copied}
		c.waiting = nil
	}
}

// chooseOn is the agent's Options.Choose for a tab on host.
func (s *OmpService) chooseOn(host string) func(context.Context, agent.HostSessions) (agent.HostPick, error) {
	return func(ctx context.Context, l agent.HostSessions) (agent.HostPick, error) {
		for i := range l.Sessions {
			// One pipa left there is ended before it opens, and one of a tab here is shown.
			h := &l.Sessions[i]
			h.Held = h.Held && len(s.leftRuns(host, h.File)) == 0 && !s.servedOn(host, h.File)
		}
		c := &s.hostChoices
		answer := make(chan hostChoice, 1)
		c.mu.Lock()
		c.last++
		id := c.last
		c.waiting = answer
		c.mu.Unlock()
		eventSink{s: s}.emit("pipa:host-sessions", HostSessions{ID: id, Host: host, HostSessions: l})
		var a hostChoice
		select {
		case a = <-answer:
		case <-ctx.Done():
			c.mu.Lock()
			if c.waiting == answer {
				c.waiting = nil
			}
			c.mu.Unlock()
			return agent.HostPick{}, ctx.Err()
		}
		if a.file == "" {
			return agent.HostPick{}, nil
		}
		if !a.copied && s.servedOn(host, a.file) {
			return agent.HostPick{}, &agent.HostError{Kind: agent.HostInUse}
		}
		// A copy keeps the mode of the one it comes from, as a fork's does.
		return agent.HostPick{File: a.file, Copy: a.copied, ApprovalMode: s.state.sessionApproval(onHost(host, a.file)), Left: s.leftRuns(host, a.file)}, nil
	}
}

// servedOn reports whether a tab here is on the conversation of file on host.
func (s *OmpService) servedOn(host, file string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range s.tabs {
		if t.Host == host && t.Live() != "" && path.Clean(t.SessionFile()) == path.Clean(file) {
			return true
		}
	}
	return false
}

func init() {
	application.RegisterEvent[HostSessions]("pipa:host-sessions")
}
