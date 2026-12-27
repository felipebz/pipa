package changes

import (
	"os/exec"
	"sync/atomic"
)

// stub is what macOS has for git until Apple's developer tools are installed:
// each run of it opens a dialog that offers to install them.
const stub = "/usr/bin/git"

var installed atomic.Bool

// gitMissing says git is not installed, without running the stub.
func gitMissing() error {
	if installed.Load() {
		return nil
	}
	exe, err := exec.LookPath("git")
	if err != nil {
		return err
	}
	if exe == stub && exec.Command("/usr/bin/xcode-select", "-p").Run() != nil {
		return &exec.Error{Name: "git", Err: exec.ErrNotFound}
	}
	installed.Store(true)
	return nil
}
