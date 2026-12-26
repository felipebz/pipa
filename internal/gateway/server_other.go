//go:build !linux

package gateway

import (
	"os"
	"os/exec"
)

// Supported is false here. Windows has no signal that asks the broker to end:
// killed while it renews a login, it loses it. Other systems do not end it
// when pipa is killed.
const Supported = false

func run(cmd *exec.Cmd, wait func()) error {
	if err := cmd.Start(); err != nil {
		return err
	}
	go wait()
	return nil
}

func terminate(p *os.Process) { _ = p.Kill() }

func running(int) bool { return true }
