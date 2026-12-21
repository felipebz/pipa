package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// SessionID is the id in a session file's name, `<timestamp>_<id>.jsonl`: what
// follows the last underscore, or the whole name without its extension.
func SessionID(file string) string {
	stem := strings.TrimSuffix(filepath.Base(file), ".jsonl")
	if i := strings.LastIndex(stem, "_"); i >= 0 && i+1 < len(stem) {
		return stem[i+1:]
	}
	return stem
}

// ExportSession writes a saved conversation as an HTML page at output, with
// `omp --export <file> <output>`: omp reads the file and writes the page, and
// nothing is sent anywhere. It runs in the session's own profile; omp's words
// come back as the error when it fails. The output is always given: without
// it omp writes in the folder it runs in.
func ExportSession(ctx context.Context, opts Options, file, output string) error {
	if err := CheckTopLevelSession(file); err != nil {
		return err
	}
	if _, err := os.Stat(file); err != nil {
		return err
	}
	if !filepath.IsAbs(output) {
		return errors.New("the page's path is not absolute: " + output)
	}
	prof, _ := ProfileOf(file)
	opts.Profile = prof.Name
	// The session and the page are absolute paths: neither can be read as one of omp's options.
	_, err := runCLI(ctx, opts.Executable, os.TempDir(), configEnv(opts), 2*time.Minute, "--export", file, output)
	if err != nil {
		return errors.New(strings.TrimPrefix(strings.TrimPrefix(err.Error(), "omp --export "+file+": "), "Error: "))
	}
	return nil
}
