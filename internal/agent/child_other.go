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

// terminate ends the child, whose stdin is closed: omp exits by itself then,
// once it has written to the session where it was, and is killed when it has
// not after stopGrace. An ssh had its time already, in Close. processTree,
// closed after this, ends the descendants.
func (c *child) terminate() error {
	grace := stopGrace
	if c.remote {
		grace = 0
	}
	if c.exitedWithin(grace) {
		return nil
	}
	_ = c.cmd.Process.Kill()
	if !c.exitedWithin(stopGrace) {
		return errors.New("omp survived Kill")
	}
	return nil
}
