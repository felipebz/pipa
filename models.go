package main

import (
	"context"

	"github.com/felipebz/pipa/internal/agent"
)

// ModelRoles reads which model each of omp's roles has in a profile, and what
// the folder of the tab tabID ("" for none) and a model preset put over it.
func (s *OmpService) ModelRoles(tabID, profile string) (agent.ModelRoles, error) {
	opts, dir, err := s.modelsOf(tabID, profile)
	if err != nil {
		return agent.ModelRoles{}, err
	}
	return agent.ReadModelRoles(context.Background(), opts, dir)
}

// SetModelRoles gives roles of the profile their models ("provider/id" or
// "provider/id:level"), "" leaving the choice to omp again. The other roles
// stay as they are; a running omp reads its settings again on its own. tabID
// is the tab that asks, "" for the settings.
func (s *OmpService) SetModelRoles(tabID, profile string, roles map[string]string) error {
	opts, _, err := s.modelsOf(tabID, profile)
	if err != nil {
		return err
	}
	return agent.SetModelRoles(context.Background(), opts, roles)
}

// modelsOf is how to run omp for a profile's models, and the folder of the tab
// tabID, "" without one.
func (s *OmpService) modelsOf(tabID, profile string) (opts agent.Options, dir string, err error) {
	if tabID != "" {
		t, err := s.localTab(tabID)
		if err != nil {
			return opts, "", err
		}
		dir = t.Cwd()
	}
	opts, err = s.ompOptions(profile)
	return opts, dir, err
}

// AgentModels reads the models set for kinds of subagent in a profile, and in
// the project of the tab tabID ("" for none).
func (s *OmpService) AgentModels(tabID, profile string) (agent.AgentModels, error) {
	opts, dir, err := s.modelsOf(tabID, profile)
	if err != nil {
		return agent.AgentModels{}, err
	}
	return agent.ReadAgentModels(context.Background(), opts, dir)
}

// SetAgentModels gives kinds of subagent their models in the profile, "" for
// the one of the agent's definition; see SetModelRoles.
func (s *OmpService) SetAgentModels(tabID, profile string, models map[string]string) error {
	opts, _, err := s.modelsOf(tabID, profile)
	if err != nil {
		return err
	}
	return agent.SetAgentModels(context.Background(), opts, models)
}

// ListAgents lists the kinds of subagent of a profile in the folder of the tab
// tabID ("" for none). An omp starts to say them: it takes seconds.
func (s *OmpService) ListAgents(tabID, profile string) ([]agent.AgentKind, error) {
	opts, dir, err := s.modelsOf(tabID, profile)
	if err != nil {
		return nil, err
	}
	return agent.ListAgents(context.Background(), opts, dir)
}

// Models lists the chat models available to a profile.
func (s *OmpService) Models(profile string) ([]agent.ModelInfo, error) {
	opts, err := s.ompOptions(profile)
	if err != nil {
		return nil, err
	}
	return agent.ListModels(context.Background(), opts)
}
