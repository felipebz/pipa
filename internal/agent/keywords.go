package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// magicKeywordsPrefix holds omp's magic keyword switches: magicKeywords.enabled
// for all of them, magicKeywords.<id> for each.
const magicKeywordsPrefix = "magicKeywords."

// MagicKeywords reads omp's magicKeywords.* settings in profile, by what
// follows the prefix ("enabled", "ultrathink", …), with env added to omp's.
func MagicKeywords(ctx context.Context, exe, profile string, env ...string) (map[string]bool, error) {
	out, err := profileConfig(ctx, exe, profile, env, "list", "--json")
	if err != nil {
		return nil, err
	}
	var all map[string]struct {
		Value any `json:"value"`
	}
	if err := json.Unmarshal(out, &all); err != nil {
		return nil, fmt.Errorf("omp config list: %w", err)
	}
	on := map[string]bool{}
	for key, s := range all {
		id, ok := strings.CutPrefix(key, magicKeywordsPrefix)
		if v, isBool := s.Value.(bool); ok && isBool {
			on[id] = v
		}
	}
	return on, nil
}
