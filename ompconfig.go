package main

import (
	"context"
	"fmt"
	"os"
	"strings"

	"github.com/felipebz/pipa/internal/agent"
)

// ompOptions are the omp binary, profile and environment of a tab, for the
// commands that need no tab of their own (the Accounts' way of starting omp).
func (s *OmpService) ompOptions(profile string) (agent.Options, error) {
	if profile != "" && !agent.ValidProfile(profile) {
		return agent.Options{}, fmt.Errorf("invalid omp profile: %q", profile)
	}
	return agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS")), Profile: profile}, nil
}

// OmpConfig lists omp's settings as omp itself describes them, for a profile
// and a scope: "user" (its config.yml) or "project" (the folder of the tab
// tabID, "" for none: that scope is refused).
func (s *OmpService) OmpConfig(tabID, profile, scope string) (agent.ConfigList, error) {
	dir := ""
	if scope == "project" {
		t, err := s.localTab(tabID)
		if err != nil {
			return agent.ConfigList{}, err
		}
		dir = t.Cwd()
	}
	opts, err := s.ompOptions(profile)
	if err != nil {
		return agent.ConfigList{}, err
	}
	return agent.ListConfig(context.Background(), opts, dir, scope)
}

// SetOmpConfig writes a setting with `omp config set`, which writes the
// profile's config.yml. omp's words come back as the error when it refuses.
func (s *OmpService) SetOmpConfig(profile, key, value string) error {
	opts, err := s.ompOptions(profile)
	if err != nil {
		return err
	}
	return agent.SetConfig(context.Background(), opts, key, value)
}

// ResetOmpConfig takes a setting out of the profile's config.yml, back to its default.
func (s *OmpService) ResetOmpConfig(profile, key string) error {
	opts, err := s.ompOptions(profile)
	if err != nil {
		return err
	}
	return agent.ResetConfig(context.Background(), opts, key)
}
