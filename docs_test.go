package main

// Checks that keep README.md and THIRD_PARTY.md in step with the code they
// describe, so the docs can state facts without anyone re-checking them.

import (
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
)

type goMod struct {
	Go      string
	Require []struct{ Path, Version string }
}

func readGoMod(t *testing.T) goMod {
	t.Helper()
	out, err := exec.Command("go", "mod", "edit", "-json").Output()
	if err != nil {
		t.Fatal(err)
	}
	var m goMod
	if err := json.Unmarshal(out, &m); err != nil {
		t.Fatal(err)
	}
	return m
}

func readText(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func frontendDeps(t *testing.T) map[string]string {
	t.Helper()
	var pkg struct{ Dependencies map[string]string }
	if err := json.Unmarshal([]byte(readText(t, "frontend/package.json")), &pkg); err != nil {
		t.Fatal(err)
	}
	return pkg.Dependencies
}

// Every Go module is listed with its license (npm packages: frontend/src/lib/licenses.test.ts).
func TestThirdPartyListsEveryGoModule(t *testing.T) {
	doc := readText(t, "THIRD_PARTY.md")
	for _, r := range readGoMod(t).Require {
		if !strings.Contains(doc, r.Path) {
			t.Errorf("THIRD_PARTY.md does not list Go module %s (go.mod)", r.Path)
		}
	}
}

func TestDocumentedVersionsMatchPins(t *testing.T) {
	mod := readGoMod(t)
	readme := readText(t, "README.md")

	goMinor := strings.Join(strings.SplitN(mod.Go, ".", 3)[:2], ".")
	if want := "Go " + goMinor + "+"; !strings.Contains(readme, want) {
		t.Errorf("README.md should require %q, the go directive in go.mod", want)
	}

	var wails string
	for _, r := range mod.Require {
		if r.Path == "github.com/wailsapp/wails/v3" {
			wails = r.Version
		}
	}
	// The CLI, the Go module and the JS runtime are released together and must match.
	if rt := "v" + frontendDeps(t)["@wailsio/runtime"]; rt != wails {
		t.Errorf("@wailsio/runtime is %s in frontend/package.json, the Go module is %s", rt, wails)
	}
	cli := regexp.MustCompile(`wails3@(v[\w.-]+)`)
	for _, f := range []string{"README.md", ".github/workflows/build.yml"} {
		found := cli.FindAllStringSubmatch(readText(t, f), -1)
		if len(found) == 0 {
			t.Errorf("%s no longer installs the Wails CLI by version", f)
		}
		for _, m := range found {
			if m[1] != wails {
				t.Errorf("%s installs wails3@%s, go.mod has %s", f, m[1], wails)
			}
		}
	}
}

// envReads returns the environment variables the Go code reads by name.
func envReads(t *testing.T) []string {
	t.Helper()
	var names []string
	fset := token.NewFileSet()
	err := filepath.WalkDir(".", func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() && path != "." && (strings.HasPrefix(d.Name(), ".") || d.Name() == "frontend" || d.Name() == "build" || d.Name() == "bin") {
			return filepath.SkipDir
		}
		if d.IsDir() || !strings.HasSuffix(path, ".go") || strings.HasSuffix(path, "_test.go") {
			return nil
		}
		f, err := parser.ParseFile(fset, path, nil, 0)
		if err != nil {
			return err
		}
		ast.Inspect(f, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok || len(call.Args) == 0 {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || (sel.Sel.Name != "Getenv" && sel.Sel.Name != "LookupEnv") {
				return true
			}
			if pkg, ok := sel.X.(*ast.Ident); !ok || pkg.Name != "os" {
				return true
			}
			if lit, ok := call.Args[0].(*ast.BasicLit); ok && lit.Kind == token.STRING {
				name, _ := strconv.Unquote(lit.Value)
				names = append(names, name)
			}
			return true
		})
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return names
}

func TestEnvironmentTableMatchesCode(t *testing.T) {
	readme := readText(t, "README.md")
	_, table, ok := strings.Cut(readme, "## Environment variables")
	if !ok {
		t.Fatal("README.md has no Environment variables section")
	}
	table, _, _ = strings.Cut(table, "\n## ")
	var documented []string
	for _, m := range regexp.MustCompile("(?m)^\\| `(\\w+)` \\|").FindAllStringSubmatch(table, -1) {
		documented = append(documented, m[1])
	}
	read := envReads(t)
	for _, name := range read {
		if strings.HasPrefix(name, "PIPA_") && !slices.Contains(documented, name) {
			t.Errorf("the code reads %s, the README's environment table does not list it", name)
		}
	}
	for _, name := range documented {
		if !slices.Contains(read, name) {
			t.Errorf("the README documents %s, no Go code reads it", name)
		}
	}
}

func TestReadmeListsOmpLocations(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the Windows candidates come from environment variables")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		t.Skip(err)
	}
	readme := readText(t, "README.md")
	for _, p := range ompCandidates() {
		rel, err := filepath.Rel(home, filepath.Dir(p))
		if err != nil {
			t.Fatal(err)
		}
		if want := "`~/" + filepath.ToSlash(rel) + "`"; !strings.Contains(readme, want) {
			t.Errorf("README.md does not list %s, where pipa looks for omp", want)
		}
	}
}
