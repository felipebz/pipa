package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strconv"
	"time"
)

// hideThinkingKey is omp's setting for Ctrl+T in its TUI: replies show their
// thinking blocks or not. It changes only what shows; over RPC omp streams
// and stores the thinking either way.
const hideThinkingKey = "hideThinkingBlock"

// HideThinking reads hideThinkingBlock in profile, with env added to omp's.
func HideThinking(ctx context.Context, exe, profile string, env ...string) (bool, error) {
	out, err := profileConfig(ctx, exe, profile, env, "get", hideThinkingKey, "--json")
	if err != nil {
		return false, err
	}
	var r struct {
		Value bool `json:"value"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		return false, fmt.Errorf("omp config get: %w", err)
	}
	return r.Value, nil
}

// SetHideThinking writes hideThinkingBlock to profile's config.
func SetHideThinking(ctx context.Context, exe, profile string, on bool, env ...string) error {
	_, err := profileConfig(ctx, exe, profile, env, "set", hideThinkingKey, strconv.FormatBool(on))
	return err
}

// profileConfig runs omp config in profile, away from any project folder: the
// setting is the profile's, the same for every tab of it.
func profileConfig(ctx context.Context, exe, profile string, env []string, args ...string) ([]byte, error) {
	env = append(slices.Clip(env), "OMP_PROFILE="+profile)
	return runCLI(ctx, exe, os.TempDir(), env, 30*time.Second, append([]string{"config"}, args...)...)
}
