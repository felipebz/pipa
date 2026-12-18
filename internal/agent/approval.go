package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"slices"
	"strings"
	"time"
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
// mode (ApprovalMode) is not part of it.
func (t *Tab) ProfileApprovalMode(ctx context.Context) (string, error) {
	out, err := t.config(ctx, "get", "tools.approvalMode", "--json")
	if err != nil {
		return "", err
	}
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
	exe := t.opts.Executable
	if exe == "" {
		exe = "omp"
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, append([]string{"config"}, args...)...)
	cmd.Dir = t.Cwd
	// The tab's profile, also when it came from a --profile in ExtraArgs.
	cmd.Env = append(append(os.Environ(), t.opts.Env...), "OMP_PROFILE="+t.Profile)
	HideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		msg := err.Error()
		if ee, ok := err.(*exec.ExitError); ok && len(ee.Stderr) > 0 {
			msg = strings.TrimSpace(string(ee.Stderr))
		}
		return nil, fmt.Errorf("omp config %s: %s", args[0], msg)
	}
	return out, nil
}
