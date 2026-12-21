package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeExport is omp --export <session> <output>: it leaves its arguments, the
// profile it ran under and the folder in dir, and writes a page at the output,
// or says why not when PIPA_FAKE_EXPORT_FAIL is set.
func fakeExport(dir string, args []string) int {
	cwd, _ := os.Getwd()
	_ = os.WriteFile(filepath.Join(dir, "export-call"), []byte(fmt.Sprintf("%q|%s|%s", args, os.Getenv("OMP_PROFILE"), cwd)), 0o644)
	if why := os.Getenv("PIPA_FAKE_EXPORT_FAIL"); why != "" {
		fmt.Fprintln(os.Stderr, "Error: "+why)
		return 1
	}
	if len(args) != 2 {
		fmt.Fprintln(os.Stderr, "Error: no output")
		return 1
	}
	if err := os.WriteFile(args[1], []byte("<html>"+filepath.Base(args[0])+"</html>"), 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "Error: "+err.Error())
		return 1
	}
	fmt.Println("Exported to: " + args[1])
	return 0
}

func TestExportSessionGivesOmpTheSessionAndTheOutputAndWritesNothingElse(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	opts, dir := fakeOptions(t)
	out := filepath.Join(t.TempDir(), "page.html")
	if err := ExportSession(context.Background(), opts, file, out); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(out); string(b) != "<html>s1.jsonl</html>" {
		t.Errorf("page %q", b)
	}
	call, _ := os.ReadFile(filepath.Join(dir, "export-call"))
	parts := strings.Split(string(call), "|")
	// omp is given the file and where to write: without the second it would write where it runs.
	if want := fmt.Sprintf("[%q %q]", file, out); parts[0] != want {
		t.Errorf("arguments %s, want %s", parts[0], want)
	}
	// The session's profile, and not the folder of the tab or of pipa.
	if parts[1] != "work" || filepath.Clean(parts[2]) != filepath.Clean(os.TempDir()) {
		t.Errorf("profile and folder %q %q", parts[1], parts[2])
	}
}

func TestExportSessionSaysOmpsWordsWhenItFails(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	opts, _ := fakeOptions(t, "PIPA_FAKE_EXPORT_FAIL=Session file is empty")
	err := ExportSession(context.Background(), opts, file, filepath.Join(t.TempDir(), "page.html"))
	if err == nil || err.Error() != "Session file is empty" {
		t.Errorf("error %v", err)
	}
}

func TestExportSessionRefusesWhatIsNotASavedSessionOrNotAnAbsoluteOutput(t *testing.T) {
	home := fakeHome(t)
	file := sessionWithArtifacts(t, home)
	opts, dir := fakeOptions(t)
	outside := filepath.Join(t.TempDir(), "elsewhere.jsonl")
	if err := os.WriteFile(outside, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, f := range []string{outside, "--help", "relative.jsonl", filepath.Join(filepath.Dir(file), "gone.jsonl")} {
		if err := ExportSession(context.Background(), opts, f, filepath.Join(t.TempDir(), "p.html")); err == nil {
			t.Errorf("exported %q", f)
		}
	}
	if err := ExportSession(context.Background(), opts, file, "-oops.html"); err == nil {
		t.Error("exported to a path that omp could read as an option")
	}
	if _, err := os.Stat(filepath.Join(dir, "export-call")); err == nil {
		t.Error("omp ran for something it should not have")
	}
}

func TestSessionIDIsWhatFollowsTheTimestampInTheFileName(t *testing.T) {
	for file, want := range map[string]string{
		"/s/2026-12-19T22-00-00-000Z_01a28b78-9c43-736e-be2f-3a23689883ce.jsonl": "01a28b78-9c43-736e-be2f-3a23689883ce",
		"/s/plain.jsonl":      "plain",
		"/s/ends_with_.jsonl": "ends_with_",
	} {
		if got := SessionID(file); got != want {
			t.Errorf("%s: %q, want %q", file, got, want)
		}
	}
}
