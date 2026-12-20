package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeRecordSetting is omp config for modelRoles, a record read and written
// whole as JSON, kept per profile in dir/modelRoles-<profile>; omp's default
// is empty.
func fakeRecordSetting(dir, profile string, args []string) int {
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

func TestSetAdvisorRoleModelKeepsTheOtherRoles(t *testing.T) {
	ctx := context.Background()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	env := []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}
	if err := os.WriteFile(filepath.Join(dir, "modelRoles-work"), []byte(`{"default":"a/one","smol":null}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := SetAdvisorRoleModel(ctx, exe, "work", "fake/fake-model", env...); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(filepath.Join(dir, "modelRoles-work"))
	if got, want := string(b), `{"advisor":"fake/fake-model","default":"a/one","smol":null}`; got != want {
		t.Errorf("modelRoles: %s, want %s", got, want)
	}
	// A profile with none yet starts the record.
	if err := SetAdvisorRoleModel(ctx, exe, "", "p/m:high", env...); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "modelRoles-")); string(b) != `{"advisor":"p/m:high"}` {
		t.Errorf("modelRoles of the default profile: %s", b)
	}
	for _, bad := range []string{"", "nomodel", "a/b c", "a/b\n"} {
		if err := SetAdvisorRoleModel(ctx, exe, "work", bad, env...); err == nil {
			t.Errorf("%q was taken as a model", bad)
		}
	}
}
