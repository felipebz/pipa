package main

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// One pipa runs for each settings folder, which keeps the open tabs: a second
// one would reopen the same conversations, and omp splits a conversation open
// twice in two. A later launch hands its folders to the pipa already open,
// which comes to the front, and ends.

// Launched tells the UI that a later launch left folders to open, if any:
// StartupFolders has them.
type Launched struct{}

// launches holds what the command lines asked for until the UI takes it.
type launches struct {
	mu      sync.Mutex
	folders []string
	// shown closes once the window shows: nothing can come to the front before.
	shown chan struct{}
}

// activationToken names what a later launch passes on: the desktop's leave to
// take the focus, which went to the process it started.
const activationToken = "activation"

// singleInstance sets pipa up as the only one of its settings folder; nil for
// a pipa without one, and for a development build, which runs beside the
// installed pipa.
func (s *OmpService) singleInstance() *application.SingleInstanceOptions {
	if !production || s.state.path == "" {
		return nil
	}
	allowForeground()
	token := os.Getenv("XDG_ACTIVATION_TOKEN")
	if token == "" {
		token = os.Getenv("DESKTOP_STARTUP_ID")
	}
	return &application.SingleInstanceOptions{
		UniqueID:               instanceID(filepath.Dir(s.state.path)),
		AdditionalData:         map[string]string{activationToken: token},
		OnSecondInstanceLaunch: s.launchedAgain,
	}
}

// instanceID names the pipa of a settings folder. Each part of the name starts
// with a letter, as D-Bus asks.
func instanceID(dir string) string {
	sum := sha256.Sum256([]byte(dir))
	return desktopID + ".s" + hex.EncodeToString(sum[:8])
}

// launchedAgain takes over a later launch: its folders go to the UI, and the
// window comes to the front.
func (s *OmpService) launchedAgain(l application.SecondInstanceData) {
	if len(l.Args) > 0 {
		s.launches.add(foldersIn(l.Args[1:], l.WorkingDir))
	}
	<-s.launches.shown
	s.notes.raise(l.AdditionalData[activationToken])
	application.Get().Event.Emit("pipa:launched", Launched{})
}

func (l *launches) add(folders []string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.folders = append(l.folders, folders...)
}

// StartupFolders returns the folders passed on the command line
// (`pipa ~/src/project`), of this launch and of those it took over, for the UI
// to open as tabs. Each is given once.
func (s *OmpService) StartupFolders() []string {
	s.launches.mu.Lock()
	defer s.launches.mu.Unlock()
	folders := s.launches.folders
	s.launches.folders = nil
	return folders
}

// foldersIn is the folders among a command line's arguments; dir is where it ran.
func foldersIn(args []string, dir string) []string {
	var out []string
	for _, arg := range args {
		if strings.HasPrefix(arg, "-") {
			continue
		}
		if !filepath.IsAbs(arg) {
			if dir == "" {
				continue
			}
			arg = filepath.Join(dir, arg)
		}
		if st, err := os.Stat(arg); err == nil && st.IsDir() {
			out = append(out, filepath.Clean(arg))
		}
	}
	return out
}
