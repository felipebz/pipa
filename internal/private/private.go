// Package private writes pipa's own files where only the user can read them:
// the state, the tab list and the session cache hold project paths,
// conversation titles and the start of prompts, as omp keeps its sessions
// in a folder only the user can open.
package private

import (
	"os"
	"path/filepath"
)

// WriteFile replaces the file at path with data, through a temporary file
// renamed over it: a crash in the middle leaves the previous one whole. The
// file can be read by the user only, and so can its folder, pipa's own, made
// so too when it was created more open before.
func WriteFile(path string, data []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	if err := os.Chmod(dir, 0o700); err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	// A temporary file left over from before keeps the mode it had.
	if err := f.Chmod(0o600); err != nil {
		f.Close()
		return err
	}
	if _, err := f.Write(data); err != nil {
		f.Close()
		return err
	}
	// On the disk before it takes the place of the other: a power cut after leaves either.
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp, path); err != nil {
		return err
	}
	// So that it took the place of the other is on the disk too, where a folder can be synced.
	if d, err := os.Open(dir); err == nil {
		_ = d.Sync()
		d.Close()
	}
	return nil
}
