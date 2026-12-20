//go:build !windows

package main

import (
	"os/exec"

	"github.com/felipebz/pipa/internal/sysenv"
)

// editorProcess runs exe with args, no shell in between.
func editorProcess(exe string, args []string) (*exec.Cmd, error) {
	cmd := exec.Command(exe, args...)
	cmd.Env = sysenv.Environ()
	return cmd, nil
}
