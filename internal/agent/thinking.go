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

// omp's settings for how a model's thinking comes and shows, on or off, by
// profile.
const (
	// hideThinkingKey is Ctrl+T in omp's TUI: replies show their thinking
	// blocks or not. It changes only what shows; over RPC omp streams and
	// stores the thinking either way.
	hideThinkingKey = "hideThinkingBlock"
	// thinkingTitlesKey asks Claude for short titles of what it is doing in
	// place of a summary of its thinking, which does not come then. An omp
	// that runs reads its config again as it changes, and the setting at each
	// request to the model, so a conversation follows it without a restart.
	thinkingTitlesKey = "thinkingTitles"
)

// HideThinking reads hideThinkingBlock in profile, with env added to omp's.
func HideThinking(ctx context.Context, exe, profile string, env ...string) (bool, error) {
	return profileSwitch(ctx, exe, profile, hideThinkingKey, env)
}

// SetHideThinking writes hideThinkingBlock to profile's config.
func SetHideThinking(ctx context.Context, exe, profile string, on bool, env ...string) error {
	return setProfileSwitch(ctx, exe, profile, hideThinkingKey, on, env)
}

// ThinkingTitles reads thinkingTitles in profile, with env added to omp's.
func ThinkingTitles(ctx context.Context, exe, profile string, env ...string) (bool, error) {
	return profileSwitch(ctx, exe, profile, thinkingTitlesKey, env)
}

// SetThinkingTitles writes thinkingTitles to profile's config.
func SetThinkingTitles(ctx context.Context, exe, profile string, on bool, env ...string) error {
	return setProfileSwitch(ctx, exe, profile, thinkingTitlesKey, on, env)
}

// profileSwitch reads a boolean setting of profile.
func profileSwitch(ctx context.Context, exe, profile, key string, env []string) (bool, error) {
	out, err := profileConfig(ctx, exe, profile, env, "get", key, "--json")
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

// setProfileSwitch writes a boolean setting to profile's config.
func setProfileSwitch(ctx context.Context, exe, profile, key string, on bool, env []string) error {
	_, err := profileConfig(ctx, exe, profile, env, "set", key, strconv.FormatBool(on))
	return err
}

// profileConfig runs omp config in profile, away from any project folder: the
// setting is the profile's, the same for every tab of it.
func profileConfig(ctx context.Context, exe, profile string, env []string, args ...string) ([]byte, error) {
	env = append(slices.Clip(env), "OMP_PROFILE="+profile)
	return runCLI(ctx, exe, os.TempDir(), env, 30*time.Second, append([]string{"config"}, args...)...)
}
