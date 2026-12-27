package agent

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestFamilySessionDirs(t *testing.T) {
	const said = `PIPA_FAKE_FAMILY={"dirs":["/s/proj","/s/one"]}`
	for _, plan := range []string{"ok", "nomodel"} {
		opts, dir := fakeOptions(t, "PIPA_FAKE_OMP="+plan, said)
		opts.Profile = "work"
		got, err := FamilySessionDirs(context.Background(), opts, "/w/proj")
		if err != nil || !slices.Equal(got, []string{"/s/proj", "/s/one"}) {
			t.Errorf("%s: %q, %v", plan, got, err)
		}
		// In the tab's profile, out of the project's folder.
		if b, _ := os.ReadFile(filepath.Join(dir, "family")); string(b) != "work /w/proj false" {
			t.Errorf("%s: omp was asked %q", plan, b)
		}
		if n := launches(t, dir); n != 0 {
			t.Errorf("%d omp served", n)
		}
	}
	for name, env := range map[string]string{
		"an omp that does not start": "PIPA_FAKE_OMP=dead",
		"one without the function":   `PIPA_FAKE_FAMILY={"error":"TypeError: paths.worktreeSessionDirs is not a function"}`,
		"one that does not run it":   "PIPA_FAKE_FAMILY=",
	} {
		opts, _ := fakeOptions(t, env)
		if got, err := FamilySessionDirs(context.Background(), opts, "/w/proj"); err == nil {
			t.Errorf("%s: %q", name, got)
		}
	}
}
