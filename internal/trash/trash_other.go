//go:build !linux && !windows

// Package trash moves files to the desktop's trash, where they can be
// recovered, instead of deleting them.
package trash

import (
	"os"
	"path/filepath"
	"strconv"
	"time"
)

// Move moves path into ~/.Trash, under a new name when one is taken.
func Move(path string) error {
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
