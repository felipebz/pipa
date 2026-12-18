//go:build !windows

package main

import "os/exec"

// editorProcess runs exe with args, no shell in between.
func editorProcess(exe string, args []string) (*exec.Cmd, error) {
	return exec.Command(exe, args...), nil
}
