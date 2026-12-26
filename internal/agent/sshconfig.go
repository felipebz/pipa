package agent

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

// SSHHosts lists the names the user's ssh config gives to hosts, in its
// order, for the UI to suggest. It reads names alone: what they stand for is
// ssh's to say.
func SSHHosts() []string {
	home, err := os.UserHomeDir()
	if err != nil {
		return []string{}
	}
	return sshHosts(filepath.Join(home, ".ssh"), "config", 0, []string{})
}

// sshHosts adds to names those of file, which is in dir, the config's folder,
// when it is relative, and of the files it includes.
func sshHosts(dir, file string, depth int, names []string) []string {
	// ssh's own limit is 16; a file may include itself.
	if depth > 4 {
		return names
	}
	if rest, ok := strings.CutPrefix(file, "~/"); ok {
		file = filepath.Join(filepath.Dir(dir), rest)
	} else if !filepath.IsAbs(file) {
		file = filepath.Join(dir, file)
	}
	found, _ := filepath.Glob(file)
	for _, f := range found {
		if st, err := os.Stat(f); err != nil || !st.Mode().IsRegular() {
			continue
		}
		data, err := os.ReadFile(f)
		if err != nil {
			continue
		}
		for line := range strings.Lines(string(data)) {
			words := strings.FieldsFunc(line, func(r rune) bool { return strings.ContainsRune(" \t\r\n=\"", r) })
			if len(words) < 2 {
				continue
			}
			for _, w := range words[1:] {
				if strings.HasPrefix(w, "#") {
					break
				}
				switch strings.ToLower(words[0]) {
				case "include":
					names = sshHosts(dir, w, depth+1, names)
				case "host":
					// A pattern (*, ?, !) is no name.
					if ValidHost(w) && !slices.Contains(names, w) {
						names = append(names, w)
					}
				}
			}
		}
	}
	return names
}
