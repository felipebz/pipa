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

// ExportSession saves a saved conversation as an HTML page, at the place the
// user picks in the system's save dialog (Downloads first), through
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

// ShowInFolder shows a file in the file manager: the page ExportSession wrote.
func (s *OmpService) ShowInFolder(path string) error {
	if !filepath.IsAbs(path) || strings.Contains(path, "\x00") {
		return errors.New("not a path: " + path)
	}
	info, err := os.Stat(path)
	if err != nil {
		return err
	}
	return showInFolder(path, !info.IsDir())
}
