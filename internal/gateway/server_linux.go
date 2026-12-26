package gateway

import (
	"os"
	"os/exec"
	"runtime"
	"syscall"
)

// Supported says whether the servers can be ended safely here: asked to, for a
// renewal to be saved, and also when pipa is killed.
const Supported = true

// run starts cmd and has wait called to reap it. The kernel asks it to end when
// the thread that started it does, whatever became of pipa: that thread stays
// until then, so it is pipa's own end that counts.
func run(cmd *exec.Cmd, wait func()) error {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGTERM}
	started := make(chan error)
	go func() {
		// Never unlocked: the thread ends with this.
		runtime.LockOSThread()
		err := cmd.Start()
		started <- err
		if err == nil {
			wait()
		}
	}()
	return <-started
}

func terminate(p *os.Process) { _ = p.Signal(syscall.SIGTERM) }

func running(pid int) bool { return syscall.Kill(pid, 0) != syscall.ESRCH }
