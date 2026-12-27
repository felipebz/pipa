package main

import (
	"os"
	"path/filepath"
)

// The approval mode a user chose in a tab, kept per conversation in
// state.json (sessionApprovals, by session file): reopening the conversation
// from the history, at a start, with Ctrl+Shift+T, or forking it, runs omp
// with it again. Only a choice is kept: a tab that follows its profile's mode
// has no entry, and going back to it removes the entry; one whose file omp
// moves (/wt, /move) keeps it under the new path. A conversation on
// another machine goes by its name there (onHost), and nobody here can tell
// whether its file is gone.

func sessionKey(file string) string {
	if host, _ := splitHost(file); host != "" {
		return file
	}
	return filepath.Clean(file)
}

// sessionGone reports whether the file of an entry is no longer on this machine.
func sessionGone(key string) bool {
	if host, _ := splitHost(key); host != "" {
		return false
	}
	_, err := os.Stat(key)
	return err != nil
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
	if sessionGone(k) {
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

// moveSessionApproval has the mode chosen for a session follow its file to another place.
func (p *persisted) moveSessionApproval(from, to string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	from, to = sessionKey(from), sessionKey(to)
	mode, ok := p.SessionApprovals[from]
	if !ok || from == to {
		return
	}
	delete(p.SessionApprovals, from)
	p.SessionApprovals[to] = mode
	p.save()
}

// pruneSessionApprovals drops the entries of sessions whose file is gone
// (deleted outside pipa); the caller holds mu or owns p alone.
func (p *persisted) pruneSessionApprovals() bool {
	changed := false
	for k := range p.SessionApprovals {
		if sessionGone(k) {
			delete(p.SessionApprovals, k)
			changed = true
		}
	}
	return changed
}
