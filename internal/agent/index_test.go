package agent

import (
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"sync/atomic"
	"testing"
	"time"
)

// countingIndex is an index that counts the files it parses.
func countingIndex() (*SessionIndex, *atomic.Int64) {
	x := NewSessionIndex()
	var reads atomic.Int64
	x.read = func(path string) (SessionSummary, bool) {
		reads.Add(1)
		return readSummary(path)
	}
	return x, &reads
}

func previews(list []SessionSummary) []string {
	var out []string
	for _, s := range list {
		out = append(out, filepath.Base(s.File)+" "+s.Preview)
	}
	return out
}

func TestIndexReadsOnlyWhatChanged(t *testing.T) {
	fakeHome(t)
	dir := AgentDir("")
	now := time.Now().Add(-time.Hour)
	a := writeSession(t, dir, "-p", "a.jsonl", "a", "/p", "first", now)
	writeSession(t, dir, "-p", "b.jsonl", "b", "/p", "second", now.Add(time.Minute))
	c := writeSession(t, dir, "-q", "c.jsonl", "c", "/q", "third", now.Add(2*time.Minute))
	x, reads := countingIndex()
	step := func(name string, wantReads int64, want ...string) {
		t.Helper()
		reads.Store(0)
		got := previews(x.List(0))
		if n := reads.Load(); n != wantReads {
			t.Errorf("%s: parsed %d files, want %d", name, n, wantReads)
		}
		if !slices.Equal(got, want) {
			t.Errorf("%s: list %q, want %q", name, got, want)
		}
	}

	step("first", 3, "c.jsonl third", "b.jsonl second", "a.jsonl first")
	step("unchanged", 0, "c.jsonl third", "b.jsonl second", "a.jsonl first")

	// Changed: another size and time.
	writeSession(t, dir, "-p", "a.jsonl", "a", "/p", "first, edited", now.Add(3*time.Minute))
	step("changed", 1, "a.jsonl first, edited", "c.jsonl third", "b.jsonl second")

	// New, in a new project folder.
	writeSession(t, dir, "-r", "d.jsonl", "d", "/r", "fourth", now.Add(4*time.Minute))
	step("new", 1, "d.jsonl fourth", "a.jsonl first, edited", "c.jsonl third", "b.jsonl second")

	if err := os.Remove(a); err != nil {
		t.Fatal(err)
	}
	step("deleted", 0, "d.jsonl fourth", "c.jsonl third", "b.jsonl second")

	renamed := filepath.Join(filepath.Dir(c), "e.jsonl")
	if err := os.Rename(c, renamed); err != nil {
		t.Fatal(err)
	}
	step("renamed", 1, "d.jsonl fourth", "e.jsonl third", "b.jsonl second")
}

func TestIndexCacheOnDisk(t *testing.T) {
	fakeHome(t)
	dir := AgentDir("")
	now := time.Now().Add(-time.Hour)
	root := writeSession(t, dir, "-p", "root.jsonl", "r", "/p", "same", now)
	// A retry branch of root: the list folds it into root's row.
	retry := filepath.Join(filepath.Dir(root), "retry.jsonl")
	rootJSON, _ := json.Marshal(root)
	writeFile(t, retry, `{"type":"session","id":"b","cwd":"/p","parentSession":`+string(rootJSON)+`,"forkTrigger":"retry","branchOf":"r"}
{"type":"message","message":{"role":"user","content":"same"}}
`)
	if err := os.Chtimes(retry, now.Add(time.Minute), now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	writeSession(t, dir, "-p", "other.jsonl", "o", "/p", "other", now.Add(-time.Minute))
	cache := filepath.Join(t.TempDir(), "sessions.json")

	first := NewSessionIndex()
	want := first.List(0)
	if err := first.Save(cache); err != nil {
		t.Fatal(err)
	}

	x, reads := countingIndex()
	x.Load(cache)
	got := x.List(0)
	if n := reads.Load(); n != 0 {
		t.Errorf("parsed %d files that the cache had", n)
	}
	if len(got) != 2 || got[0].Branches != 2 || got[0].File != retry || !slices.Equal(got[0].Family, []string{root}) {
		t.Fatalf("list from the cache %+v, want %+v", got, want)
	}

	// A file changed since the cache was written is read again.
	writeSession(t, dir, "-p", "other.jsonl", "o", "/p", "changed", now.Add(2*time.Minute))
	y, reads := countingIndex()
	y.Load(cache)
	if got := y.List(0); reads.Load() != 1 || got[0].Preview != "changed" {
		t.Errorf("after a change: %d parsed, list %q", reads.Load(), previews(got))
	}

	// A cache of another version is ignored.
	writeFile(t, cache, `{"version":0,"files":[{"path":"x.jsonl","ok":true}]}`)
	z, reads := countingIndex()
	z.Load(cache)
	if got := z.List(0); reads.Load() != 3 || len(got) != 2 {
		t.Errorf("old cache: %d parsed, list %q", reads.Load(), previews(got))
	}
}

func TestIndexSkipsUnreadableFiles(t *testing.T) {
	fakeHome(t)
	dir := AgentDir("")
	writeSession(t, dir, "-p", "a.jsonl", "a", "/p", "fine", time.Now())
	writeFile(t, filepath.Join(dir, "sessions", "-p", "broken.jsonl"), "\x00\x01 not json\n{\"type\":")
	writeFile(t, filepath.Join(dir, "sessions", "-p", "empty.jsonl"), "")
	if got := previews(NewSessionIndex().List(0)); !slices.Equal(got, []string{"a.jsonl fine"}) {
		t.Fatalf("list %q", got)
	}
}

func TestIndexRefreshReportsChanges(t *testing.T) {
	fakeHome(t)
	dir := AgentDir("")
	x := NewSessionIndex()
	if !x.Refresh() {
		t.Error("the first refresh changes the list")
	}
	if x.Refresh() {
		t.Error("nothing changed")
	}
	writeSession(t, dir, "-p", "a.jsonl", "a", "/p", "hi", time.Now())
	if !x.Refresh() {
		t.Error("a new session changes the list")
	}
	if dirs := x.Dirs(); len(dirs) != 2 {
		t.Errorf("dirs %q: want the sessions folder and its project", dirs)
	}
}
