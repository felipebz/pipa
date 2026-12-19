package main

import (
	"context"

	"github.com/felipebz/pipa/internal/agent"
)

// MagicKeywords reads omp's magicKeywords.* settings in profile, by what
// follows the prefix: "enabled" for all of them, the keyword's id for each.
func (s *OmpService) MagicKeywords(profile string) (map[string]bool, error) {
	return agent.MagicKeywords(context.Background(), s.ompExecutable(), profile)
}
