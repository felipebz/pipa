package main

import (
	"os"
	"path/filepath"
)

// ompOverlay is the omp config overlay pipa passes to every tab with
// --config: active goals continue between turns in omp's rpc mode, as they
// do in its TUI. An overlay sits above config.yml, global and project, for
// the omp processes pipa starts.
const ompOverlay = "# Written by pipa at each start: edits are lost.\n" +
	"# pipa passes it to omp with --config, so active goals continue on their own.\n" +
	"goal:\n" +
	"  continuationModes: [interactive, rpc]\n"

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
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		return ""
	}
	if err := os.WriteFile(p, []byte(ompOverlay), 0o644); err != nil {
		return ""
	}
	return p
}
