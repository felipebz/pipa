//go:build !windows

package winexec

import (
	"context"
	"os/exec"
)

// Command is exec.CommandContext(ctx, exe, args...): outside Windows no
// shell sits between pipa and a script.
func Command(ctx context.Context, exe string, args ...string) (*exec.Cmd, error) {
	return exec.CommandContext(ctx, exe, args...), nil
}
