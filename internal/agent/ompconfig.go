package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"
)

// ConfigEntry is one omp setting as `omp config list --json` gives it, with
// what only the other forms of that command say: the choices of an enum, and
// the value a layer sets. Nothing about a key is known here beyond that.
type ConfigEntry struct {
	ID          string `json:"id"`
	Type        string `json:"type"`
	Description string `json:"description"`
	// Value is the effective value (null with HasValue false when there is none).
	Value    json.RawMessage `json:"value"`
	HasValue bool            `json:"hasValue"`
	// Redacted: a credential that is set; omp does not print it.
	Redacted bool `json:"redacted"`
	// Options are the values of an enum, as omp lists them.
	Options []string `json:"options"`
	// Set says the scope's layer sets the key; Layer is its value as written there.
	Set   bool            `json:"set"`
	Layer json.RawMessage `json:"layer"`
}

// ConfigList is every omp setting, for a scope.
type ConfigList struct {
	Scope   string        `json:"scope"`
	Entries []ConfigEntry `json:"entries"`
}

const configTimeout = 60 * time.Second

// configEnv is the profile omp reads: a --profile in ExtraArgs wins, as in Accounts.
func configEnv(opts Options) []string {
	profile, fromArgs := ProfileArg(opts.ExtraArgs)
	if !fromArgs {
		profile = opts.Profile
	}
	return append(slices.Clip(opts.Env), "OMP_PROFILE="+profile)
}

// ListConfig reads omp's settings for a scope, "user" (the profile's config.yml)
// or "project" (the folder's .omp, which dir names; "" has none): the effective
// values of all of them, and for each whether the scope's layer sets it. The
// choices of an enum are what `omp config list` prints after it.
func ListConfig(ctx context.Context, opts Options, dir, scope string) (ConfigList, error) {
	layer := "global"
	switch scope {
	case "user":
	case "project":
		if dir == "" {
			return ConfigList{}, errors.New("a project scope needs a folder")
		}
		layer = "project"
	default:
		return ConfigList{}, fmt.Errorf("unknown scope %q", scope)
	}
	if dir == "" || scope == "user" {
		// The user's settings read apart from any project's.
		dir = os.TempDir()
	}
	env := configEnv(opts)
	run := func(args ...string) ([]byte, error) {
		return runCLI(ctx, opts.Executable, dir, env, configTimeout, append([]string{"config", "list"}, args...)...)
	}
	var (
		wg                     sync.WaitGroup
		all, layered, human    []byte
		allErr, layerErr, hErr error
	)
	wg.Add(3)
	go func() { defer wg.Done(); all, allErr = run("--json") }()
	go func() { defer wg.Done(); layered, layerErr = run("--json", "--scope", layer) }()
	go func() { defer wg.Done(); human, hErr = run() }()
	wg.Wait()
	if err := errors.Join(allErr, layerErr); err != nil {
		return ConfigList{}, err
	}
	entries, err := parseConfigList(all)
	if err != nil {
		return ConfigList{}, err
	}
	set, err := parseConfigList(layered)
	if err != nil {
		return ConfigList{}, err
	}
	written := make(map[string]json.RawMessage, len(set))
	for _, e := range set {
		written[e.ID] = e.Value
	}
	// The choices are a nicety: a list that does not read leaves an enum a text field.
	var options map[string][]string
	if hErr == nil {
		options = parseConfigOptions(human)
	}
	for i := range entries {
		e := &entries[i]
		if v, ok := written[e.ID]; ok {
			e.Set, e.Layer = true, v
		}
		if e.Type == "enum" {
			e.Options = options[e.ID]
		}
	}
	return ConfigList{Scope: scope, Entries: entries}, nil
}

// parseConfigList reads `omp config list --json`: an object of id to
// {value, type, description}, in the order omp wrote it.
func parseConfigList(data []byte) ([]ConfigEntry, error) {
	dec := json.NewDecoder(strings.NewReader(string(data)))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, errors.New("omp config list: not a JSON object")
	}
	var out []ConfigEntry
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return nil, err
		}
		id, _ := tok.(string)
		var raw struct {
			Value       json.RawMessage `json:"value"`
			Type        string          `json:"type"`
			Description string          `json:"description"`
			Redacted    bool            `json:"redacted"`
		}
		if err := dec.Decode(&raw); err != nil {
			return nil, fmt.Errorf("omp config list: %s: %w", id, err)
		}
		e := ConfigEntry{ID: id, Type: raw.Type, Description: raw.Description, Redacted: raw.Redacted, Value: raw.Value, HasValue: len(raw.Value) > 0}
		if !e.HasValue {
			e.Value = json.RawMessage("null")
		}
		out = append(out, e)
	}
	return out, nil
}

var (
	ansi      = regexp.MustCompile(`\x1b\[[0-9;]*m`)
	humanLine = regexp.MustCompile(`^\s+(\S+) = .* \(([^()]*)\)$`)
)

// parseConfigOptions reads the choices of each enum in `omp config list`:
// every line ends with the setting's type, or for an enum its values as (a|b|c).
func parseConfigOptions(human []byte) map[string][]string {
	out := map[string][]string{}
	for _, line := range strings.Split(ansi.ReplaceAllString(string(human), ""), "\n") {
		m := humanLine.FindStringSubmatch(strings.TrimRight(line, "\r"))
		if m == nil {
			continue
		}
		switch m[2] {
		case "number", "boolean", "array", "record", "string":
			continue
		}
		out[m[1]] = strings.Split(m[2], "|")
	}
	return out
}

// SetConfig writes a setting with `omp config set`, which parses the value as the setting's
// type and writes the profile's config.yml. omp's own words come back as the error.
func SetConfig(ctx context.Context, opts Options, key, value string) error {
	return configWrite(ctx, opts, "set", key, value)
}

// ResetConfig removes a setting from the profile's config.yml, so it follows the default again.
func ResetConfig(ctx context.Context, opts Options, key string) error {
	return configWrite(ctx, opts, "reset", key)
}

func configWrite(ctx context.Context, opts Options, action string, args ...string) error {
	// After "--": a value may start with "-".
	cmd := append([]string{"config", action, "--"}, args...)
	_, err := runCLI(ctx, opts.Executable, os.TempDir(), configEnv(opts), configTimeout, cmd...)
	if err != nil {
		// runCLI says "omp config <action>: <omp's stderr>"; the stderr is what the screen shows.
		return errors.New(strings.TrimPrefix(strings.TrimPrefix(err.Error(), "omp config "+action+": "), "Error: "))
	}
	return nil
}
