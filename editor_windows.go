package main

import (
	"context"
	"os/exec"
	"syscall"

	"github.com/felipebz/pipa/internal/winexec"
)

const createNoWindow = 0x08000000

// editorProcess runs exe with args; a .cmd or .bat (code.cmd, the JetBrains
// Toolbox scripts) through cmd.exe with each argument quoted for it
// (winexec). Neither shows a console window.
func editorProcess(exe string, args []string) (*exec.Cmd, error) {
	cmd, err := winexec.Command(context.Background(), exe, args...)
	if err != nil {
		return nil, err
	}
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.CreationFlags |= createNoWindow
	return cmd, nil
}
