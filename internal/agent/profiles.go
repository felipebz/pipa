package agent

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

// Profile is an omp profile: a separate agent folder with its own settings,
// credentials and sessions. Name is "" for the default profile.
type Profile struct {
	Name     string `json:"name"`
	AgentDir string `json:"agentDir"`
}

// The rules of omp's normalizeProfileName (packages/utils/src/dirs.ts).
var (
	profileName     = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,63}$`)
	windowsReserved = regexp.MustCompile(`(?i)^(?:CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\..*)?$`)
)

// ValidProfile reports whether omp accepts name as a named profile.
func ValidProfile(name string) bool {
	return name != "default" && profileName.MatchString(name) && !strings.HasSuffix(name, ".") && !windowsReserved.MatchString(name)
}

// ompRoot is omp's user folder, ~/.omp, or ~/$PI_CONFIG_DIR.
func ompRoot() string {
	home, _ := os.UserHomeDir()
	name := os.Getenv("PI_CONFIG_DIR")
	if name == "" {
		name = ".omp"
	}
	return filepath.Join(home, name)
}

// AgentDir is where omp keeps a profile's state. The default profile ("")
// uses PI_CODING_AGENT_DIR, else ~/.omp/agent; a named profile always uses
// ~/.omp/profiles/<name>/agent.
func AgentDir(profile string) string {
	if profile != "" {
		return filepath.Join(ompRoot(), "profiles", profile, "agent")
	}
	if dir := os.Getenv("PI_CODING_AGENT_DIR"); dir != "" {
		return dir
	}
	return filepath.Join(ompRoot(), "agent")
}

// Profiles lists the default profile and then, by name, the folders in
// ~/.omp/profiles that omp would accept as a profile and that have an agent
// folder.
func Profiles() []Profile {
	out := []Profile{{Name: "", AgentDir: AgentDir("")}}
	entries, _ := os.ReadDir(filepath.Join(ompRoot(), "profiles"))
	for _, e := range entries {
		if !e.IsDir() || !ValidProfile(e.Name()) {
			continue
		}
		dir := AgentDir(e.Name())
		if st, err := os.Stat(dir); err == nil && st.IsDir() {
			out = append(out, Profile{Name: e.Name(), AgentDir: dir})
		}
	}
	slices.SortStableFunc(out[1:], func(a, b Profile) int { return strings.Compare(a.Name, b.Name) })
	return out
}

// ProfileOf returns the profile whose sessions folder holds file.
func ProfileOf(file string) (Profile, bool) {
	for _, p := range Profiles() {
		if checkInside(filepath.Join(p.AgentDir, "sessions"), file) == nil && isUnder(filepath.Join(p.AgentDir, "sessions"), file) {
			return p, true
		}
	}
	return Profile{}, false
}

// isUnder reports whether path lies below dir by name.
func isUnder(dir, path string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && filepath.IsLocal(rel)
}

// ProfileArg returns the profile a --profile in args selects, "" for the
// default one.
func ProfileArg(args []string) (string, bool) {
	for i, a := range args {
		v, ok := strings.CutPrefix(a, "--profile=")
		if !ok && a == "--profile" && i+1 < len(args) {
			v, ok = args[i+1], true
		}
		if ok {
			if v = strings.TrimSpace(v); v == "default" {
				v = ""
			}
			return v, true
		}
	}
	return "", false
}
