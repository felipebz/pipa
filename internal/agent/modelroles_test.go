package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// fakeModelRoles is omp config for modelRoles, a record read and written
// whole as JSON, kept per profile in dir/modelRoles-<profile>; omp's default
// is empty.
func fakeModelRoles(dir, profile string, args []string) int {
	file := filepath.Join(dir, "modelRoles-"+profile)
	switch args[0] {
	case "get":
		value := "{}"
		if b, err := os.ReadFile(file); err == nil {
			value = string(b)
		}
		fmt.Printf(`{"key":"modelRoles","value":%s,"type":"record","description":""}`+"\n", value)
	case "set":
		if len(args) < 3 || !strings.HasPrefix(args[2], "{") {
			fmt.Fprintln(os.Stderr, "Error: Invalid record value")
			return 1
		}
		_ = os.WriteFile(file, []byte(args[2]), 0o644)
		fmt.Println("✓ Set modelRoles = " + args[2])
	}
	return 0
}

// fakeModels is `omp models --json --kind all`, with what pipa does not read left in.
func fakeModels(args []string) int {
	if strings.Join(args, " ") != "--json --kind all" {
		return 1
	}
	fmt.Println(`{"models":[
  {"provider":"a","kind":"chat","id":"one","selector":"a/one","name":"One","contextWindow":1,"thinking":["low","high"],"cost":{"input":0}},
  {"provider":"b","kind":"image","id":"two:batch","selector":"b/two:batch","name":"Two (batch)","thinking":null}
]}`)
	return 0
}

func rolesFile(t *testing.T, dir, profile string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, "modelRoles-"+profile))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestSetModelRolesWritesSeveralAndLeavesTheOthersAsTheyAre(t *testing.T) {
	ctx := context.Background()
	opts, dir := fakeOptions(t)
	opts.Profile = "work"
	// A fallback list, another role, a pattern and an unset role: none is pipa's to change.
	before := `{"default":"a/one:high","smol":null,"zz-mine":["a/one","b/two"],"plan":"@slow","slow":"*opus*","task":"a/one"}`
	if err := os.WriteFile(filepath.Join(dir, "modelRoles-work"), []byte(before), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := SetModelRoles(ctx, opts, map[string]string{"default": "b/two:batch:low", "review": "b/two", "advisor": "c/<three>", "task": ""}); err != nil {
		t.Fatal(err)
	}
	want := `{"default":"b/two:batch:low","smol":null,"zz-mine":["a/one","b/two"],"plan":"@slow","slow":"*opus*","advisor":"c/\u003cthree\u003e","review":"b/two"}`
	if got := rolesFile(t, dir, "work"); got != want {
		t.Errorf("modelRoles:\n%s\nwant\n%s", got, want)
	}
	// Taking out a role that is not there changes nothing.
	if err := SetModelRoles(ctx, opts, map[string]string{"task": ""}); err != nil {
		t.Fatal(err)
	}
	if got := rolesFile(t, dir, "work"); got != want {
		t.Errorf("modelRoles: %s", got)
	}
}

func TestSetModelRolesStartsAndEmptiesTheRecordOfAProfile(t *testing.T) {
	ctx := context.Background()
	opts, dir := fakeOptions(t)
	if err := SetModelRoles(ctx, opts, map[string]string{"advisor": "p/m:high"}); err != nil {
		t.Fatal(err)
	}
	if got := rolesFile(t, dir, ""); got != `{"advisor":"p/m:high"}` {
		t.Errorf("modelRoles of the default profile: %s", got)
	}
	if err := SetModelRoles(ctx, opts, map[string]string{"advisor": ""}); err != nil {
		t.Fatal(err)
	}
	if got := rolesFile(t, dir, ""); got != `{}` {
		t.Errorf("modelRoles once empty: %s", got)
	}
}

func TestSetModelRolesRefusesWhatIsNotAModel(t *testing.T) {
	opts, dir := fakeOptions(t)
	for _, bad := range []string{"nomodel", "a/b c", "a/b\n"} {
		if err := SetModelRoles(context.Background(), opts, map[string]string{"default": "a/one", "advisor": bad}); err == nil {
			t.Errorf("%q was taken as a model", bad)
		}
	}
	if err := SetModelRoles(context.Background(), opts, map[string]string{"": "a/one"}); err == nil {
		t.Error("a role without a name was taken")
	}
	if _, err := os.Stat(filepath.Join(dir, "modelRoles-")); err == nil {
		t.Error("a refused write reached the config")
	}
}

func TestSetModelRolesAtTheSameTimeLoseNone(t *testing.T) {
	opts, _ := fakeOptions(t)
	var wg sync.WaitGroup
	for i := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := SetModelRoles(context.Background(), opts, map[string]string{fmt.Sprint("r", i): "a/one"}); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	got, err := ReadModelRoles(context.Background(), opts, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Profile) != 4 || len(got.Project) != 0 {
		t.Errorf("roles: %s, project: %s", got.Profile, got.Project)
	}
}

func TestReadModelRolesTellsTheProjectsFromTheProfiles(t *testing.T) {
	opts, dir := fakeOptions(t, `PIPA_FAKE_PROJECT_ROLES={"default":"b/two","smol":null}`)
	if err := os.WriteFile(filepath.Join(dir, "modelRoles-"), []byte(`{"default":"a/one","plan":["a/one","b/two"]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := ReadModelRoles(context.Background(), opts, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if s := fmt.Sprintf("%s %s", got.Profile, got.Project); s != `map[default:"a/one" plan:["a/one","b/two"]] map[default:"b/two" smol:null]` {
		t.Errorf("roles: %s", s)
	}
}

func TestReadModelRolesNamesThePresetInEffect(t *testing.T) {
	const presets = `, "modelRoleStorage": {"value": "session", "type": "enum"}, "modelPresets": {"value": {"deep": {"modelRoles": {}}, "gone": null}, "type": "record"}`
	for _, tc := range []struct{ name, config, preset, storage string }{
		{"on one", presets + `, "modelPreset": {"value": "deep", "type": "string"}`, "deep", "session"},
		{"on none", presets + `, "modelPreset": {"type": "string"}`, "", "session"},
		{"a name no preset has", presets + `, "modelPreset": {"value": "nope", "type": "string"}`, "", "session"},
		{"one taken out", presets + `, "modelPreset": {"value": "gone", "type": "string"}`, "", "session"},
		{"an omp without presets", "", "", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			opts, _ := fakeOptions(t, "PIPA_FAKE_CONFIG="+tc.config)
			for _, dir := range []string{"", t.TempDir()} {
				got, err := ReadModelRoles(context.Background(), opts, dir)
				if err != nil {
					t.Fatal(err)
				}
				if got.Preset != tc.preset || got.Storage != tc.storage {
					t.Errorf("in %q: preset %q, storage %q", dir, got.Preset, got.Storage)
				}
			}
		})
	}
}

func TestListModelsReadsWhatOmpLists(t *testing.T) {
	opts, _ := fakeOptions(t)
	got, err := ListModels(context.Background(), opts)
	if err != nil {
		t.Fatal(err)
	}
	if s := fmt.Sprintf("%+v", got); s != `[{Selector:a/one Provider:a ID:one Name:One Kind:chat Thinking:[low high]} {Selector:b/two:batch Provider:b ID:two:batch Name:Two (batch) Kind:image Thinking:[]}]` {
		t.Errorf("models: %s", s)
	}
}
