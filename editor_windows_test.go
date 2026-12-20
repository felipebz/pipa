package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A file name that would run a command if cmd.exe parsed it bare reaches the
// script as one argument, and runs nothing.
func TestBatchEditorRunsNothing(t *testing.T) {
	dir := t.TempDir()
	script := filepath.Join(dir, "ed.cmd")
	if err := os.WriteFile(script, []byte("@echo off\r\n>\"%~dp0args.txt\" echo %*\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	file := `C:\R&D (1)\a^b & type nul > "` + filepath.Join(dir, "ran") + `".go`
	// The quote in it is refused; without it, & and > stay text.
	if _, err := editorProcess(script, []string{file}); err == nil {
		t.Fatal("a quote got through")
	}
	file = `C:\R&D (1)\a^b & type nul > ` + filepath.Join(dir, "ran") + `.go:3:1`
	cmd, err := editorProcess(script, []string{"-g", file})
	if err != nil {
		t.Fatal(err)
	}
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, out)
	}
	got, err := os.ReadFile(filepath.Join(dir, "args.txt"))
	if err != nil {
		t.Fatal(err)
	}
	if want := `"-g" "` + file + `"`; strings.TrimSpace(string(got)) != want {
		t.Errorf("args: %s, want %s", got, want)
	}
	if _, err := os.Stat(filepath.Join(dir, "ran.go:3:1")); err == nil {
		t.Error("the file name ran a command")
	}
	if _, err := os.Stat(filepath.Join(dir, "ran")); err == nil {
		t.Error("the file name ran a command")
	}
}
