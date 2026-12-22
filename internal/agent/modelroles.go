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

// ModelRoles is modelRoles as written, each value whatever it is there.
type ModelRoles struct {
	// Profile is what the profile's config.yml sets.
	Profile map[string]json.RawMessage `json:"profile"`
	// Project is what the folder's own settings set, which wins over the
	// profile's in that folder; a null there leaves the role to the profile.
	Project map[string]json.RawMessage `json:"project"`
}

// ReadModelRoles reads the roles of the profile and, with a dir, those its project sets.
func ReadModelRoles(ctx context.Context, opts Options, dir string) (ModelRoles, error) {
	profile, err := profileRoles(ctx, opts)
	if err != nil {
		return ModelRoles{}, err
	}
	roles := ModelRoles{Profile: roleMap(profile), Project: map[string]json.RawMessage{}}
	if dir == "" {
		return roles, nil
	}
	out, err := runCLI(ctx, opts.Executable, dir, configEnv(opts), configTimeout, "config", "list", "--json", "--scope", "project")
	if err != nil {
		return ModelRoles{}, err
	}
	entries, err := parseConfigList(out)
	if err != nil {
		return ModelRoles{}, err
	}
	for _, e := range entries {
		if e.ID == modelRolesKey {
			project, err := parseRoles(e.Value)
			if err != nil {
				return ModelRoles{}, err
			}
			roles.Project = roleMap(project)
		}
	}
	return roles, nil
}

// rolesMu keeps a write of the roles from starting between another's read and
// its write, which would drop what the other set.
var rolesMu sync.Mutex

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
	rolesMu.Lock()
	defer rolesMu.Unlock()
	roles, err := profileRoles(ctx, opts)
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
	return SetConfig(ctx, opts, modelRolesKey, record)
}

// profileRoles reads the profile's modelRoles, away from any project folder.
func profileRoles(ctx context.Context, opts Options) ([]roleValue, error) {
	out, err := runCLI(ctx, opts.Executable, os.TempDir(), configEnv(opts), configTimeout, "config", "get", modelRolesKey, "--json")
	if err != nil {
		return nil, err
	}
	var got struct {
		Value json.RawMessage `json:"value"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		return nil, fmt.Errorf("omp config get: %w", err)
	}
	return parseRoles(got.Value)
}

// roleValue is an entry of modelRoles. The record is kept as a list, in the
// order it was written, so that writing it back does not shuffle config.yml.
type roleValue struct {
	role  string
	value json.RawMessage
}

func parseRoles(record json.RawMessage) ([]roleValue, error) {
	if len(record) == 0 || string(record) == "null" {
		return nil, nil
	}
	dec := json.NewDecoder(bytes.NewReader(record))
	if tok, err := dec.Token(); err != nil || tok != json.Delim('{') {
		return nil, errors.New("modelRoles is not a record")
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
