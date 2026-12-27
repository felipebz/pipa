//go:build linux

package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/agent"
)

// listingOn has the omp of s's host list sessions, each with its hold.
func listingOn(t *testing.T, s *OmpService, sessions map[string]bool) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	var rows []string
	for file, held := range sessions {
		rows = append(rows, fmt.Sprintf(`{"id":%q,"file":%q,"title":"T","modified":"2026-12-01T10:00:00Z","held":%v}`, strings.TrimSuffix(filepath.Base(file), ".jsonl"), file, held))
	}
	dir := filepath.Dir(s.ssh)
	list := filepath.Join(dir, "list")
	if err := os.WriteFile(list, []byte(`{"sessions":[`+strings.Join(rows, ",")+`]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	omp := `#!/bin/sh
if [ -n "$PIPA_LIST" ]; then m=${PIPA_LIST#*'"mark":"'}; printf '\n%s list ' "${m%%'"'*}"; cat '` + list + `'; echo; exit; fi
case "$1" in session) exit ;; esac
echo "$*" > '` + filepath.Join(dir, "args") + `'; exec '` + exe + `' "$@"
`
	_ = os.Remove(filepath.Join(dir, "omp"))
	if err := os.WriteFile(filepath.Join(dir, "omp"), []byte(omp), 0o755); err != nil {
		t.Fatal(err)
	}
}

type opened struct {
	info TabInfo
	err  error
}

// openFolder opens a folder of "box" and returns once it waits for a choice.
func openFolder(t *testing.T, s *OmpService, accounts string) (int, <-chan opened) {
	t.Helper()
	done := make(chan opened, 1)
	s.hostChoices.mu.Lock()
	last := s.hostChoices.last
	s.hostChoices.mu.Unlock()
	go func() {
		info, err := s.OpenHostFolder("/", "", "box", accounts)
		done <- opened{info, err}
	}()
	for range 500 {
		s.hostChoices.mu.Lock()
		id, waits := s.hostChoices.last, s.hostChoices.waiting != nil
		s.hostChoices.mu.Unlock()
		if id > last && waits {
			return id, done
		}
		select {
		case o := <-done:
			t.Fatalf("not asked: %+v", o)
		case <-time.After(10 * time.Millisecond):
		}
	}
	t.Fatal("never asked")
	return 0, nil
}

func TestOpenHostFolder(t *testing.T) {
	const session = "/nowhere/here/a.jsonl"
	s := hostService(t, session)
	listingOn(t, s, map[string]bool{session: false, "/nowhere/here/b.jsonl": true})
	s.state.setSessionApproval(onHost("box", session), "write")
	args := func() string {
		b, _ := os.ReadFile(filepath.Join(filepath.Dir(s.ssh), "args"))
		return string(b)
	}

	id, done := openFolder(t, s, "")
	s.ChooseHostSession(id+1, "", false) // of another folder: nothing
	s.ChooseHostSession(id, session, false)
	o := <-done
	if o.err != nil {
		t.Fatal(o.err)
	}
	if !strings.Contains(args(), "--resume "+session+" --approval-mode write") {
		t.Errorf("omp ran with %s", args())
	}
	if got := s.RecentProjects(); len(got) != 1 || got[0].Host != "box" {
		t.Errorf("recent: %+v", got)
	}
	// Its tab is here: a second omp there would write to the same file.
	id, done = openFolder(t, s, "")
	s.ChooseHostSession(id, session, false)
	if o := <-done; o.err == nil || !strings.HasPrefix(o.err.Error(), "host(inuse)") {
		t.Errorf("%+v", o)
	}
	s.CloseTab(o.info.ID)

	id, done = openFolder(t, s, "")
	s.ChooseHostSession(id, session, true)
	if o = <-done; o.err != nil || !strings.Contains(args(), "--fork "+session+" --approval-mode write") {
		t.Errorf("%v: omp ran with %s", o.err, args())
	}
	s.CloseTab(o.info.ID)

	_, done = openFolder(t, s, "")
	s.CancelOpen()
	if o := <-done; o.err == nil || !strings.HasPrefix(o.err.Error(), "host(cancelled)") {
		t.Errorf("%+v", o)
	}
}

// A run that pipa left there is ended before the conversation opens; what
// another omp has open is told.
func TestWhoHasAHostsConversationOpen(t *testing.T) {
	s := hostService(t, "/s/a.jsonl")
	listingOn(t, s, nil)
	runLog{s.state, "box"}.Keep(agent.Run{ID: "aaa"}, "/s/left.jsonl")
	l := agent.HostSessions{Sessions: []agent.HostSession{
		{SessionSummary: agent.SessionSummary{File: "/s/left.jsonl"}, Held: true},
		{SessionSummary: agent.SessionSummary{File: "/s/theirs.jsonl"}, Held: true},
		{SessionSummary: agent.SessionSummary{File: "/s/a.jsonl"}, Held: true},
	}}
	if _, err := s.OpenTab("/", "/s/a.jsonl", "", "", "box", "", false); err != nil {
		t.Fatal(err)
	}
	picked := make(chan agent.HostPick)
	go func() {
		p, _ := s.chooseOn("box")(t.Context(), l)
		picked <- p
	}()
	for {
		s.hostChoices.mu.Lock()
		id, waits := s.hostChoices.last, s.hostChoices.waiting != nil
		s.hostChoices.mu.Unlock()
		if waits {
			s.ChooseHostSession(id, "/s/left.jsonl", false)
			break
		}
		time.Sleep(time.Millisecond)
	}
	if p := <-picked; len(p.Left) != 1 || p.Left[0].ID != "aaa" {
		t.Errorf("picked %+v", p)
	}
	if l.Sessions[0].Held || !l.Sessions[1].Held || l.Sessions[2].Held {
		t.Errorf("held by another omp: %+v", l.Sessions)
	}
}

func TestOpenHostFolderWithTheAccountsHere(t *testing.T) {
	s := lendingService(t)
	id, done := openFolder(t, s, "here")
	s.ChooseHostSession(id, "", false)
	o := <-done
	if o.err != nil {
		t.Fatal(o.err)
	}
	if s.leases[o.info.ID] == nil {
		t.Error("no lease")
	}
	s.CloseTab(o.info.ID)
	_, done = openFolder(t, s, "here")
	s.CancelOpen()
	<-done
	if len(s.leases) != 0 {
		t.Errorf("given up, and left %+v", s.leases)
	}
}
