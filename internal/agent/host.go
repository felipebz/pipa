package agent

import (
	"fmt"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

// hostName is a host as ssh takes it: an address or a name of its config,
// with a user or not. It starts with neither "-", which ssh would read as an
// option, nor anything a shell or a path would.
var hostName = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9._@-]*$`)

// ValidHost reports whether host can name another machine.
func ValidHost(host string) bool {
	return hostName.MatchString(host)
}

// isAbsOn reports whether p is an absolute path on host, "" for this machine.
// Another machine's paths are Unix ones, whatever this one is.
func isAbsOn(host, p string) bool {
	if host != "" {
		return path.IsAbs(p)
	}
	return filepath.IsAbs(p)
}

// CheckHostSession fails unless file can be a session on another machine: an
// absolute path of a .jsonl. Only omp there can tell whether it is one.
func CheckHostSession(file string) error {
	if !path.IsAbs(file) || !strings.HasSuffix(file, ".jsonl") || strings.ContainsAny(file, "\x00\r\n") {
		return fmt.Errorf("not a session file: %s", file)
	}
	return nil
}
