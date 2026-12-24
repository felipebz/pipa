package main

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"
)

// inPath is a PATH holding only these commands.
func inPath(names ...string) func(string) (string, error) {
	return func(name string) (string, error) {
		if slices.Contains(names, name) {
			return "/bin/" + name, nil
		}
		return "", errors.New("not found")
	}
}

const odd = "/src/my project/a&b %x% 'q' (1).go"

func TestEditorPresets(t *testing.T) {
	all := inPath("code", "cursor", "zed", "subl", "idea")
	for _, c := range []struct {
		preset string
		exe    string
		args   []string
	}{
		{"vscode", "/bin/code", []string{"-g", odd + ":12:3"}},
		{"cursor", "/bin/cursor", []string{"-g", odd + ":12:3"}},
		{"zed", "/bin/zed", []string{odd + ":12:3"}},
		{"sublime", "/bin/subl", []string{odd + ":12:3"}},
		{"jetbrains", "/bin/idea", []string{"--line", "12", "--column", "3", odd}},
	} {
		exe, args, err := editorCommand(EditorChoice{Preset: c.preset}, all, odd, 12, 3)
		if err != nil || exe != c.exe || !reflect.DeepEqual(args, c.args) {
			t.Errorf("%s: %s %q %v", c.preset, exe, args, err)
		}
	}
	// Without a line, the file alone; without a column, the first one.
	for _, p := range editorPresets {
		if _, args, err := editorCommand(EditorChoice{Preset: p.id}, all, odd, 0, 0); err != nil || !reflect.DeepEqual(args, []string{odd}) {
			t.Errorf("%s without a line: %q %v", p.id, args, err)
		}
	}
	if _, args, _ := editorCommand(EditorChoice{Preset: "vscode"}, all, `C:\my src\a.go`, 12, 0); !reflect.DeepEqual(args, []string{"-g", `C:\my src\a.go:12:1`}) {
		t.Errorf("no column: %q", args)
	}
	// Any JetBrains IDE in PATH.
	if exe, _, err := editorCommand(EditorChoice{Preset: "jetbrains"}, inPath("goland"), "/a.go", 1, 1); exe != "/bin/goland" || err != nil {
		t.Errorf("goland: %s %v", exe, err)
	}
	// A preset that is not installed says so.
	if _, _, err := editorCommand(EditorChoice{Preset: "zed"}, inPath(), "/a.go", 1, 1); err == nil {
		t.Error("zed missing: no error")
	}
}

func TestEditorAuto(t *testing.T) {
	if _, _, err := editorCommand(EditorChoice{Preset: "auto"}, inPath("vim", "nano"), "/a.go", 1, 1); !errors.Is(err, errNoEditor) {
		t.Errorf("no editor: %v", err)
	}
	exe, args, err := editorCommand(EditorChoice{}, inPath("subl", "idea"), "/a.go", 4, 2)
	if exe != "/bin/subl" || !reflect.DeepEqual(args, []string{"/a.go:4:2"}) || err != nil {
		t.Errorf("first found: %s %q %v", exe, args, err)
	}
	got := editors(inPath("zed"))
	if len(got) != len(editorPresets) || !got[2].Available || got[0].Available {
		t.Errorf("editors: %+v", got)
	}
}

func TestEditorCustom(t *testing.T) {
	path := inPath("hx", "my editor")
	for _, c := range []struct {
		command string
		exe     string
		args    []string
	}{
		{"hx {file}:{line}:{col}", "/bin/hx", []string{odd + ":7:9"}},
		{`"my editor" --goto '{line}' -- {file}`, "/bin/my editor", []string{"--goto", "7", "--", odd}},
		// without {file}, the file goes last
		{"hx --wait", "/bin/hx", []string{"--wait", odd}},
	} {
		exe, args, err := editorCommand(EditorChoice{Preset: "custom", Command: c.command}, path, odd, 7, 9)
		if err != nil || exe != c.exe || !reflect.DeepEqual(args, c.args) {
			t.Errorf("%s: %s %q %v", c.command, exe, args, err)
		}
	}
	// Without a line and column, both are 1.
	if _, args, err := editorCommand(EditorChoice{Preset: "custom", Command: "hx {file}:{line}:{col}"}, path, odd, 0, 0); err != nil || !reflect.DeepEqual(args, []string{odd + ":1:1"}) {
		t.Errorf("no line: %q %v", args, err)
	}
	for _, bad := range []string{"", "  ", "{file} --x", `hx "{file}`, "missing {file}"} {
		if _, _, err := editorCommand(EditorChoice{Preset: "custom", Command: bad}, path, odd, 1, 1); err == nil {
			t.Errorf("%q: no error", bad)
		}
	}
}

func TestRegularFile(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "a b.go")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got, _, err := regularFile(dir, "a b.go"); got != file || err != nil {
		t.Errorf("file: %s %v", got, err)
	}
	if _, _, err := regularFile(dir, "."); err == nil {
		t.Error("a folder opened")
	}
	if _, _, err := regularFile(dir, "missing.go"); err == nil {
		t.Error("a missing file opened")
	}
	s := &OmpService{state: &persisted{}}
	if err := s.OpenInEditor(dir, ".", 1, 1); err == nil {
		t.Error("OpenInEditor took a folder")
	}
	want := map[string]FoundFile{"a b.go": {Base: dir, Path: file}, ".": {Base: dir, Path: dir, Dir: true}, file: {Path: file}}
	if got := s.ExistingFiles([]string{dir}, []string{"a b.go", "missing.go", ".", file}); !reflect.DeepEqual(got, want) {
		t.Errorf("existing: %+v", got)
	}
}

// A path is looked for in the tab's folder, then in the added ones, in order.
func TestExistingFilesOfSeveralFolders(t *testing.T) {
	ws := t.TempDir()
	at := func(name string) string { return filepath.Join(ws, filepath.FromSlash(name)) }
	// A # in a folder's name is part of it, though in a link it starts a fragment.
	for _, name := range []string{"app/both.go", "lib #1/both.go", "lib #1/src/only.go", "lib #1/twice.go", "other/twice.go"} {
		writeIn(t, ws, name, "")
	}
	s := &OmpService{state: &persisted{}}
	app, lib, other := at("app"), at("lib #1"), at("other")
	got := s.ExistingFiles([]string{app, lib, other}, []string{"both.go", "src/only.go", "twice.go", "none.go"})
	want := map[string]FoundFile{
		"both.go":     {Base: app, Path: at("app/both.go")},
		"src/only.go": {Base: lib, Path: at("lib #1/src/only.go")},
		"twice.go":    {Base: lib, Path: at("lib #1/twice.go")},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
	if path, _, err := regularFile(got["src/only.go"].Base, "src/only.go"); path != at("lib #1/src/only.go") || err != nil {
		t.Errorf("what opens: %s, %v", path, err)
	}
}

// Network paths a reply names are never looked up: on Windows that alone
// sends the user's NTLM hash to the host.
func TestExistingFilesSkipsNetworkPaths(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "a.go"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	var looked []string
	statFile = func(p string) (os.FileInfo, error) {
		looked = append(looked, p)
		return os.Stat(p)
	}
	t.Cleanup(func() { statFile = os.Stat })
	s := &OmpService{state: &persisted{}}
	want := map[string]FoundFile{"a.go": {Base: dir, Path: filepath.Join(dir, "a.go")}}
	// An added folder on a share is passed over, whichever comes first.
	bases := []string{`\\host\share`, "//host/share", dir}
	if got := s.ExistingFiles(bases, append(slices.Clone(networkTargets), "a.go")); !reflect.DeepEqual(got, want) {
		t.Errorf("got %+v", got)
	}
	if !reflect.DeepEqual(looked, []string{filepath.Join(dir, "a.go")}) {
		t.Errorf("looked up %q", looked)
	}
	// A folder on a share: relative names resolve onto it and are skipped too.
	looked = nil
	if got := s.ExistingFiles([]string{`\\host\share`}, []string{"a.go"}); len(got) != 0 || len(looked) != 0 {
		t.Errorf("share folder: %+v, looked up %q", got, looked)
	}
	// Local file: URLs still count.
	if networkPath("file:///C:/x", `C:\x`) || networkPath("file://localhost/x", "/x") {
		t.Error("a local file: URL taken as network")
	}
}

// Inline images are read with no click: a network path is neither read nor
// looked up, and the image does not show.
func TestReadImageSkipsNetworkPaths(t *testing.T) {
	s := &OmpService{state: &persisted{}}
	for _, target := range networkTargets {
		if got := s.ReadImage(t.TempDir(), target); got.Error != "network" || got.Data != "" {
			t.Errorf("%s: %+v", target, got)
		}
	}
	// unreadable on Linux, where \\host\share is no folder at all
	if got := s.ReadImage(`\\host\share`, "a.png"); got.Error == "" || got.Data != "" {
		t.Errorf("share folder: %+v", got)
	}
	dir := t.TempDir()
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89")
	if err := os.WriteFile(filepath.Join(dir, "a.png"), png, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := s.ReadImage(dir, "a.png"); got.Error != "" || got.MimeType != "image/png" {
		t.Errorf("local image: %+v", got)
	}
}

// networkTargets are paths on another machine as a reply could write them.
var networkTargets = []string{
	`\\host\share\a.go`,
	`//host/share/a.go`,
	`//host/share/a.go:42`,
	`file://host/share/a.go:42`,
	`\\?\UNC\host\share\a.go`,
	`\\.\pipe\x`,
	// a device path, local or not, is left alone too
	`\\?\C:\x\a.go`,
	`\/host/share/a.go`,
	`file://host/share/a.go`,
	`file://HOST.example.com/a.go`,
	`%5C%5Chost%5Cshare%5Ca.go`,
	`%2F%2Fhost%2Fshare%2Fa.go`,
}
