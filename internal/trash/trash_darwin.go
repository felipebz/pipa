// Package trash moves files to the desktop's trash, where they can be
// recovered, instead of deleting them.
package trash

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// tool comes with macOS 15: it reaches the trash of every disk, and leaves
// the Finder able to put the file back.
const tool = "/usr/bin/trash"

// Move moves path to the trash; before macOS 15, into ~/.Trash.
func Move(path string) error {
	path, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	if _, err := os.Lstat(tool); errors.Is(err, os.ErrNotExist) {
		return moveHome(path)
	}
	out, err := exec.Command(tool, "-s", path).CombinedOutput()
	if err != nil {
		return fmt.Errorf("trash: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// moveHome moves path into ~/.Trash, under a new name when one is taken.
func moveHome(path string) error {
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	dir := filepath.Join(home, ".Trash")
	dest := filepath.Join(dir, filepath.Base(path))
	if _, err := os.Lstat(dest); err == nil {
		dest += " " + strconv.FormatInt(time.Now().UnixNano(), 36)
	}
	return os.Rename(path, dest)
}

// Available reports whether path can go to the trash: the home folder has one.
func Available(string) bool {
	home, err := os.UserHomeDir()
	if err != nil {
		return false
	}
	st, err := os.Stat(filepath.Join(home, ".Trash"))
	return err == nil && st.IsDir()
}
