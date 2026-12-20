package winexec

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// omp from npm is omp.cmd, and a session it resumes sits in a folder named
// after the project's: a project "x&pwn&" holding a pwn.cmd, which cmd.exe
// would run from the working directory if it parsed the path bare. The path
// reaches the script whole, by a bare name too, and nothing else runs.
func TestABatchScriptGetsAnArgumentWithAmpersandsWhole(t *testing.T) {
	base := t.TempDir()
	project := filepath.Join(base, "x&pwn&")
	bin := filepath.Join(base, "bin")
	for _, d := range []string{project, bin} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	ran := filepath.Join(base, "ran.txt")
	if err := os.WriteFile(filepath.Join(project, "pwn.cmd"), []byte("@echo ran> \""+ran+"\"\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	argsFile := filepath.Join(base, "args.txt")
	if err := os.WriteFile(filepath.Join(bin, "omp.cmd"), []byte("@echo off\r\n>\""+argsFile+"\" echo %*\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	session := filepath.Join(base, "sessions", "--C-work-x&pwn&--", "s(1)^.jsonl")

	for _, exe := range []string{filepath.Join(bin, "omp.cmd"), "omp"} {
		os.Remove(argsFile)
		cmd, err := Command(context.Background(), exe, "--resume", session)
		if err != nil {
			t.Fatal(err)
		}
		cmd.Dir = project
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v: %s", exe, err, out)
		}
		got, err := os.ReadFile(argsFile)
		if err != nil {
			t.Fatalf("%s: the script did not run: %v", exe, err)
		}
		if want := `"--resume" "` + session + `"`; strings.TrimSpace(string(got)) != want {
			t.Errorf("%s: args %s, want %s", exe, got, want)
		}
		if _, err := os.Stat(ran); err == nil {
			t.Fatalf("%s: pwn.cmd ran", exe)
		}
	}
}
