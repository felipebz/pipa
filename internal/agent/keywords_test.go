package agent

import (
	"context"
	"maps"
	"os"
	"testing"
)

func TestMagicKeywordsSettings(t *testing.T) {
	ctx := context.Background()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	env := []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + t.TempDir()}
	// Only the magicKeywords.* settings, by id; a redacted or another setting stays out.
	on, err := MagicKeywords(ctx, exe, "", env...)
	if want := map[string]bool{"enabled": true, "ultrathink": true, "jevify": false}; err != nil || !maps.Equal(on, want) {
		t.Fatalf("default profile: %v %v, want %v", on, err, want)
	}
	// Each profile has its own.
	if on, err := MagicKeywords(ctx, exe, "work", env...); err != nil || on["enabled"] {
		t.Fatalf("work profile: %v %v", on, err)
	}
}
