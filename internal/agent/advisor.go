package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// advisorRoleKey is the model role the default advisor takes its model from.
const advisorRoleKey = "advisor"

// SetAdvisorRoleModel gives the advisor role of profile the model ("provider/id").
// omp has no command that sets one role and `config set modelRoles.advisor`
// is not a key: modelRoles is one record, which is read and written whole
// (read away from any project, so it is the profile's own).
func SetAdvisorRoleModel(ctx context.Context, exe, profile, model string, env ...string) error {
	if model == "" || strings.ContainsAny(model, " \t\r\n") || !strings.Contains(model, "/") {
		return fmt.Errorf("not a model: %q", model)
	}
	out, err := profileConfig(ctx, exe, profile, env, "get", "modelRoles", "--json")
	if err != nil {
		return err
	}
	var got struct {
		Value map[string]json.RawMessage `json:"value"`
	}
	if err := json.Unmarshal(out, &got); err != nil {
		return fmt.Errorf("omp config get: %w", err)
	}
	if got.Value == nil {
		got.Value = map[string]json.RawMessage{}
	}
	raw, err := json.Marshal(model)
	if err != nil {
		return err
	}
	got.Value[advisorRoleKey] = raw
	roles, err := json.Marshal(got.Value)
	if err != nil {
		return err
	}
	_, err = profileConfig(ctx, exe, profile, env, "set", "modelRoles", string(roles))
	return err
}

// SetAdvisorModel gives the tab's profile's advisor role the model.
func (t *Tab) SetAdvisorModel(ctx context.Context, model string) error {
	if t == nil {
		return errors.New("no tab")
	}
	return SetAdvisorRoleModel(ctx, t.opts.Executable, t.Profile, model, t.opts.Env...)
}
