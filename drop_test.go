package main

import (
	"encoding/base64"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func TestReadDropped(t *testing.T) {
	dir := t.TempDir()
	// A 1×1 PNG, named as if it were something else: the type comes from the bytes.
	png, _ := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==")
	write := func(name string, b []byte) string {
		p := filepath.Join(dir, name)
		if err := os.WriteFile(p, b, 0o644); err != nil {
			t.Fatal(err)
		}
		return p
	}
	shot := write("shot.dat", png)
	notes := write("notes.txt", []byte("package main\n\nfunc main() {}\n"))
	big := write("big.png", append(png, make([]byte, 64)...))
	long := write("long.log", []byte("a line of a log that is too long to attach\n"))
	// An executable: not text, whatever its name says; it goes by its path.
	elf := write("tool.txt", append([]byte("\x7fELF\x02\x01\x01\x00"), make([]byte, 64)...))

	oldImage, oldText := maxDroppedImage, maxTextFile
	maxDroppedImage, maxTextFile = int64(len(png)+32), 40
	defer func() { maxDroppedImage, maxTextFile = oldImage, oldText }()

	got := readDropped([]string{shot, notes, big, long, elf, filepath.Join(dir, "missing.png"), dir})
	want := []DroppedFile{
		{Name: "shot.dat", Kind: "image", MimeType: "image/png", Data: base64.StdEncoding.EncodeToString(png), Size: int64(len(png))},
		{Name: "notes.txt", Kind: "text", Path: notes, Size: 29},
		{Name: "big.png", Kind: "image", Size: int64(len(png) + 64), Error: "tooLarge"},
		{Name: "long.log", Kind: "path", Path: long, Size: 43},
		{Name: "tool.txt", Kind: "path", Path: elf, Size: 72},
		{Name: "missing.png", Error: "unreadable"},
		{Name: filepath.Base(dir), Error: "unreadable"},
	}
	if len(got) != len(want) {
		t.Fatalf("got %d results, want %d", len(got), len(want))
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("%d: got %+v, want %+v", i, got[i], want[i])
		}
	}
}

func TestReadFilesPasted(t *testing.T) {
	dir := t.TempDir()
	p := filepath.Join(dir, "my notes.md")
	if err := os.WriteFile(p, []byte("# notes\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	uri := (&url.URL{Scheme: "file", Path: filepath.ToSlash(p)}).String()
	if runtime.GOOS == "windows" {
		uri = (&url.URL{Scheme: "file", Path: "/" + filepath.ToSlash(p)}).String()
	}
	s := &OmpService{}
	got := s.ReadFiles([]string{uri, p, "file://server/share/x.txt", `\\server\share\y.txt`, "relative.txt"})
	if got[0] != (DroppedFile{Name: "my notes.md", Kind: "text", Path: p, Size: 8}) || got[1] != got[0] {
		t.Fatalf("a file of this machine: %+v / %+v", got[0], got[1])
	}
	// A share is refused as it is named, never opened.
	for _, d := range got[2:4] {
		if d.Error != "network" || d.Kind != "" {
			t.Fatalf("a network path: %+v", d)
		}
	}
	if got[4].Error != "unreadable" {
		t.Fatalf("a relative path: %+v", got[4])
	}
}
