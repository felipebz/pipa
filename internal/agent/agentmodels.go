package agent

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// agentModelsKey is omp's setting for the model of a kind of subagent, over
// the one of its definition: one record, of the agent's name to what a role
// takes too (see modelRolesKey).
const agentModelsKey = "task.agentModelOverrides"

// AgentModels is agentModelsKey as written, each value whatever it is there.
type AgentModels struct {
	// Profile is what the profile's config.yml sets.
	Profile map[string]json.RawMessage `json:"profile"`
	// Project is what the folder's own settings set, which wins in that folder.
	Project map[string]json.RawMessage `json:"project"`
}

// ReadAgentModels reads the subagents' models set in the profile and, with a
// dir, in its project.
func ReadAgentModels(ctx context.Context, opts Options, dir string) (AgentModels, error) {
	var (
		wg                     sync.WaitGroup
		profile, project       []roleValue
		profileErr, projectErr error
	)
	wg.Go(func() { profile, profileErr = profileRecord(ctx, opts, agentModelsKey) })
	if dir != "" {
		wg.Go(func() { project, projectErr = projectRecord(ctx, opts, dir, agentModelsKey) })
	}
	wg.Wait()
	if err := errors.Join(profileErr, projectErr); err != nil {
		return AgentModels{}, err
	}
	return AgentModels{Profile: roleMap(profile), Project: roleMap(project)}, nil
}

// SetAgentModels gives kinds of subagent their models in the profile: a model,
// with ":level" or not, or a role ("@smol"); "" goes back to the definition's.
// The entries of other agents stay as they are.
func SetAgentModels(ctx context.Context, opts Options, models map[string]string) error {
	for name, model := range models {
		if name == "" {
			return errors.New("an agent without a name")
		}
		if model != "" && (strings.ContainsAny(model, " \t\r\n") || !strings.Contains(model, "/") && (len(model) < 2 || model[0] != '@')) {
			return fmt.Errorf("neither a model nor a role: %q", model)
		}
	}
	return setRecord(ctx, opts, agentModelsKey, models)
}

// AgentKind is a kind of subagent, as its definition says.
type AgentKind struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	// Model is the definition's: models or roles in order of preference, none
	// when it names none.
	Model []string `json:"model"`
	// Source is where the definition is from: "bundled", "user" or "project".
	Source string `json:"source"`
}

//go:embed agents.ts
var agentsExtension string

// ListAgents asks omp which kinds of subagent there are in a folder ("" for
// the profile alone): its own, the user's, the project's and those of plugins
// and extension packages (agents.ts). It takes the start of an omp.
func ListAgents(ctx context.Context, opts Options, cwd string) ([]AgentKind, error) {
	dir, err := os.MkdirTemp("", "pipa-agents-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	ext := filepath.Join(dir, "agents.ts")
	if err := os.WriteFile(ext, []byte(agentsExtension), 0o600); err != nil {
		return nil, err
	}
	if cwd == "" {
		cwd = dir
	}
	mark := newMark()
	// Nothing of the user's runs: agents.ts reads the extension packages' agents all the same.
	args := append(append(append([]string{}, familyArgs...), "-e", ext), opts.ExtraArgs...)
	out, err := runCLI(ctx, opts.Executable, cwd, append(configEnv(opts), "PIPA_AGENTS="+mark), 30*time.Second, args...)
	// It may end badly after it answered, for want of a model.
	_, line, done := strings.Cut(string(out), "\n"+mark+" ")
	if err != nil && !done {
		return nil, err
	}
	line, _, _ = strings.Cut(line, "\n")
	var said struct {
		Agents []AgentKind `json:"agents"`
		Error  string      `json:"error"`
	}
	if err := json.Unmarshal([]byte(line), &said); err != nil || said.Error != "" || len(said.Agents) == 0 {
		return nil, errors.New("this omp cannot list its subagents: " + said.Error)
	}
	return said.Agents, nil
}
