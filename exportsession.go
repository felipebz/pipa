package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// ExportTab is ExportSession for the conversation open in tab id.
func (s *OmpService) ExportTab(id string) (string, error) {
	tab, err := s.localTab(id)
	if err != nil {
		return "", err
	}
	return s.ExportSession(tab.SessionFile())
}

// ExportSession saves a conversation of the list as an HTML page, at the
// place the user picks in the system's save dialog (Downloads first), through
// `omp --export`: nothing is sent anywhere. It returns the page's path, ""
// when the dialog was cancelled; a failure is omp's own words.
func (s *OmpService) ExportSession(file string) (string, error) {
	if err := agent.CheckTopLevelSession(file); err != nil {
		return "", err
	}
	out, err := application.Get().Dialog.SaveFile().
		SetMessage("HTML").
		SetFilename("omp-session-"+agent.SessionID(file)+".html").
		SetDirectory(downloadsDir()).
		AddFilter("HTML", "*.html").
		CanCreateDirectories(true).
		PromptForSingleSelection()
	if err != nil || out == "" {
		return "", err
	}
	if filepath.Ext(out) == "" {
		out += ".html"
	}
	opts, err := s.ompOptions("")
	if err != nil {
		return "", err
	}
	if err := agent.ExportSession(context.Background(), opts, file, out); err != nil {
		return "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.exports == nil {
		s.exports = map[string]bool{}
	}
	s.exports[out] = true
	return out, nil
}

// downloadsDir is the user's Downloads folder, or their home when it has none.
func downloadsDir() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	if d := filepath.Join(home, "Downloads"); isDir(d) {
		return d
	}
	return home
}

func isDir(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// OpenExport opens a page ExportSession wrote, or shows it in its folder. It
// belongs to no tab, so it takes no other path.
func (s *OmpService) OpenExport(path string, inFolder bool) error {
	s.mu.Lock()
	exported := s.exports[path]
	s.mu.Unlock()
	if !exported {
		return errors.New("not a page exported here: " + path)
	}
	if inFolder {
		return showPath(path)
	}
	_, info, err := statLink("", path)
	if err != nil {
		return err
	}
	return openPath(path, info)
}

// ShowInFolder shows a file tab id names in the file manager.
func (s *OmpService) ShowInFolder(id, path string) error {
	if _, err := s.localTab(id); err != nil {
		return err
	}
	if !filepath.IsAbs(path) || strings.Contains(path, "\x00") {
		return errors.New("not a path: " + path)
	}
	return showPath(path)
}

func showPath(path string) error {
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	return showInFolder(path, !info.IsDir())
}
