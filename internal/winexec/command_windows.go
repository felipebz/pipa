package winexec

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

// Command is exec.CommandContext(ctx, exe, args...), except that a batch
// script runs through cmd.exe with each argument quoted for it; an argument
// quoting cannot protect is an error, and nothing runs. A bare name is looked
// up first, as os/exec would: "omp" may be npm's omp.cmd.
func Command(ctx context.Context, exe string, args ...string) (*exec.Cmd, error) {
	if p, err := exec.LookPath(exe); err == nil {
		exe = p
	}
	if !isBatch(exe) {
		return exec.CommandContext(ctx, exe, args...), nil
	}
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	shell := filepath.Join(root, "System32", "cmd.exe")
	line, err := batchCommandLine(shell, exe, args)
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, shell)
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: line}
	return cmd, nil
}
