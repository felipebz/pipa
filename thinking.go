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

// ThinkingTitles reads omp's thinkingTitles in profile: whether Claude sends
// short titles of what it is doing in place of a summary of its thinking.
func (s *OmpService) ThinkingTitles(profile string) (bool, error) {
	return agent.ThinkingTitles(context.Background(), s.ompExecutable(), profile)
}

// SetThinkingTitles writes omp's thinkingTitles to profile's config.
func (s *OmpService) SetThinkingTitles(profile string, on bool) error {
	return agent.SetThinkingTitles(context.Background(), s.ompExecutable(), profile, on)
}
