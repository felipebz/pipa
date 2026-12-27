package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"slices"
	"strings"
	"time"

	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/felipebz/pipa/internal/winexec"
)

// ApprovalModes are omp's tools.approvalMode values, from asking the most to
// asking the least.
var ApprovalModes = []string{"always-ask", "always-ask-cached", "write", "yolo"}

// ValidApprovalMode reports whether omp accepts mode for tools.approvalMode.
func ValidApprovalMode(mode string) bool {
	return slices.Contains(ApprovalModes, mode)
}

// ProfileApprovalMode is the tools.approvalMode omp reads for the tab: its
// profile's config.yml, under the project's in the tab's folder. A tab's own
// mode (ApprovalMode) is not part of it. On a Host it is the one read as omp
// last started there, and unknown once it works in another folder: a change to
// the config since is not known.
func (t *Tab) ProfileApprovalMode(ctx context.Context) (string, error) {
	if t.Host != "" {
		t.mu.Lock()
		defer t.mu.Unlock()
		return approvalModeOf([]byte(t.hostMode))
	}
	out, err := t.config(ctx, "get", "tools.approvalMode", "--json")
	if err != nil {
		return "", err
	}
	return approvalModeOf(out)
}

// approvalModeOf reads what omp config get says of it.
func approvalModeOf(out []byte) (string, error) {
	var r struct {
		Value string `json:"value"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		return "", fmt.Errorf("omp config get: %w", err)
	}
	if !ValidApprovalMode(r.Value) {
		return "", fmt.Errorf("omp config get: unknown approval mode %q", r.Value)
	}
	return r.Value, nil
}

// SetProfileApprovalMode writes mode to the config.yml of the tab's profile.
// omp processes of that profile pick it up on their own, except those with a
// mode of their own.
func (t *Tab) SetProfileApprovalMode(ctx context.Context, mode string) error {
	if !ValidApprovalMode(mode) {
		return fmt.Errorf("unknown approval mode %q", mode)
	}
	_, err := t.config(ctx, "set", "tools.approvalMode", mode)
	return err
}

// config runs omp config in the tab's folder and profile.
func (t *Tab) config(ctx context.Context, args ...string) ([]byte, error) {
	return t.cli(ctx, append([]string{"config"}, args...)...)
}

// cli runs an omp command that answers and exits in the tab's folder and profile.
func (t *Tab) cli(ctx context.Context, args ...string) ([]byte, error) {
	cwd := t.Cwd()
	if err := CheckFolder(cwd); err != nil {
		return nil, err
	}
	// The tab's profile, also when it came from a --profile in ExtraArgs.
	env := append(slices.Clip(t.opts.Env), "OMP_PROFILE="+t.Profile)
	return runCLI(ctx, t.opts.Executable, cwd, env, 30*time.Second, args...)
}

// runCLI runs an omp command that answers and exits, in dir with env added,
// and returns what it printed, also when it failed. A failure carries what it
// printed to stderr, the line that says why first, or how it ended.
func runCLI(ctx context.Context, exe, dir string, env []string, timeout time.Duration, args ...string) ([]byte, error) {
	if exe == "" {
		exe = "omp"
	}
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd, err := winexec.Command(ctx, exe, args...)
	if err != nil {
		return nil, err
	}
	cmd.Dir = dir
	cmd.Env = append(sysenv.Environ(), env...)
	HideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		msg := err.Error()
		if ee, ok := err.(*exec.ExitError); ok && len(ee.Stderr) > 0 {
			msg = errorFirst(string(ee.Stderr))
		}
		return out, fmt.Errorf("omp %s: %s", strings.Join(args[:min(2, len(args))], " "), msg)
	}
	return out, nil
}
