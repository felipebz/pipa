package agent

import (
	"os/exec"
	"syscall"
)

// createNoWindow is CREATE_NO_WINDOW: the console app gets a headless console,
// which its own children inherit, so nothing opens a window or hands off to
// Windows Terminal.
const createNoWindow = 0x08000000

// HideConsole keeps a console program started from the GUI process from
// opening a console window.
func HideConsole(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.HideWindow = true
	cmd.SysProcAttr.CreationFlags |= createNoWindow
}
