//go:build linux

package main

import (
	"net/url"
	"os/exec"
	"path/filepath"

	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/godbus/dbus/v5"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// Wails starts the browser and the file manager with pipa's own environment,
// which in an AppImage points at its bundled libraries; from an AppImage pipa
// starts them itself, with the system's (sysenv.Environ).

// openURL opens url in the default browser.
func openURL(url string) error {
	if !sysenv.AppImage() {
		return application.Get().Browser.OpenURL(url)
	}
	return xdgOpen(url)
}

// openFile opens path in its default application.
func openFile(path string) error {
	if !sysenv.AppImage() {
		return application.Get().Browser.OpenFile(path)
	}
	return xdgOpen(path)
}

// showInFolder opens the folder path, or with selectFile the folder holding
// the file path, in the file manager.
func showInFolder(path string, selectFile bool) error {
	if !sysenv.AppImage() {
		return application.Get().Env.OpenFileManager(path, selectFile)
	}
	// The file manager's D-Bus interface, which can select the file; the
	// desktop starts the file manager, not pipa.
	if conn, err := dbus.ConnectSessionBus(); err == nil {
		defer conn.Close()
		method := "org.freedesktop.FileManager1.ShowFolders"
		if selectFile {
			method = "org.freedesktop.FileManager1.ShowItems"
		}
		uri := (&url.URL{Scheme: "file", Path: path}).String()
		if conn.Object("org.freedesktop.FileManager1", "/org/freedesktop/FileManager1").Call(method, 0, []string{uri}, "").Err == nil {
			return nil
		}
	}
	if selectFile {
		path = filepath.Dir(path)
	}
	return xdgOpen(path)
}

// xdgOpen opens target with the desktop's default application for it.
func xdgOpen(target string) error {
	cmd := exec.Command("xdg-open", target)
	cmd.Env = sysenv.Environ()
	if err := cmd.Start(); err != nil {
		return err
	}
	go cmd.Wait()
	return nil
}
