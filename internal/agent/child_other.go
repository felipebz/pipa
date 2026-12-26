//go:build !unix

package agent

import (
	"errors"
	"os/exec"
)

// ownGroup leaves the command as it is: process groups are Unix's. On
// Windows the processTree ends what omp started.
func ownGroup(*exec.Cmd) {}

// ownSession leaves it too: HideConsole gives the command a console nobody sees.
func ownSession(*exec.Cmd) {}

// terminate kills the child; processTree ends its descendants.
func (c *child) terminate() error {
	if c.exitedWithin(0) {
		return nil
	}
	_ = c.cmd.Process.Kill()
	if !c.exitedWithin(stopGrace) {
		return errors.New("omp survived Kill")
	}
	return nil
}
