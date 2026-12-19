package main

import (
	"context"

	"github.com/felipebz/pipa/internal/agent"
)

// HideThinking reads omp's hideThinkingBlock in profile: whether replies hide
// their thinking, as Ctrl+T does in omp's TUI.
func (s *OmpService) HideThinking(profile string) (bool, error) {
	return agent.HideThinking(context.Background(), s.ompExecutable(), profile)
}

// SetHideThinking writes omp's hideThinkingBlock to profile's config.
func (s *OmpService) SetHideThinking(profile string, on bool) error {
	return agent.SetHideThinking(context.Background(), s.ompExecutable(), profile, on)
}
