package trash

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestMove(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pipa trash test.txt")
	if err := os.WriteFile(path, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := Move(path); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Lstat(path); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("still there: %v", err)
	}
	if err := Move(path); err == nil {
		t.Error("a file that is not there was moved")
	}
}
