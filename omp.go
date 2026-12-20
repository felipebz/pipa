package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// AppInfo describes the environment the UI runs in.
type AppInfo struct {
	OmpVersion string `json:"ompVersion"`
	// OmpError is the system's error when omp did not answer, "" when it did.
	OmpError string `json:"ompError"`
	// OmpFrom says where OmpPath came from: "located" (chosen in pipa),
	// "env" (PIPA_OMP) or "path" (PATH or the usual install folders; OmpPath
	// is "omp" when none had it).
	OmpFrom  string `json:"ompFrom"`
	AgentDir string `json:"agentDir"`
	Home     string `json:"home"`
	Cwd      string `json:"cwd"`
	// Locale is the system language (LC_ALL, LC_MESSAGES or LANG), e.g.
	// pt_BR.UTF-8. The UI picks its language from it unless the user chose one.
	Locale string `json:"locale"`
	// Version is pipa's; OmpPath the omp executable tabs run; ConfigDir the
	// folder pipa keeps its state in.
	Version   string `json:"version"`
	OmpPath   string `json:"ompPath"`
	ConfigDir string `json:"configDir"`
}

// Info reports the omp version and useful paths.
func (s *OmpService) Info() AppInfo {
	home, _ := os.UserHomeDir()
	cwd, _ := os.Getwd()
	exe, from := s.omp()
	info := AppInfo{AgentDir: agent.AgentDir(""), Home: home, Cwd: cwd, Locale: systemLocale(), Version: version, OmpPath: exe, OmpFrom: from, ConfigDir: s.configDir()}
	if v, err := agent.OmpVersion(context.Background(), exe); err != nil {
		info.OmpError = err.Error()
	} else {
		info.OmpVersion = v
	}
	return info
}

// LocateOmp asks for the omp executable and, when it answers --version,
// keeps it in pipa's settings for every tab from then on. "" when the
// dialog was cancelled.
func (s *OmpService) LocateOmp(title string) (string, error) {
	exe, err := application.Get().Dialog.OpenFile().SetTitle(title).CanChooseFiles(true).CanChooseDirectories(false).PromptForSingleSelection()
	if err != nil || exe == "" {
		return "", err
	}
	if _, err := agent.OmpVersion(context.Background(), exe); err != nil {
		return "", fmt.Errorf("%s: %w", exe, err)
	}
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	s.state.OmpPath = exe
	s.state.save()
	return exe, nil
}

// omp is the omp executable tabs run and where it came from (AppInfo.OmpFrom):
// PIPA_OMP first, chosen for this run, then the one located in pipa, then PATH.
func (s *OmpService) omp() (exe, from string) {
	if exe := os.Getenv("PIPA_OMP"); exe != "" {
		return exe, "env"
	}
	s.state.mu.Lock()
	located := s.state.OmpPath
	s.state.mu.Unlock()
	if located != "" {
		return located, "located"
	}
	return ompInPath(), "path"
}

// ForgetOmp drops the omp located in pipa: PATH and the usual install
// folders are looked in again.
func (s *OmpService) ForgetOmp() {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	s.state.OmpPath = ""
	s.state.save()
}

func (s *OmpService) ompExecutable() string {
	exe, _ := s.omp()
	return exe
}

func ompInPath() string {
	if p, err := sysenv.LookPath("omp"); err == nil {
		return p
	}
	// GUI launchers often start with a minimal PATH.
	for _, p := range ompCandidates() {
		if st, err := os.Stat(p); err == nil && !st.IsDir() {
			return p
		}
	}
	return "omp"
}

func ompCandidates() []string {
	home, _ := os.UserHomeDir()
	if runtime.GOOS != "windows" {
		var out []string
		for _, dir := range []string{".bun/bin", ".local/bin", ".npm-global/bin", ".omp/bin"} {
			out = append(out, filepath.Join(home, dir, "omp"))
		}
		return out
	}
	var out []string
	// Locations used by omp's install.ps1, bun install -g and npm install -g.
	// npm also writes omp.ps1, which needs PowerShell to run.
	if dir := os.Getenv("PI_INSTALL_DIR"); dir != "" {
		out = append(out, filepath.Join(dir, "omp.exe"))
	}
	if dir := os.Getenv("LOCALAPPDATA"); dir != "" {
		out = append(out, filepath.Join(dir, "omp", "omp.exe"))
	}
	out = append(out, filepath.Join(home, ".bun", "bin", "omp.exe"))
	if dir := os.Getenv("APPDATA"); dir != "" {
		out = append(out, filepath.Join(dir, "npm", "omp.cmd"))
	}
	return out
}

// systemLocale returns the POSIX locale messages are shown in.
func systemLocale() string {
	for _, k := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if v := os.Getenv(k); v != "" {
			return v
		}
	}
	return ""
}
