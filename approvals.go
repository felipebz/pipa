package main

import (
	"os"
	"path/filepath"
)

// The approval mode a user chose in a tab, kept per conversation in
// state.json (sessionApprovals, by session file): reopening the conversation
// from the history, at a start, with Ctrl+Shift+T, or forking it, runs omp
// with it again. Only a choice is kept: a tab that follows its profile's mode
// has no entry, and going back to it removes the entry.

func sessionKey(file string) string {
	return filepath.Clean(file)
}

// sessionApproval is the mode chosen for a session, "" for its profile's.
// The entry of a session whose file is gone goes.
func (p *persisted) sessionApproval(file string) string {
	if file == "" {
		return ""
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	k := sessionKey(file)
	mode, ok := p.SessionApprovals[k]
	if !ok {
		return ""
	}
	if _, err := os.Stat(file); err != nil {
		delete(p.SessionApprovals, k)
		p.save()
		return ""
	}
	return mode
}

// setSessionApproval keeps mode for a session; "" removes its entry.
func (p *persisted) setSessionApproval(file, mode string) {
	if file == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	k := sessionKey(file)
	if mode == "" {
		if _, ok := p.SessionApprovals[k]; !ok {
			return
		}
		delete(p.SessionApprovals, k)
	} else {
		if p.SessionApprovals[k] == mode {
			return
		}
		if p.SessionApprovals == nil {
			p.SessionApprovals = map[string]string{}
		}
		p.SessionApprovals[k] = mode
	}
	p.save()
}

// pruneSessionApprovals drops the entries of sessions whose file is gone
// (deleted outside pipa); the caller holds mu or owns p alone.
func (p *persisted) pruneSessionApprovals() bool {
	changed := false
	for k := range p.SessionApprovals {
		if _, err := os.Stat(k); err != nil {
			delete(p.SessionApprovals, k)
			changed = true
		}
	}
	return changed
}
