//go:build unix

package agent

import (
	"errors"
	"fmt"
	"os/exec"
	"syscall"
	"time"
)

// ownGroup puts the child in a process group of its own, which its end
// reaches whole: the commands omp runs too.
func ownGroup(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setpgid = true
}

// ownSession puts an ssh in a session of its own, and so in such a group:
// without a terminal, it cannot ask anything on the one pipa was started from.
func ownSession(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
	cmd.SysProcAttr.Setsid = true
}

// terminate ends the child and every process in its group: SIGTERM, then
// SIGKILL to what is left after stopGrace.
func (c *child) terminate() error {
	// Setpgid and Setsid make the child's PID its group's.
	group := -c.cmd.Process.Pid
	gone := func() bool { return errors.Is(syscall.Kill(group, 0), syscall.ESRCH) }
	if c.exitedWithin(0) && gone() {
		return nil
	}
	_ = syscall.Kill(group, syscall.SIGTERM)
	if c.exitedWithin(stopGrace) && gone() {
		return nil
	}
	_ = syscall.Kill(group, syscall.SIGKILL)
	if !c.exitedWithin(stopGrace) {
		return errors.New("omp survived SIGKILL")
	}
	for deadline := time.Now().Add(stopGrace); !gone(); time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			return fmt.Errorf("process group %d still has members after SIGKILL", -group)
		}
	}
	return nil
}
