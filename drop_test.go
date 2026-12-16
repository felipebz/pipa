package main

import (
	"encoding/base64"
	"os"
	"path/filepath"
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
	notes := write("notes.txt", []byte("not an image"))
	big := write("big.png", append(png, make([]byte, 64)...))

	old := maxDroppedImage
	maxDroppedImage = int64(len(png) + 32)
	defer func() { maxDroppedImage = old }()

	got := readDropped([]string{shot, notes, big, filepath.Join(dir, "missing.png"), dir})
	want := []DroppedImage{
		{Name: "shot.dat", MimeType: "image/png", Data: base64.StdEncoding.EncodeToString(png)},
		{Name: "notes.txt", Error: "notImage"},
		{Name: "big.png", Error: "tooLarge"},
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
