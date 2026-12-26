//go:build linux

package main

import (
	"os"
	"os/exec"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/agent"
)

// leftOver is a process with the mark of run id, as an omp's command left on a host.
func leftOver(t *testing.T, id string) (ended func() bool) {
	t.Helper()
	cmd := exec.Command("sleep", "300")
	cmd.Env = append(os.Environ(), "PIPA_RUN="+id)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { _ = cmd.Wait(); close(done) }()
	t.Cleanup(func() { _ = cmd.Process.Kill() })
	return func() bool {
		select {
		case <-done:
			return true
		case <-time.After(300 * time.Millisecond):
			return false
		}
	}
}

func TestAConversationThereOpensAfterWhatWasLeftOfIt(t *testing.T) {
	s := hostService(t, "/s/a.jsonl")
	open := func(session string, anyway bool) (TabInfo, error) {
		return s.OpenTab("/", session, "", "", "box", "", anyway)
	}
	info, err := open("/s/a.jsonl", false)
	if err != nil {
		t.Fatal(err)
	}
	if runs := s.state.HostRuns; len(runs) != 1 || runs[0].Host != "box" || runs[0].Session != "/s/a.jsonl" || runs[0].ID == "" || !strings.Contains(runs[0].Machine, "/pid:[") {
		t.Fatalf("kept %+v", runs)
	}
	here := s.state.HostRuns[0].Machine
	// The run that serves a tab is not one left.
	if left := s.leftRuns("box", "/s/a.jsonl"); left != nil {
		t.Errorf("left: %+v", left)
	}
	s.CloseTab(info.ID)
	if len(s.state.HostRuns) != 0 {
		t.Errorf("closed, and kept %+v", s.state.HostRuns)
	}

	// What a pipa that was killed left, as the next one reads it.
	log := runLog{s.state, "box"}
	log.Keep(agent.Run{ID: "aaa", Machine: here}, "/s/a.jsonl")
	log.Keep(agent.Run{ID: "bbb", Machine: here}, "/s/other.jsonl")
	runLog{s.state, "elsewhere"}.Keep(agent.Run{ID: "ccc", Machine: here}, "/s/a.jsonl")
	mine, other, elsewhere := leftOver(t, "aaa"), leftOver(t, "bbb"), leftOver(t, "ccc")
	b, _ := os.ReadFile(s.state.path)
	if !strings.Contains(string(b), `"id": "aaa"`) {
		t.Errorf("not in state.json: %s", b)
	}
	if info, err = open("/s/a.jsonl", false); err != nil {
		t.Fatal(err)
	}
	if !mine() || other() || elsewhere() {
		t.Error("ended another's, or not its own")
	}
	s.CloseTab(info.ID)

	// Not sure: refused, and forgotten once told to go on.
	log.Keep(agent.Run{ID: "ddd", Machine: "0/pid:[1]/elsewhere/0"}, "/s/a.jsonl")
	if _, err = open("/s/a.jsonl", false); err == nil || !strings.HasPrefix(err.Error(), "host(other): ") {
		t.Errorf("another machine: %v", err)
	}
	if info, err = open("/s/a.jsonl", true); err != nil {
		t.Fatal(err)
	}
	s.CloseTab(info.ID)
	var ids []string
	for _, r := range s.state.HostRuns {
		ids = append(ids, r.ID)
	}
	if !slices.Equal(ids, []string{"bbb", "ccc"}) {
		t.Errorf("kept %v", ids)
	}
}

func TestReconnectTab(t *testing.T) {
	s := hostService(t, "/s/a.jsonl")
	info, err := s.OpenTab("/", "", "", "", "box", "", false)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.ReconnectTab(info.ID, "", false); err == nil {
		t.Error("a tab that did not stop connected again")
	}
	run := s.state.HostRuns[0].ID
	stop := func() {
		t.Helper()
		// This ssh is the omp too: with it, the connection is lost.
		if out, err := exec.Command("sh", "-c", "kill -9 $(grep -lzF rpc-ui $(grep -lzF PIPA_RUN="+run+" /proc/[0-9]*/environ 2>/dev/null | sed s/environ/cmdline/) | tr -dc '0-9\\n')").CombinedOutput(); err != nil {
			t.Fatalf("%s %v", out, err)
		}
		for i := 0; s.tabs[info.ID].Live() != ""; i++ {
			if i > 100 {
				t.Fatal("still there")
			}
			time.Sleep(20 * time.Millisecond)
		}
		time.Sleep(50 * time.Millisecond)
	}
	command := leftOver(t, run)
	stop()
	if runs := s.state.HostRuns; len(runs) != 1 || runs[0].ID != run {
		t.Errorf("kept %+v", runs)
	}
	if err := s.ReconnectTab(info.ID, "", false); err != nil {
		t.Fatal(err)
	}
	if !command() {
		t.Error("its command goes on")
	}
	if runs := s.state.HostRuns; len(runs) != 1 || runs[0].ID == run || runs[0].Session != "/s/a.jsonl" {
		t.Errorf("kept %+v", runs)
	}
	if _, err := s.Call(info.ID, "get_state", nil); err != nil {
		t.Error(err)
	}

	// Fails, and works later.
	run = s.state.HostRuns[0].ID
	stop()
	ssh, _ := os.ReadFile(s.ssh)
	if err := os.WriteFile(s.ssh, []byte("#!/bin/sh\necho 'ssh: connect to host box port 22: Connection refused' >&2; exit 255\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := s.ReconnectTab(info.ID, "", false); err == nil || !strings.HasPrefix(err.Error(), "host(unreachable): ") {
		t.Errorf("%v", err)
	}
	if err := os.WriteFile(s.ssh, ssh, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := s.ReconnectTab(info.ID, "", false); err != nil {
		t.Error(err)
	}
	if runs := s.state.HostRuns; len(runs) != 1 {
		t.Errorf("kept %+v", runs)
	}
}
