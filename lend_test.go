//go:build linux

package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
)

// lendingService is hostService with accounts here, for hosts that let ssh
// open a port on them.
func lendingService(t *testing.T) *OmpService {
	t.Helper()
	s := hostService(t, "/s/a.jsonl")
	t.Setenv("PIPA_FAKE_HERE", t.TempDir())
	t.Setenv("XDG_RUNTIME_DIR", t.TempDir())
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("PIPA_OMP", exe)
	s.gateways.Executable = s.ompExecutable
	t.Cleanup(s.gateways.Close)
	// The omp there has a list of its own, which the fake of hostService does not.
	dir := filepath.Dir(s.ssh)
	omp := "#!/bin/sh\ncase \"$1\" in models) echo '\"provider\":\"b\"';; config) echo '{}';; *) exec '" + exe + "' \"$@\";; esac\n"
	_ = os.Remove(filepath.Join(dir, "omp"))
	if err := os.WriteFile(filepath.Join(dir, "omp"), []byte(omp), 0o755); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(s.ssh)
	if err != nil {
		t.Fatal(err)
	}
	said := `r=$(echo "$*" | sed -n 's/.*-R 127.0.0.1:0:\(127.0.0.1:[0-9]*\).*/\1/p'); [ -z "$r" ] || echo "Allocated port 4321 for remote forward to $r" >&2`
	if err := os.WriteFile(s.ssh, []byte(strings.Replace(string(b), "exec env", said+"\nexec env", 1)), 0o755); err != nil {
		t.Fatal(err)
	}
	return s
}

func TestOpenTabWithTheAccountsHere(t *testing.T) {
	s := lendingService(t)
	open := func(accounts string) TabInfo {
		t.Helper()
		info, err := s.OpenTab("/", "", "", "", "box", accounts, false)
		if err != nil {
			t.Fatal(err)
		}
		return info
	}
	a, b, own := open("here"), open("here:work"), open("")
	if a.Accounts != "here" || b.Accounts != "here:work" || own.Accounts != "" {
		t.Errorf("tabs: %+v %+v %+v", a, b, own)
	}
	if len(s.leases) != 2 || s.leases[a.ID].Profile != "" || s.leases[b.ID].Profile != "work" {
		t.Errorf("leases: %+v", s.leases)
	}
	if got := s.HostAccounts(); !got.Here || len(got.Last) != 0 {
		t.Errorf("the last choice was the host's own: %+v", got)
	}
	again := open("here:work")
	if got := loadedAccounts(t, s); got["box"] != "here:work" {
		t.Errorf("kept %v", got)
	}

	s.CloseTab(a.ID)
	s.CloseTab(again.ID)
	// A tab whose connection is lost stays, and gives back what it was lent.
	eventSink{s: s}.Closed(b.ID, "host(lost): ")
	if len(s.leases) != 0 {
		t.Errorf("left: %+v", s.leases)
	}
}

func loadedAccounts(t *testing.T, s *OmpService) map[string]string {
	t.Helper()
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
	b, err := os.ReadFile(s.state.path)
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(os.Getenv("XDG_CONFIG_HOME"), "pipa")
	_ = os.MkdirAll(dir, 0o700)
	if err := os.WriteFile(filepath.Join(dir, "state.json"), b, 0o600); err != nil {
		t.Fatal(err)
	}
	return loadPersisted().HostAccounts
}

func TestAccountsHereThatCannotBeUsed(t *testing.T) {
	s := lendingService(t)
	for _, c := range []struct{ host, accounts string }{{"", "here"}, {"box", "there"}, {"box", "here:../x"}, {"box", "here:-x"}} {
		if _, err := s.OpenTab("/", "", "", "", c.host, c.accounts, false); err == nil || !strings.HasPrefix(err.Error(), "unknown accounts") {
			t.Errorf("%+v: %v", c, err)
		}
	}
	t.Setenv("PIPA_OMP", "/nowhere/omp")
	if _, err := s.OpenTab("/", "", "", "", "box", "here", false); err == nil || !strings.HasPrefix(err.Error(), "host(accounts): ") {
		t.Errorf("no omp here: %v", err)
	}
	if len(s.leases) != 0 || len(s.HostAccounts().Last) != 0 {
		t.Errorf("left: %v %v", s.leases, s.HostAccounts())
	}
}

func TestUsageHere(t *testing.T) {
	s := lendingService(t)
	for _, c := range []string{"hello", "/usage\nhello", "/usage resetx", "/login"} {
		if _, err := s.UsageHere("", c); err == nil {
			t.Errorf("ran %q", c)
		}
	}
	for _, c := range []string{"/usage", "/usage reset", "/usage reset a/3"} {
		if got, err := s.UsageHere("work", c); err != nil || got != "used of work" {
			t.Errorf("%s: %q, %v", c, got, err)
		}
	}
}

func TestRestoredTabsKeepTheirAccounts(t *testing.T) {
	tab := SavedTab{Host: "box", Accounts: "here:work", Cwd: "/there"}
	if got := restore(SavedTabs{Tabs: []SavedTab{tab}}, func(string) bool { return false }, []agent.Profile{{}}); !slices.Equal(got.Tabs, []SavedTab{tab}) {
		t.Errorf("restored: %+v", got)
	}
}
