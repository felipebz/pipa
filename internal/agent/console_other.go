//go:build !windows

package agent

import "os/exec"

// HideConsole is a no-op outside Windows.
func HideConsole(*exec.Cmd) {}
