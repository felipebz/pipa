package main

import (
	"context"
	"path"
	"slices"

	"github.com/felipebz/pipa/internal/agent"
)

// hostRun is an omp pipa started on a host that is not known to have ended
// (agent.Run), and the conversation it was on. In state.json, a pipa killed
// with tabs open leaves them to the next one. It has no credential.
type hostRun struct {
	Host    string `json:"host"`
	Session string `json:"session,omitempty"`
	agent.Run
}

// maxHostRuns bounds those kept: conversations nobody came back to.
const maxHostRuns = 200

// runLog is the agent.RunLog of a tab on host.
type runLog struct {
	state *persisted
	host  string
}

func (l runLog) Keep(r agent.Run, session string) {
	if session != "" {
		session = path.Clean(session)
	}
	l.state.mu.Lock()
	defer l.state.mu.Unlock()
	run := hostRun{Host: l.host, Session: session, Run: r}
	if i := slices.IndexFunc(l.state.HostRuns, func(o hostRun) bool { return o.ID == r.ID }); i < 0 {
		l.state.HostRuns = append(l.state.HostRuns, run)
		l.state.HostRuns = l.state.HostRuns[max(0, len(l.state.HostRuns)-maxHostRuns):]
	} else if l.state.HostRuns[i] == run {
		return
	} else {
		l.state.HostRuns[i] = run
	}
	l.state.save()
}

func (l runLog) Drop(ids ...string) {
	l.state.mu.Lock()
	defer l.state.mu.Unlock()
	n := len(l.state.HostRuns)
	l.state.HostRuns = slices.DeleteFunc(l.state.HostRuns, func(o hostRun) bool { return slices.Contains(ids, o.ID) })
	if len(l.state.HostRuns) != n {
		l.state.save()
	}
}

// leftRuns are the runs that may go on with session on host, but for those
// that serve a tab here.
func (s *OmpService) leftRuns(host, session string) []agent.Run {
	if host == "" || session == "" {
		return nil
	}
	s.mu.Lock()
	var live []string
	for _, t := range s.tabs {
		live = append(live, t.Live())
	}
	s.mu.Unlock()
	session = path.Clean(session)
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	var left []agent.Run
	for _, r := range s.state.HostRuns {
		if r.Host == host && r.Session == session && !slices.Contains(live, r.ID) {
			left = append(left, r.Run)
		}
	}
	return left
}

// ReconnectTab starts omp again on the host of a tab that stopped, on its
// conversation, after what the omp before left there ended. When that is not
// sure it fails (agent.HostOther and those after it) unless anyway: the
// conversation may then go two ways. accounts are the tab's, as in OpenTab.
func (s *OmpService) ReconnectTab(id, accounts string, anyway bool) error {
	tab, err := s.tab(id)
	if err != nil {
		return err
	}
	if !validAccounts(tab.Host, accounts) {
		return &agent.HostError{Kind: agent.HostAccounts, Detail: accounts}
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	s.mu.Lock()
	s.cancelOpen = cancel
	s.mu.Unlock()
	lend, err := s.lend(ctx, id, tab.Host, accounts)
	if err != nil {
		return err
	}
	err = tab.Reconnect(ctx, agent.Reconnection{Gateway: lend, Left: s.leftRuns(tab.Host, tab.SessionFile()), Anyway: anyway})
	if err != nil {
		s.endLease(id)
	}
	return err
}
