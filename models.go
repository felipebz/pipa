package main

import (
	"context"

	"github.com/felipebz/pipa/internal/agent"
)

// ModelRoles reads which model each of omp's roles has in a profile, and what
// the folder of the tab tabID ("" for none) sets over it.
func (s *OmpService) ModelRoles(tabID, profile string) (agent.ModelRoles, error) {
	opts, err := s.ompOptions(profile)
	if err != nil {
		return agent.ModelRoles{}, err
	}
	dir := ""
	if tabID != "" {
		t, err := s.tab(tabID)
		if err != nil {
			return agent.ModelRoles{}, err
		}
		dir = t.Cwd
	}
	return agent.ReadModelRoles(context.Background(), opts, dir)
}

// SetModelRoles gives roles of the profile their models ("provider/id" or
// "provider/id:level"), "" leaving the choice to omp again. The other roles
// stay as they are; a running omp reads its settings again on its own.
func (s *OmpService) SetModelRoles(profile string, roles map[string]string) error {
	opts, err := s.ompOptions(profile)
	if err != nil {
		return err
	}
	return agent.SetModelRoles(context.Background(), opts, roles)
}

// Models lists the chat models available to a profile.
func (s *OmpService) Models(profile string) ([]agent.ModelInfo, error) {
	opts, err := s.ompOptions(profile)
	if err != nil {
		return nil, err
	}
	return agent.ListModels(context.Background(), opts)
}
