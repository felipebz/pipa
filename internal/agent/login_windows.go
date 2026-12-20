package agent

import "os/exec"

// group is a no-op on Windows: the process tree (a job object) ends what omp started.
func group(*exec.Cmd) {}

func killGroup(cmd *exec.Cmd) {
	if cmd.Process != nil {
		_ = cmd.Process.Kill()
	}
}
