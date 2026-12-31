package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestSetAgentModelsLeavesTheOtherAgentsAsTheyAre(t *testing.T) {
	ctx := context.Background()
	opts, dir := fakeOptions(t)
	opts.Profile = "work"
	file := filepath.Join(dir, "task.agentModelOverrides-work")
	if err := os.WriteFile(file, []byte(`{"gone":["a/one","@smol"],"reviewer":"a/one","scout":"@smol"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, step := range []struct{ name, model, want string }{
		{"reviewer", "b/two:batch:high", `{"gone":["a/one","@smol"],"reviewer":"b/two:batch:high","scout":"@smol"}`},
		{"mine", "@slow", `{"gone":["a/one","@smol"],"reviewer":"b/two:batch:high","scout":"@smol","mine":"@slow"}`},
		{"reviewer", "", `{"gone":["a/one","@smol"],"scout":"@smol","mine":"@slow"}`},
	} {
		if err := SetAgentModels(ctx, opts, map[string]string{step.name: step.model}); err != nil {
			t.Fatal(err)
		}
		if b, _ := os.ReadFile(file); string(b) != step.want {
			t.Errorf("%s to %q:\n%s\nwant\n%s", step.name, step.model, b, step.want)
		}
	}
	for name, model := range map[string]string{"": "a/one", "a": "smol", "b": "@", "c": "a/one, a/two"} {
		if err := SetAgentModels(ctx, opts, map[string]string{name: model}); err == nil {
			t.Errorf("%q was given %q", name, model)
		}
	}
}

func TestReadAgentModelsTellsTheProfilesFromTheProjects(t *testing.T) {
	opts, dir := fakeOptions(t, `PIPA_FAKE_PROJECT_AGENTS={"scout":"b/two"}`)
	if err := os.WriteFile(filepath.Join(dir, "task.agentModelOverrides-"), []byte(`{"scout":"@smol","x":["a/one"]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	for folder, want := range map[string]string{"": "map[]", t.TempDir(): `map[scout:"b/two"]`} {
		got, err := ReadAgentModels(context.Background(), opts, folder)
		if err != nil {
			t.Fatal(err)
		}
		if p := fmt.Sprintf("%s", got.Project); p != want || string(got.Profile["scout"]) != `"@smol"` || string(got.Profile["x"]) != `["a/one"]` {
			t.Errorf("in %q: %s, %s", folder, got.Profile, p)
		}
	}
}

func TestListAgents(t *testing.T) {
	const said = `PIPA_FAKE_AGENTS={"agents":[{"name":"scout","description":"Looks","model":["@smol"],"source":"bundled"},{"name":"mine","description":"","model":[],"source":"user"}]}`
	folder, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	for _, plan := range []string{"ok", "nomodel"} {
		opts, dir := fakeOptions(t, "PIPA_FAKE_OMP="+plan, said)
		opts.Profile = "work"
		got, err := ListAgents(context.Background(), opts, folder)
		if err != nil || fmt.Sprintf("%+v", got) != "[{Name:scout Description:Looks Model:[@smol] Source:bundled} {Name:mine Description: Model:[] Source:user}]" {
			t.Errorf("%s: %+v, %v", plan, got, err)
		}
		// In the tab's profile and folder: the project may have agents of its own.
		if b, _ := os.ReadFile(filepath.Join(dir, "agents")); string(b) != "work "+folder {
			t.Errorf("%s: omp was asked in %q", plan, b)
		}
	}
	for name, env := range map[string]string{
		"an omp that does not start": "PIPA_FAKE_OMP=dead",
		"one without the function":   `PIPA_FAKE_AGENTS={"error":"ResolveMessage: Cannot find module"}`,
		"one that does not run it":   "PIPA_FAKE_AGENTS=",
	} {
		opts, _ := fakeOptions(t, env)
		if got, err := ListAgents(context.Background(), opts, ""); err == nil {
			t.Errorf("%s: %v", name, got)
		}
	}
}
