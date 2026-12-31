package main

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestResolveLink(t *testing.T) {
	base := t.TempDir()
	abs := filepath.Join(base, "out", "report.html")
	fileURL := "file://" + filepath.ToSlash(abs)
	if runtime.GOOS == "windows" {
		fileURL = "file:///" + filepath.ToSlash(abs)
	}
	for _, c := range []struct{ target, want string }{
		{"artifacts/242508/run/relatorio.html", filepath.Join(base, "artifacts", "242508", "run", "relatorio.html")},
		{"./docs/My%20Notes.md#intro", filepath.Join(base, "docs", "My Notes.md")},
		{"report.html?x=1", filepath.Join(base, "report.html")},
		{"../sibling/a.txt", filepath.Join(filepath.Dir(base), "sibling", "a.txt")},
		{abs, abs},
		{fileURL, abs},
	} {
		got, err := resolveLink(base, c.target)
		if err != nil || got != c.want {
			t.Errorf("resolveLink(%q) = %q, %v; want %q", c.target, got, err, c.want)
		}
	}
	if runtime.GOOS == "windows" {
		if got, _ := resolveLink(base, "file://server/share/a.pdf"); got != `\\server\share\a.pdf` {
			t.Errorf("UNC file URL: %q", got)
		}
	}
	for _, target := range []string{"", "#top", "  "} {
		if got, err := resolveLink(base, target); err == nil {
			t.Errorf("resolveLink(%q) = %q, want an error", target, got)
		}
	}
	if got, err := resolveLink("", "a.txt"); err == nil {
		t.Errorf("relative link without a folder = %q", got)
	}
}

// The addresses the UI makes of a link (linkRefs): a name's own %, ? and # escaped.
func TestResolveLinkOfOddNames(t *testing.T) {
	base := t.TempDir()
	for _, c := range []struct{ target, want string }{
		{"src/app.go:42", "src/app.go:42"},
		{"src/app.go%23L42", "src/app.go#L42"},
		{"C%23/my app.cs", "C#/my app.cs"},
		{"a%2520b.go", "a%20b.go"},
		{"why%3F.go", "why?.go"},
	} {
		want := filepath.Join(base, filepath.FromSlash(c.want))
		if got, err := resolveLink(base, c.target); err != nil || got != want {
			t.Errorf("resolveLink(%q) = %q, %v; want %q", c.target, got, err, want)
		}
		fileURL := "file:///" + strings.TrimPrefix(filepath.ToSlash(base), "/") + "/" + c.target
		if got, err := resolveLink("", fileURL); err != nil || got != want {
			t.Errorf("resolveLink(%q) = %q, %v; want %q", fileURL, got, err, want)
		}
	}
}

func TestInEditor(t *testing.T) {
	dir := t.TempDir()
	for name, content := range map[string]string{
		"app.go": "package main\n", "Makefile": "all:\n", "run.sh": "#!/bin/sh\n", "empty.ts": "",
		"notes.md": "# Notes\n", "data.json": "{}", "page.html": "<html></html>",
		"tool.exe": "MZ\x90\x00\x03\x00\x00\x00", "tool": "\x7fELF\x02\x01\x01\x00", "all.zip": "PK\x03\x04\x14\x00\x00\x00", "doc.pdf": "%PDF-1.7\n",
		"src/a.go": "package src\n",
	} {
		writeIn(t, dir, name, content)
	}
	for _, c := range []struct {
		name          string
		plain, atLine bool
	}{
		{"app.go", true, true},
		{"Makefile", true, true},
		{"run.sh", true, true},
		{"empty.ts", true, true},
		// their own app, unless the link names a line
		{"notes.md", false, true},
		{"data.json", false, true},
		{"page.html", false, true},
		// not text: a line changes nothing
		{"tool.exe", false, false},
		{"tool", false, false},
		{"all.zip", false, false},
		{"doc.pdf", false, false},
		{"src", false, false},
	} {
		path, info, err := statLink(dir, c.name)
		if err != nil {
			t.Fatal(err)
		}
		if plain, atLine := inEditor(path, info, 0), inEditor(path, info, 42); plain != c.plain || atLine != c.atLine {
			t.Errorf("%s: %v without a line, %v at one; want %v, %v", c.name, plain, atLine, c.plain, c.atLine)
		}
	}
}

func TestAudioAndVideoAreDocuments(t *testing.T) {
	for _, ext := range []string{"mp3", "wav", "m4a", "aac", "flac", "ogg", "oga", "opus", "mp4", "m4v", "mov", "webm", "mkv", "MP3"} {
		if !isDocument("/a/b." + ext) {
			t.Errorf("%s is not a document", ext)
		}
	}
	for _, ext := range []string{"obj", "gltf", "glb", "stl"} {
		if isDocument("/a/b." + ext) {
			t.Errorf("%s is a document", ext)
		}
	}
}

func TestOpenLinkAtItsLine(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("the editor is a shell script")
	}
	dir := t.TempDir()
	writeIn(t, dir, "C#/my app.cs", "class A {}\n")
	writeIn(t, dir, "editor", "#!/bin/sh\necho \"$*\" > \"$0.log\"\n")
	editor := filepath.Join(dir, "editor")
	if err := os.Chmod(editor, 0o755); err != nil {
		t.Fatal(err)
	}
	s := &OmpService{tabs: localTabs(), state: &persisted{Editor: &EditorChoice{Preset: "custom", Command: `"` + editor + `" {line} {col} {file}`}}}
	if err := s.OpenLink("tab", dir, "C%23/my%20app.cs", 42, 5); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(editor + ".log")
	if want := "42 5 " + filepath.Join(dir, "C#", "my app.cs"); strings.TrimSpace(string(got)) != want {
		t.Errorf("the editor got %q, want %q", got, want)
	}
	if err := s.OpenLink("tab", dir, "none.go", 1, 0); err == nil || !strings.HasPrefix(err.Error(), "not found: ") {
		t.Errorf("a missing file: %v", err)
	}
}

func TestReadImage(t *testing.T) {
	dir := t.TempDir()
	png := []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")
	svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg"/>`)
	must := func(err error) {
		if err != nil {
			t.Fatal(err)
		}
	}
	must(os.MkdirAll(filepath.Join(dir, "build"), 0o755))
	must(os.WriteFile(filepath.Join(dir, "build", "appicon.png"), png, 0o644))
	must(os.WriteFile(filepath.Join(dir, "draw.svg"), svg, 0o644))
	must(os.WriteFile(filepath.Join(dir, "notes.txt"), []byte("hello"), 0o644))
	for _, c := range []struct{ target, mime, err string }{
		{"build/appicon.png", "image/png", ""},
		{"draw.svg", "image/svg+xml", ""},
		{"notes.txt", "", "notImage"},
		{"missing.png", "", "unreadable"},
	} {
		got := readImage(dir, c.target)
		if got.MimeType != c.mime || got.Error != c.err || (c.err == "" && got.Data == "") {
			t.Errorf("ReadImage(%q) = %s %q %d bytes; want %s %q", c.target, got.MimeType, got.Error, len(got.Data), c.mime, c.err)
		}
	}
}

// A reply's image is read with no click: an SVG past the image limit, or a
// link to a device that never ends, is refused, not read whole.
func TestReadImageIsBounded(t *testing.T) {
	old := maxDroppedImage
	maxDroppedImage = 1 << 10
	t.Cleanup(func() { maxDroppedImage = old })
	dir := t.TempDir()
	big := []byte(`<svg xmlns="http://www.w3.org/2000/svg">` + strings.Repeat("<g/>", 400) + `</svg>`)
	if err := os.WriteFile(filepath.Join(dir, "big.svg"), big, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := readImage(dir, "big.svg"); got.Error != "tooLarge" || got.Data != "" {
		t.Errorf("big.svg: %q, %d bytes", got.Error, len(got.Data))
	}
	if runtime.GOOS == "windows" {
		return
	}
	if err := os.Symlink("/dev/zero", filepath.Join(dir, "zero.svg")); err != nil {
		t.Fatal(err)
	}
	if got := readImage(dir, "zero.svg"); got.Error != "unreadable" || got.Data != "" {
		t.Errorf("zero.svg: %q, %d bytes", got.Error, len(got.Data))
	}
}

func TestReadText(t *testing.T) {
	dir := t.TempDir()
	plan := filepath.Join(dir, "demo-plan.md")
	bin := filepath.Join(dir, "blob.bin")
	if err := os.WriteFile(plan, []byte("# Plan\n\n1. Do it.\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bin, []byte{0, 1, 2, 0, 3}, 0o644); err != nil {
		t.Fatal(err)
	}
	s := &OmpService{tabs: localTabs()}
	if got, err := s.ReadText("tab", plan); err != nil || got != "# Plan\n\n1. Do it.\n" {
		t.Errorf("ReadText(plan) = %q, %v", got, err)
	}
	latin, utf16, bom := filepath.Join(dir, "latin.txt"), filepath.Join(dir, "utf16.txt"), filepath.Join(dir, "bom.txt")
	writeIn(t, dir, "latin.txt", "caf\xe9\n")
	writeIn(t, dir, "utf16.txt", "\xff\xfea\x00\n\x00")
	writeIn(t, dir, "bom.txt", "\ufeffcafé\n")
	if got, err := s.ReadText("tab", bom); err != nil || got != "café\n" {
		t.Errorf("ReadText(bom) = %q, %v", got, err)
	}
	for _, c := range []struct{ target, err string }{
		{bin, "binary"},
		{latin, "encoding"},
		{utf16, "encoding"},
		{filepath.Join(dir, "missing.md"), "unreadable"},
		{"demo-plan.md", "unreadable"},
		{`\\server\share\plan.md`, "network"},
		{"//server/share/plan.md", "network"},
		{"file://server/share/plan.md", "network"},
	} {
		if _, err := s.ReadText("tab", c.target); err == nil || err.Error() != c.err {
			t.Errorf("ReadText(%q) error = %v; want %s", c.target, err, c.err)
		}
	}
}
