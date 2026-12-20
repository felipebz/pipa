// Package sysenv is the environment pipa gives the programs it starts.
package sysenv

import (
	"os"
	"strings"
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
func Environ() []string {
	env := os.Environ()
	if !AppImage() {
		return env
	}
	return without(env, os.Getenv("APPDIR"))
}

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
