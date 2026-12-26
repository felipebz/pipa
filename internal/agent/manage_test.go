package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// sessionWithArtifacts writes a top-level session of the work profile with a
// subagent transcript, two leftover backups and a neighbour that only shares
// the name's start. It returns the session file.
func sessionWithArtifacts(t *testing.T, home string) string {
	t.Helper()
	agentDir := filepath.Join(home, ".omp", "profiles", "work", "agent")
	file := writeSession(t, agentDir, "-proj", "s1.jsonl", "s1", filepath.Join(home, "proj"), "hello", time.Now())
	writeFile(t, filepath.Join(agentDir, "sessions", "-proj", "s1", "Sub.jsonl"), "{}\n")
	writeFile(t, file+".123.bak", "{}\n")
	writeFile(t, file+".456.bak", "{}\n")
	writeSession(t, agentDir, "-proj", "s10.jsonl", "s10", filepath.Join(home, "proj"), "other", time.Now())
	return file
}

func TestDeleteSessionRemovesArtifactsAndBackups(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	if err := DeleteSession(file, os.RemoveAll); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Dir(file)
	entries, _ := os.ReadDir(dir)
	var left []string
	for _, e := range entries {
		left = append(left, e.Name())
	}
	if strings.Join(left, ",") != "s10.jsonl" {
		t.Fatalf("left in the folder: %q", left)
	}
	// Deleting again is not an error: the conversation is gone either way.
	if err := DeleteSession(file, os.RemoveAll); err != nil {
		t.Fatalf("second delete: %v", err)
	}
}

// The session goes where remove takes it (the trash): its file first, then
// its artifacts folder and its backups, each one whole and nothing deleted
// here. One that remove refuses stays as it was, with all it has.
func TestDeleteSessionHandsEachPartToRemove(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	dir := filepath.Dir(file)
	names := func() string {
		entries, _ := os.ReadDir(dir)
		var out []string
		for _, e := range entries {
			out = append(out, e.Name())
		}
		return strings.Join(out, ",")
	}
	all := names()

	refused := errors.New("no trash here")
	var asked []string
	err := DeleteSession(file, func(path string) error {
		asked = append(asked, filepath.Base(path))
		return refused
	})
	if !errors.Is(err, refused) || strings.Join(asked, ",") != "s1.jsonl" || names() != all {
		t.Fatalf("refused: %v, asked for %q, left %q", err, asked, names())
	}

	trashed := t.TempDir()
	asked = nil
	err = DeleteSession(file, func(path string) error {
		asked = append(asked, filepath.Base(path))
		return os.Rename(path, filepath.Join(trashed, filepath.Base(path)))
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(asked, ","); got != "s1.jsonl,s1,s1.jsonl.123.bak,s1.jsonl.456.bak" {
		t.Errorf("handed to remove: %q", got)
	}
	if names() != "s10.jsonl" {
		t.Errorf("left in the folder: %q", names())
	}
	if _, err := os.Stat(filepath.Join(trashed, "s1", "Sub.jsonl")); err != nil {
		t.Errorf("the artifacts folder did not go whole: %v", err)
	}
}

func TestDeleteSessionRefusesOtherFiles(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	outside := filepath.Join(home, "notes.jsonl")
	writeFile(t, outside, "{}\n")
	for _, f := range []string{
		outside,
		filepath.Join(filepath.Dir(file), "s1", "Sub.jsonl"),     // a subagent transcript
		filepath.Join(filepath.Dir(file), "..", "..", "x.jsonl"), // above sessions/
		strings.TrimSuffix(file, ".jsonl"),                       // the artifacts folder
		"s1.jsonl",                                               // relative
	} {
		if err := DeleteSession(f, os.RemoveAll); err == nil {
			t.Errorf("deleted %s", f)
		}
	}
	for _, f := range []string{outside, file, filepath.Join(filepath.Dir(file), "s1", "Sub.jsonl")} {
		if _, err := os.Stat(f); err != nil {
			t.Errorf("%s is gone: %v", f, err)
		}
	}
}

// A name whose part before .jsonl is empty or a dot would make the artifacts
// folder the project's folder or the sessions folder itself, and on Windows
// one ending in a dot or a space would be s1's: refused, whether the file
// exists (a crafted session omp's index lists) or not.
func TestDeleteSessionRefusesNamesThatCollapseToAFolder(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	agentDir := filepath.Join(home, ".omp", "profiles", "work", "agent")
	other := writeSession(t, agentDir, "-other", "o.jsonl", "o", filepath.Join(home, "other"), "hi", time.Now())
	for _, name := range []string{".jsonl", "..jsonl", "...jsonl", "s1..jsonl", "s1 .jsonl"} {
		for _, exists := range []bool{false, true} {
			crafted := filepath.Join(filepath.Dir(file), name)
			if exists {
				writeSession(t, agentDir, "-proj", name, "x", filepath.Join(home, "proj"), "x", time.Now())
			}
			if err := DeleteSession(crafted, os.RemoveAll); err == nil {
				t.Errorf("deleted %s (existing: %v)", name, exists)
			}
			for _, f := range []string{file, other, filepath.Join(filepath.Dir(file), "s1", "Sub.jsonl")} {
				if _, err := os.Stat(f); err != nil {
					t.Fatalf("%s (existing: %v) took %s with it", name, exists, f)
				}
			}
		}
	}
}

func fakeOptions(t *testing.T, env ...string) (Options, string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	return Options{Executable: exe, Env: append([]string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}, env...)}, dir
}

// No omp opens the conversation: it would record that plan mode is off.
func TestRenameSessionDoesNotOpenIt(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	opts, dir := fakeOptions(t)
	got, err := RenameSession(context.Background(), opts, file, "  New name ")
	if err != nil || got != "New name" {
		t.Fatalf("%q, %v", got, err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "renamed")); string(b) != "work "+file+" New name "+filepath.Join(home, "proj") {
		t.Errorf("omp was asked %q", b)
	}
	if n := launches(t, dir); n != 0 {
		t.Errorf("%d omp served", n)
	}

	opts, _ = fakeOptions(t, "PIPA_FAKE_OWNED=1")
	if _, err := RenameSession(context.Background(), opts, file, "New name"); !errors.Is(err, ErrSessionInUse) {
		t.Errorf("open in another omp: %v", err)
	}
}

// omp without a model to use ends with an error after the rename is done.
func TestRenameSessionThatOmpEndsBadlyAfter(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	opts, _ := fakeOptions(t, "PIPA_FAKE_OMP=nomodel")
	if got, err := RenameSession(context.Background(), opts, file, "New name"); err != nil || got != "New name" {
		t.Errorf("%q, %v", got, err)
	}
	opts, _ = fakeOptions(t, "PIPA_FAKE_OMP=dead")
	if _, err := RenameSession(context.Background(), opts, file, "New name"); err == nil || !strings.Contains(err.Error(), "cannot start") {
		t.Errorf("omp that does not start: %v", err)
	}
}

func TestRenameSessionRefusesBadInput(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	opts, dir := fakeOptions(t)
	if _, err := RenameSession(context.Background(), opts, file, "   "); err == nil {
		t.Error("renamed to an empty title")
	}
	if _, err := RenameSession(context.Background(), opts, filepath.Join(filepath.Dir(file), "s1", "Sub.jsonl"), "x"); err == nil {
		t.Error("renamed a subagent transcript")
	}
	if _, err := os.Stat(filepath.Join(dir, "renamed")); err == nil {
		t.Error("started omp for a refused rename")
	}
}
