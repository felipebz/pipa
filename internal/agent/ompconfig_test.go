package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// fakeConfigUI is omp config for the settings screen: list (--json, and --scope
// global|project for the keys a layer sets), set and reset, over a few settings
// of each type. The global layer is kept per profile in cfgui-<profile>.json,
// the project's in cfgui-project.json (a layer set apart in the test), and the
// folder omp ran in is written to cfgui-cwd.
func fakeConfigUI(dir string, args []string) int {
	profile := os.Getenv("OMP_PROFILE")
	cwd, _ := os.Getwd()
	_ = os.WriteFile(filepath.Join(dir, "cfgui-cwd"), []byte(cwd), 0o644)
	type setting struct{ id, typ, desc, def string }
	settings := []setting{
		{"ui.flag", "boolean", "A switch.", "false"},
		{"ui.count", "number", "How many.", "3"},
		{"ui.mode", "enum", "Which way.", `"a"`},
		{"ui.name", "string", "", `"x"`},
		{"ui.items", "array", "A list.", "[]"},
		{"ui.map", "record", "", "{}"},
		{"secret.key", "string", "A credential.", ""},
	}
	layerFile := func(name string) string { return filepath.Join(dir, "cfgui-"+name+".json") }
	read := func(name string) map[string]json.RawMessage {
		m := map[string]json.RawMessage{}
		if b, err := os.ReadFile(layerFile(name)); err == nil {
			_ = json.Unmarshal(b, &m)
		}
		return m
	}
	global := read(profile)
	project := read("project")
	fail := func(msg string) int {
		fmt.Fprintln(os.Stderr, "Error: "+msg)
		return 1
	}
	rest := args[1:]
	switch args[0] {
	case "list":
		asJSON := slices.Contains(rest, "--json")
		scope := ""
		if i := slices.Index(rest, "--scope"); i >= 0 {
			scope = rest[i+1]
		}
		if !asJSON {
			for _, s := range settings {
				typ := s.typ
				if s.typ == "enum" {
					typ = "a|b|c"
				}
				fmt.Printf("  %s = %s (%s)\n", s.id, s.def, typ)
			}
			return 0
		}
		var parts []string
		for _, s := range settings {
			value := s.def
			from := map[string]json.RawMessage{}
			switch scope {
			case "global":
				from = global
			case "project":
				from = project
			}
			if scope != "" {
				v, ok := from[s.id]
				if !ok {
					continue
				}
				value = string(v)
			} else if v, ok := project[s.id]; ok {
				value = string(v)
			} else if v, ok := global[s.id]; ok {
				value = string(v)
			}
			if s.id == "secret.key" {
				if _, ok := global[s.id]; ok {
					parts = append(parts, fmt.Sprintf(`%q: {"redacted": true, "type": "string", "description": %q}`, s.id, s.desc))
				} else {
					parts = append(parts, fmt.Sprintf(`%q: {"type": "string", "description": %q}`, s.id, s.desc))
				}
				continue
			}
			parts = append(parts, fmt.Sprintf(`%q: {"value": %s, "type": %q, "description": %q}`, s.id, value, s.typ, s.desc))
		}
		fmt.Println("{" + strings.Join(parts, ",") + "}")
		return 0
	case "set", "reset":
		if len(rest) > 0 && rest[0] == "--" {
			rest = rest[1:]
		}
		var found *setting
		for i := range settings {
			if len(rest) > 0 && settings[i].id == rest[0] {
				found = &settings[i]
			}
		}
		if found == nil {
			return fail("Unknown setting: " + strings.Join(rest[:min(1, len(rest))], ""))
		}
		if args[0] == "reset" {
			delete(global, found.id)
		} else {
			raw := strings.Join(rest[1:], " ")
			switch found.typ {
			case "boolean":
				if raw != "true" && raw != "false" {
					return fail("Invalid boolean: " + raw)
				}
			case "number":
				if _, err := strconv.ParseFloat(raw, 64); err != nil {
					return fail("Invalid number: " + raw)
				}
			case "enum":
				if !slices.Contains([]string{"a", "b", "c"}, raw) {
					return fail("Invalid value: " + raw + ". Valid values: a, b, c")
				}
				raw = strconv.Quote(raw)
			case "array", "record":
				if !json.Valid([]byte(raw)) {
					return fail("Invalid array JSON: " + raw)
				}
			default:
				raw = strconv.Quote(raw)
			}
			global[found.id] = json.RawMessage(raw)
		}
		b, _ := json.Marshal(global)
		_ = os.WriteFile(layerFile(profile), b, 0o644)
		fmt.Println("✓ " + args[0] + " " + found.id)
		return 0
	}
	return fail("unknown action")
}

func configOptions(t *testing.T, env ...string) (Options, string) {
	t.Helper()
	opts, dir := fakeOptions(t, append([]string{"PIPA_FAKE_CONFIG_UI=1"}, env...)...)
	return opts, dir
}

func entry(l ConfigList, id string) ConfigEntry {
	for _, e := range l.Entries {
		if e.ID == id {
			return e
		}
	}
	return ConfigEntry{}
}

func TestListConfigReadsEverythingOmpListsInItsOrderWithTheChoicesOfAnEnum(t *testing.T) {
	opts, _ := configOptions(t)
	l, err := ListConfig(context.Background(), opts, "", "user")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for _, e := range l.Entries {
		ids = append(ids, e.ID+":"+e.Type)
	}
	want := []string{"ui.flag:boolean", "ui.count:number", "ui.mode:enum", "ui.name:string", "ui.items:array", "ui.map:record", "secret.key:string"}
	if !slices.Equal(ids, want) {
		t.Fatalf("entries %v, want %v", ids, want)
	}
	if e := entry(l, "ui.mode"); !slices.Equal(e.Options, []string{"a", "b", "c"}) || string(e.Value) != `"a"` || !e.HasValue || e.Set {
		t.Errorf("ui.mode %+v", e)
	}
	if e := entry(l, "ui.count"); e.Options != nil || e.Description != "How many." || string(e.Value) != "3" {
		t.Errorf("ui.count %+v", e)
	}
	// A key with no value (a credential not set) has none, and one that is set says it is hidden.
	if e := entry(l, "secret.key"); e.HasValue || e.Redacted {
		t.Errorf("secret.key unset: %+v", e)
	}
}

func TestSetConfigWritesThroughOmpAndTheListSaysWhichKeysTheLayerSets(t *testing.T) {
	opts, dir := configOptions(t)
	opts.Profile = "work"
	ctx := context.Background()
	for key, value := range map[string]string{"ui.count": "-5", "ui.mode": "c", "ui.items": `["x","y"]`, "ui.name": "two words", "secret.key": "s3cret"} {
		if err := SetConfig(ctx, opts, key, value); err != nil {
			t.Fatalf("set %s: %v", key, err)
		}
	}
	l, err := ListConfig(ctx, opts, "", "user")
	if err != nil {
		t.Fatal(err)
	}
	for id, want := range map[string]string{"ui.count": "-5", "ui.mode": `"c"`, "ui.items": `["x","y"]`, "ui.name": `"two words"`} {
		if e := entry(l, id); !e.Set || string(e.Layer) != want || string(e.Value) != want {
			t.Errorf("%s: %+v, want %s", id, e, want)
		}
	}
	if e := entry(l, "ui.flag"); e.Set {
		t.Errorf("ui.flag is not set: %+v", e)
	}
	if e := entry(l, "secret.key"); !e.Redacted || e.HasValue || !e.Set {
		t.Errorf("a credential that is set: %+v", e)
	}
	// The profile omp ran under, and a different one has not got them.
	if _, err := os.Stat(filepath.Join(dir, "cfgui-work.json")); err != nil {
		t.Errorf("the work profile's config was not written: %v", err)
	}
	opts.Profile = ""
	l, _ = ListConfig(ctx, opts, "", "user")
	if entry(l, "ui.count").Set {
		t.Error("another profile shows the key set")
	}
}

func TestResetConfigGoesBackToTheDefault(t *testing.T) {
	opts, _ := configOptions(t)
	ctx := context.Background()
	if err := SetConfig(ctx, opts, "ui.flag", "true"); err != nil {
		t.Fatal(err)
	}
	if err := ResetConfig(ctx, opts, "ui.flag"); err != nil {
		t.Fatal(err)
	}
	l, _ := ListConfig(ctx, opts, "", "user")
	if e := entry(l, "ui.flag"); e.Set || string(e.Value) != "false" {
		t.Errorf("ui.flag %+v", e)
	}
}

func TestOmpRefusalComesBackAsItsOwnText(t *testing.T) {
	opts, _ := configOptions(t)
	ctx := context.Background()
	for _, c := range []struct{ key, value, want string }{
		{"ui.count", "many", "Invalid number: many"},
		{"ui.mode", "z", "Invalid value: z. Valid values: a, b, c"},
		{"ui.items", "[oops", "Invalid array JSON: [oops"},
		{"ui.nothing", "1", "Unknown setting: ui.nothing"},
	} {
		if err := SetConfig(ctx, opts, c.key, c.value); err == nil || err.Error() != c.want {
			t.Errorf("set %s %q: %v, want %q", c.key, c.value, err, c.want)
		}
	}
}

func TestAProjectScopeReadsTheFoldersLayerAndTheUserScopeNone(t *testing.T) {
	opts, dir := configOptions(t)
	ctx := context.Background()
	if err := os.WriteFile(filepath.Join(dir, "cfgui-project.json"), []byte(`{"ui.count": 9}`), 0o644); err != nil {
		t.Fatal(err)
	}
	folder := t.TempDir()
	l, err := ListConfig(ctx, opts, folder, "project")
	if err != nil {
		t.Fatal(err)
	}
	if e := entry(l, "ui.count"); !e.Set || string(e.Layer) != "9" || string(e.Value) != "9" {
		t.Errorf("ui.count %+v", e)
	}
	if cwd, _ := os.ReadFile(filepath.Join(dir, "cfgui-cwd")); !samePathText(string(cwd), folder) {
		t.Errorf("omp ran in %q, want %q", cwd, folder)
	}
	// The user's scope does not run in the folder, so no project layer takes part.
	if _, err := ListConfig(ctx, opts, folder, "user"); err != nil {
		t.Fatal(err)
	}
	if cwd, _ := os.ReadFile(filepath.Join(dir, "cfgui-cwd")); samePathText(string(cwd), folder) {
		t.Errorf("a user scope ran in the folder: %q", cwd)
	}
	if _, err := ListConfig(ctx, opts, "", "project"); err == nil {
		t.Error("a project scope with no folder")
	}
	if _, err := ListConfig(ctx, opts, "", "other"); err == nil {
		t.Error("an unknown scope")
	}
}

func samePathText(a, b string) bool {
	ra, _ := filepath.EvalSymlinks(a)
	rb, _ := filepath.EvalSymlinks(b)
	return ra == rb
}

func TestParseConfigListKeepsOmpsOrderAndReadsAnyTypeOfValue(t *testing.T) {
	entries, err := parseConfigList([]byte(`{
  "z.last": {"value": {"a": [1, 2]}, "type": "record", "description": "d"},
  "a.first": {"type": "string", "description": ""},
  "m.cred": {"redacted": true, "type": "string", "description": ""}
}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 3 || entries[0].ID != "z.last" || entries[1].ID != "a.first" || entries[2].ID != "m.cred" {
		t.Fatalf("%+v", entries)
	}
	if string(entries[0].Value) != `{"a": [1, 2]}` || !entries[0].HasValue || entries[1].HasValue || !entries[2].Redacted {
		t.Errorf("%+v", entries)
	}
	if _, err := parseConfigList([]byte(`[1]`)); err == nil {
		t.Error("an array is not omp's list")
	}
}

func TestParseConfigOptionsReadsTheValuesAfterAnEnumAndSkipsTypes(t *testing.T) {
	got := parseConfigOptions([]byte("Settings:\n\n  a.b = x (one|two)\n  \x1b[1mc.d\x1b[0m = 3 (number)\n  e = (not set) (boolean)\n  f = text (with) (in) (only|alone)\n"))
	if len(got) != 2 || !slices.Equal(got["a.b"], []string{"one", "two"}) || !slices.Equal(got["f"], []string{"only", "alone"}) {
		t.Errorf("%v", got)
	}
}
