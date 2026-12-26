package main

import (
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestFoldersInACommandLine(t *testing.T) {
	dir := t.TempDir()
	sub := filepath.Join(dir, "sub")
	if err := os.Mkdir(sub, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "file"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	args := []string{"sub", "--flag", ".", sub, "file", "gone", "sub/.."}
	if got, want := foldersIn(args, dir), []string{sub, dir, sub, dir}; !slices.Equal(got, want) {
		t.Errorf("got %q, want %q", got, want)
	}
	// Where it ran is not known: only whole paths tell a folder.
	if got, want := foldersIn(args, ""), []string{sub}; !slices.Equal(got, want) {
		t.Errorf("without a folder: got %q, want %q", got, want)
	}
}

// D-Bus takes no other characters, nor a part that starts with a digit.
func TestInstanceIDIsOneForEachSettingsFolder(t *testing.T) {
	valid := regexp.MustCompile(`^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$`)
	seen := map[string]string{}
	for _, dir := range []string{"/home/u/.config/pipa", "/home/v/.config/pipa", `C:\Users\Zé da Silva\AppData\Roaming\pipa`, "/tmp/omp-dev/config/pipa"} {
		id := instanceID(dir)
		if !valid.MatchString(id) || id != instanceID(dir) {
			t.Errorf("%s: %q", dir, id)
		}
		if other, ok := seen[id]; ok {
			t.Errorf("%s and %s are one pipa", dir, other)
		}
		seen[id] = dir
	}
}

type raises struct {
	notifier
	tokens chan string
}

func (r raises) raise(token string) { r.tokens <- token }

// A launch that comes before the window shows waits for it; the folders it
// asks for are there for the page at once, and only once.
func TestLaunchedAgain(t *testing.T) {
	dir := t.TempDir()
	application.New(application.Options{})
	r := raises{tokens: make(chan string, 1)}
	s := &OmpService{notes: r}
	s.launches.shown = make(chan struct{})
	s.launches.add([]string{"/first"})
	go s.launchedAgain(application.SecondInstanceData{Args: []string{"pipa", "."}, WorkingDir: dir, AdditionalData: map[string]string{activationToken: "tok"}})
	select {
	case <-r.tokens:
		t.Fatal("raised a window that does not show yet")
	case <-time.After(50 * time.Millisecond):
	}
	if got := s.StartupFolders(); !slices.Equal(got, []string{"/first", dir}) {
		t.Errorf("folders %q", got)
	}
	if got := s.StartupFolders(); len(got) != 0 {
		t.Errorf("given again: %q", got)
	}
	close(s.launches.shown)
	select {
	case token := <-r.tokens:
		if token != "tok" {
			t.Errorf("token %q", token)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the window did not come to the front")
	}
	// With nothing on its command line, only the window comes.
	s.launchedAgain(application.SecondInstanceData{Args: []string{"pipa"}, WorkingDir: dir})
	if got := s.StartupFolders(); len(got) != 0 || <-r.tokens != "" {
		t.Errorf("folders %q", got)
	}
}
