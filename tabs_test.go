package main

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/felipebz/pipa/internal/agent"
)

func TestTabsFileRoundTrip(t *testing.T) {
	f := tabsFile{path: filepath.Join(t.TempDir(), "pipa", "tabs.json")}
	if got := f.load(); len(got.Tabs) != 0 || got.Active != -1 {
		t.Fatalf("no file: %+v", got)
	}
	want := SavedTabs{Version: savedTabsVersion, Active: 1, Tabs: []SavedTab{
		{Cwd: "/a", Session: "/s/1.jsonl", Title: "Fix the parser", Approval: "write", Panel: "changes"},
		{Cwd: "/b", Profile: "work"},
	}}
	if err := f.save(want); err != nil {
		t.Fatal(err)
	}
	if got := f.load(); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	// The write went through a temporary file that is gone.
	if _, err := os.Stat(f.path + ".tmp"); !os.IsNotExist(err) {
		t.Fatalf("temporary file left: %v", err)
	}
}

func TestTabsFileUnreadable(t *testing.T) {
	dir := t.TempDir()
	for name, content := range map[string]string{
		"corrupt": `{"version": 1, "tabs": [{"cwd": "/a"`,
		"older":   `{"version": 0, "tabs": [{"cwd": "/a"}], "active": 0}`,
		"newer":   `{"version": 2, "tabs": [{"cwd": "/a"}], "active": 0}`,
	} {
		f := tabsFile{path: filepath.Join(dir, name+".json")}
		if err := os.WriteFile(f.path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		if got := f.load(); len(got.Tabs) != 0 || got.Active != -1 {
			t.Errorf("%s: %+v", name, got)
		}
	}
}

func TestRestoreKeepsWhatCanOpen(t *testing.T) {
	present := map[string]bool{"/a": true, "/b": true, "/c": true, "/s/1.jsonl": true}
	has := func(p string) bool { return present[p] }
	profiles := []agent.Profile{{Name: ""}, {Name: "work"}}
	saved := SavedTabs{Version: savedTabsVersion, Active: 2, Tabs: []SavedTab{
		{Cwd: "/a", Session: "/s/1.jsonl", Title: "Kept", Approval: "write"},
		{Cwd: "/a", Session: "/s/deleted.jsonl", Title: "Deleted"},
		{Cwd: "/b", Profile: "gone", Title: "Removed profile"},
		{Cwd: "/gone", Title: "Removed folder"},
		{Cwd: "/c", Profile: "work", Approval: "nonsense"},
	}}
	got := restore(saved, has, profiles)
	want := RestoredTabs{
		Tabs: []SavedTab{
			{Cwd: "/a", Session: "/s/1.jsonl", Title: "Kept", Approval: "write"},
			// A tab nothing was sent in comes back as a new conversation; a mode omp does not know is dropped.
			{Cwd: "/c", Profile: "work"},
		},
		// The active tab is gone: the nearest one before it shows.
		Active: 0,
		Dropped: []DroppedTab{
			{SavedTab{Cwd: "/a", Session: "/s/deleted.jsonl", Title: "Deleted"}, "session"},
			{SavedTab{Cwd: "/b", Profile: "gone", Title: "Removed profile"}, "profile"},
			{SavedTab{Cwd: "/gone", Title: "Removed folder"}, "folder"},
		},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
}

func TestRestoreActive(t *testing.T) {
	has := func(p string) bool { return p != "/gone" }
	profiles := []agent.Profile{{Name: ""}}
	tabs := []SavedTab{{Cwd: "/gone"}, {Cwd: "/a"}, {Cwd: "/b"}, {Cwd: "/c"}}
	for _, c := range []struct{ active, want int }{
		{active: 2, want: 1},  // the same tab, one fewer before it
		{active: 0, want: 0},  // gone, and none before it: the first kept
		{active: -1, want: 0}, // none recorded
		{active: 3, want: 2},
	} {
		if got := restore(SavedTabs{Tabs: tabs, Active: c.active}, has, profiles).Active; got != c.want {
			t.Errorf("active %d: got %d, want %d", c.active, got, c.want)
		}
	}
	if got := restore(SavedTabs{Active: 0}, has, profiles); got.Active != -1 || len(got.Tabs) != 0 {
		t.Errorf("no tabs: %+v", got)
	}
}

// A tab opens only on a session omp lists: a value omp would read as one of
// its own options (one writes a shell alias) is refused before omp runs.
func TestOpenTabRefusesWhatIsNoSession(t *testing.T) {
	s := &OmpService{}
	cwd := t.TempDir()
	for _, f := range []string{"--alias=evil", "-x", "relative.jsonl", filepath.Join(cwd, "notes.txt")} {
		if _, err := s.OpenTab(cwd, f, "work", "", "", "", false); err == nil {
			t.Errorf("OpenTab with session %q: no error", f)
		}
	}
}
