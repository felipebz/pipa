package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"sync"
)

// modelRolesKey is omp's setting for which model each role runs on: one
// record, of role to a model ("provider/id", with ":level" for its reasoning),
// a list of them to fall back on, another role ("@slow") or a pattern.
const modelRolesKey = "modelRoles"

// omp's settings for its model presets: the presets by name, the one new
// conversations start on, and where a switch is kept ("session" leaves the
// configuration as it is).
const (
	modelPresetsKey     = "modelPresets"
	modelPresetKey      = "modelPreset"
	modelRoleStorageKey = "modelRoleStorage"
)

// ModelRoles is modelRoles as written, each value whatever it is there.
type ModelRoles struct {
	// Profile is what the profile's config.yml sets.
	Profile map[string]json.RawMessage `json:"profile"`
	// Project is what the folder's own settings set, which wins over the
	// profile's in that folder; a null there leaves the role to the profile.
	Project map[string]json.RawMessage `json:"project"`
	// Preset is the model preset in effect in the folder, whose roles are used
	// over these: new conversations start on it. "" for none, or for a name no
	// preset has, which omp ignores.
	Preset string `json:"preset"`
	// Storage is where omp keeps a change of roles or preset: "global",
	// "project" or "session"; "" when omp does not say.
	Storage string `json:"storage"`
}

// ReadModelRoles reads the roles of the profile and, with a dir, those its
// project sets; and the preset in effect there, or in the profile without a dir.
func ReadModelRoles(ctx context.Context, opts Options, dir string) (ModelRoles, error) {
	var (
		wg                              sync.WaitGroup
		profile, project                []roleValue
		preset, storage                 string
		profileErr, projectErr, listErr error
	)
	wg.Go(func() { profile, profileErr = profileRoles(ctx, opts) })
	wg.Go(func() { preset, storage, listErr = modelPreset(ctx, opts, dir) })
	if dir != "" {
		wg.Go(func() { project, projectErr = projectRoles(ctx, opts, dir) })
	}
	wg.Wait()
	if err := errors.Join(profileErr, projectErr, listErr); err != nil {
		return ModelRoles{}, err
	}
	return ModelRoles{Profile: roleMap(profile), Project: roleMap(project), Preset: preset, Storage: storage}, nil
}

// projectRoles reads the modelRoles the settings of the folder's project set.
func projectRoles(ctx context.Context, opts Options, dir string) ([]roleValue, error) {
	return projectRecord(ctx, opts, dir, modelRolesKey)
}

// projectRecord reads a record of models the settings of the folder's project set.
func projectRecord(ctx context.Context, opts Options, dir, key string) ([]roleValue, error) {
	entries, err := configList(ctx, opts, dir, "--scope", "project")
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		if e.ID == key {
			return parseRecord(key, e.Value)
		}
	}
	return nil, nil
}

// modelPreset reads the preset in effect in the folder ("" for the profile
// alone), and where omp keeps a change of it.
func modelPreset(ctx context.Context, opts Options, dir string) (name, storage string, err error) {
	if dir == "" {
		dir = os.TempDir()
	}
	entries, err := configList(ctx, opts, dir)
	if err != nil {
		return "", "", err
	}
	var presets map[string]json.RawMessage
	for _, e := range entries {
		// A value of another shape is as none, which is how omp takes it.
		switch e.ID {
		case modelPresetKey:
			_ = json.Unmarshal(e.Value, &name)
		case modelPresetsKey:
			_ = json.Unmarshal(e.Value, &presets)
		case modelRoleStorageKey:
			_ = json.Unmarshal(e.Value, &storage)
		}
	}
	if p, ok := presets[name]; !ok || string(p) == "null" {
		name = ""
	}
	return name, storage, nil
}

func configList(ctx context.Context, opts Options, dir string, args ...string) ([]ConfigEntry, error) {
	out, err := runCLI(ctx, opts.Executable, dir, configEnv(opts), configTimeout, append([]string{"config", "list", "--json"}, args...)...)
	if err != nil {
		return nil, err
	}
	return parseConfigList(out)
}

// recordMu keeps a write of a record of models from starting between another's
// read and its write, which would drop what the other set.
var recordMu sync.Mutex

// SetModelRoles gives roles of the profile their models, "" taking the role out
// so omp chooses again. omp has no command that sets one role
// (modelRoles.<role> is not a key): the record is read just before it is
// written whole, every other role as it was, whatever its value.
func SetModelRoles(ctx context.Context, opts Options, models map[string]string) error {
	for role, model := range models {
		if role == "" {
			return errors.New("a model role without a name")
		}
		if model != "" && (strings.ContainsAny(model, " \t\r\n") || !strings.Contains(model, "/")) {
			return fmt.Errorf("not a model: %q", model)
		}
	}
	return setRecord(ctx, opts, modelRolesKey, models)
}

// setRecord gives names of a record of the profile their models, "" taking the
// name out, and leaves the other entries as they are.
func setRecord(ctx context.Context, opts Options, key string, models map[string]string) error {
	recordMu.Lock()
	defer recordMu.Unlock()
	roles, err := profileRecord(ctx, opts, key)
	if err != nil {
		return err
	}
	for _, role := range slices.Sorted(maps.Keys(models)) {
		i := slices.IndexFunc(roles, func(r roleValue) bool { return r.role == role })
		if models[role] == "" {
			if i >= 0 {
				roles = slices.Delete(roles, i, i+1)
			}
			continue
		}
		value, err := json.Marshal(models[role])
		if err != nil {
			return err
		}
		if i >= 0 {
			roles[i].value = value
		} else {
			roles = append(roles, roleValue{role, value})
		}
	}
	record, err := formatRoles(roles)
	if err != nil {
		return err
	}
	return SetConfig(ctx, opts, key, record)
}

// profileRoles reads the profile's modelRoles, away from any project folder.
func profileRoles(ctx context.Context, opts Options) ([]roleValue, error) {
	return profileRecord(ctx, opts, modelRolesKey)
}

// profileRecord reads a record of models of the profile, away from any project folder.
func profileRecord(ctx context.Context, opts Options, key string) ([]roleValue, error) {
	out, err := runCLI(ctx, opts.Executable, os.TempDir(), configEnv(opts), configTimeout, "config", "get", key, "--json")
	if err != nil {
		return nil, err
	}
	var got struct {
		Value json.RawMessage `json:"value"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		return nil, fmt.Errorf("omp config get: %w", err)
	}
	return parseRecord(key, got.Value)
}

// roleValue is an entry of modelRoles, or of the subagents' models. The record is kept as a list, in the
// order it was written, so that writing it back does not shuffle config.yml.
type roleValue struct {
	role  string
	value json.RawMessage
}

func parseRecord(key string, record json.RawMessage) ([]roleValue, error) {
	if len(record) == 0 || string(record) == "null" {
		return nil, nil
	}
	dec := json.NewDecoder(bytes.NewReader(record))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, errors.New(key + " is not a record")
	}
	var roles []roleValue
	for dec.More() {
		tok, err := dec.Token()
		if err != nil {
			return nil, err
		}
		role, _ := tok.(string)
		var value json.RawMessage
		if err := dec.Decode(&value); err != nil {
			return nil, err
		}
		roles = append(roles, roleValue{role, value})
	}
	return roles, nil
}

// formatRoles is the record as JSON on one line, whatever lines omp printed
// the values on: it goes to omp as an argument.
func formatRoles(roles []roleValue) (string, error) {
	var b bytes.Buffer
	b.WriteByte('{')
	for i, r := range roles {
		if i > 0 {
			b.WriteByte(',')
		}
		role, err := json.Marshal(r.role)
		if err != nil {
			return "", err
		}
		b.Write(role)
		b.WriteByte(':')
		if err := json.Compact(&b, r.value); err != nil {
			return "", err
		}
	}
	b.WriteByte('}')
	return b.String(), nil
}

func roleMap(roles []roleValue) map[string]json.RawMessage {
	m := make(map[string]json.RawMessage, len(roles))
	for _, r := range roles {
		m[r.role] = r.value
	}
	return m
}

// ModelInfo is a model omp can use, as `omp models --json` lists it.
type ModelInfo struct {
	// Selector is how a role names the model: "provider/id".
	Selector string `json:"selector"`
	Provider string `json:"provider"`
	ID       string `json:"id"`
	Name     string `json:"name"`
	// Kind is what the model is for, in omp's words: "chat", "image", "tts"…
	Kind string `json:"kind"`
	// Thinking are the reasoning levels it takes, low to high; none when it has no choice of them.
	Thinking []string `json:"thinking"`
}

// ListModels lists the models of every kind available to the profile, without a tab.
func ListModels(ctx context.Context, opts Options) ([]ModelInfo, error) {
	out, err := runCLI(ctx, opts.Executable, os.TempDir(), configEnv(opts), configTimeout, "models", "--json", "--kind", "all")
	if err != nil {
		return nil, err
	}
	var got struct {
		Models []ModelInfo `json:"models"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		return nil, fmt.Errorf("omp models: %w", err)
	}
	return got.Models, nil
}
