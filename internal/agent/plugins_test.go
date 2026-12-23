package agent

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
)

// fakePlugins is omp plugin: list --json says which profile and folder it ran
// in, as a real one's project plugins would; anything else fails.
func fakePlugins(args []string) int {
	if strings.Join(args, " ") != "list --json" {
		fmt.Fprintln(os.Stderr, "fake omp: unknown plugin command")
		return 1
	}
	if os.Getenv("PIPA_FAKE_OLD_OMP") != "" {
		fmt.Fprintln(os.Stderr, "Error: could not read installed_plugins.json")
		return 1
	}
	cwd, _ := os.Getwd()
	fmt.Printf("{\"npm\": [], \"marketplace\": [], \"ran\": \"%s in %s\"}\n", os.Getenv("OMP_PROFILE"), cwd)
	return 0
}

func TestPluginsAreReadInTheTabsFolderAndProfile(t *testing.T) {
	opts, dir := fakeOptions(t)
	opts.ID, opts.Cwd, opts.Profile = "tab-1", dir, "work"
	tab, err := Start(context.Background(), opts, newTestSink())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	got, err := tab.Plugins(context.Background())
	if err != nil || !strings.Contains(got, "work in "+dir) {
		t.Fatalf("%q, %v", got, err)
	}
	// The omp of the tab is left alone.
	if n := launches(t, dir); n != 1 {
		t.Errorf("omp started %d times", n)
	}

	// omp's own words when it cannot read them.
	opts, dir = fakeOptions(t, "PIPA_FAKE_OLD_OMP=1")
	opts.ID, opts.Cwd = "tab-1", dir
	tab, err = Start(context.Background(), opts, newTestSink())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	if _, err := tab.Plugins(context.Background()); err == nil || !strings.Contains(err.Error(), "could not read installed_plugins.json") {
		t.Errorf("a failed listing: %v", err)
	}
}
