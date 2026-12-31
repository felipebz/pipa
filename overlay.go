package main

import (
	"os"
	"path/filepath"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/private"
)

// ompOverlay is the omp config overlay pipa passes to every tab with
// --config: active goals continue between turns in omp's rpc mode, as they
// do in its TUI, and pipa's own tools that only show something need no
// approval; the one that schedules a message is not among them. An overlay sits
// above config.yml, global and project, for the omp processes pipa starts.
const ompOverlay = "# Written by pipa at each start: edits are lost.\n" +
	"# pipa passes it to omp with --config, so active goals continue on their own,\n" +
	"# and its own tools that only show something do not ask for approval.\n" +
	"goal:\n" +
	"  continuationModes: [interactive, rpc]\n" +
	"tools:\n" +
	"  approval:\n" +
	"    " + agent.SuggestTool + ": allow\n" +
	"    " + agent.NotifyTool + ": allow\n"

// writeOverlay writes the overlay to pipa's config folder and returns its
// path, or "" when it cannot: tabs then run without it.
func writeOverlay() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	p := filepath.Join(dir, "pipa", "omp-overlay.yml")
	if b, err := os.ReadFile(p); err == nil && string(b) == ompOverlay {
		return p
	}
	if err := private.WriteFile(p, []byte(ompOverlay)); err != nil {
		return ""
	}
	return p
}
