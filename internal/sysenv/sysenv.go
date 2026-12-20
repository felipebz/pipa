// Package sysenv is the environment pipa gives the programs it starts.
package sysenv

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
)

// AppImage reports whether pipa runs from an AppImage, whose launcher points
// the library, data and WebKit paths at the libraries it bundles.
func AppImage() bool {
	return os.Getenv("APPIMAGE") != "" && os.Getenv("APPDIR") != ""
}

// Environ is os.Environ() for a program pipa starts: from an AppImage,
// without the AppImage's own entries in each variable, which are for pipa's
// bundled GTK and WebKit and would break system programs (omp and what it
// runs, git, the browser) built against the system's libraries.
//
// On Linux and macOS, PATH is the user's shell's too, once Start has read it:
// pipa opened from a menu or an AppImage has the graphical session's short
// PATH, not the one the shell's rc files build (uv in ~/.local/bin, say).
// Environ waits for that reading, which Start bounds in time.
func Environ() []string {
	if started.Load() {
		<-resolved
	}
	env := os.Environ()
	if p := loginPATH; p != "" {
		env = setPATH(env, p)
	}
	if !AppImage() {
		return env
	}
	return without(env, os.Getenv("APPDIR"))
}

// LookPath is exec.LookPath over the PATH Environ gives the programs pipa
// starts: the user's shell's too, so what the shell finds, pipa finds, even
// when it was opened from a menu. It waits for that reading as Environ does.
func LookPath(name string) (string, error) {
	if strings.ContainsRune(name, filepath.Separator) {
		return exec.LookPath(name)
	}
	if started.Load() {
		<-resolved
	}
	path := os.Getenv("PATH")
	if loginPATH != "" {
		path = union(loginPATH, path)
	}
	if AppImage() {
		path0 := path
		path = ""
		for _, kv := range without([]string{"PATH=" + path0}, os.Getenv("APPDIR")) {
			path, _ = strings.CutPrefix(kv, "PATH=")
		}
	}
	for _, dir := range filepath.SplitList(path) {
		if dir == "" {
			continue
		}
		if p, err := exec.LookPath(filepath.Join(dir, name)); err == nil {
			return p, nil
		}
	}
	return "", &exec.Error{Name: name, Err: exec.ErrNotFound}
}

// setPATH is env with PATH as the shell's entries first, then the current
// ones the shell lacks.
func setPATH(env []string, shell string) []string {
	out := make([]string, 0, len(env)+1)
	cur := ""
	for _, kv := range env {
		if v, ok := strings.CutPrefix(kv, "PATH="); ok {
			cur = v
			continue
		}
		out = append(out, kv)
	}
	return append(out, "PATH="+union(shell, cur))
}

// union is the entries of a then those of b that a lacks, without repeats or
// empty entries.
func union(a, b string) string {
	seen := map[string]bool{}
	var out []string
	for _, list := range []string{a, b} {
		for _, p := range strings.Split(list, string(os.PathListSeparator)) {
			if p != "" && !seen[p] {
				seen[p] = true
				out = append(out, p)
			}
		}
	}
	return strings.Join(out, string(os.PathListSeparator))
}

var (
	started atomic.Bool
	// resolved closes when the shell's PATH is read, or when that failed or ran out of time
	resolved = make(chan struct{})
	// loginPATH is the shell's PATH; read only after resolved closes
	loginPATH string
)

// without drops from env the entries of each list variable that are dir or
// under it, and the variables left with none. The lists are split on ':',
// as on Linux, the only system with AppImages.
func without(env []string, dir string) []string {
	out := make([]string, 0, len(env))
	for _, kv := range env {
		k, v, _ := strings.Cut(kv, "=")
		if !strings.Contains(v, dir) {
			out = append(out, kv)
			continue
		}
		var keep []string
		for _, p := range strings.Split(v, ":") {
			if p != dir && !strings.HasPrefix(p, dir+"/") {
				keep = append(keep, p)
			}
		}
		if len(keep) > 0 {
			out = append(out, k+"="+strings.Join(keep, ":"))
		}
	}
	return out
}
