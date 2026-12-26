package agent

import (
	"os"
	"path/filepath"
	"slices"
	"testing"
)

func TestSSHHosts(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	if got := SSHHosts(); got == nil || len(got) != 0 {
		t.Errorf("without a config: %v", got)
	}
	for name, text := range map[string]string{
		"config":          "# Host commented\nInclude conf.d/*\nHost box me@lan *.corp !not web? # Host no\n  HostName 10.0.0.1\nhost=\"quoted\"\nHost *\n  User u\nMatch host other\nHost box -evil\n",
		"conf.d/work":     "Host build\n  Hostname build.lan\nInclude ~/.ssh/config\n",
		"conf.d/dir/deep": "Host deep\n",
	} {
		p := filepath.Join(home, ".ssh", filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	got := SSHHosts()
	slices.Sort(got)
	if want := []string{"box", "build", "me@lan", "quoted"}; !slices.Equal(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}
