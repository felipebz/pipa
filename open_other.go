//go:build !linux

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// openURL opens url in the default browser.
func openURL(url string) error { return application.Get().Browser.OpenURL(url) }

// openFile opens path in its default application.
func openFile(path string) error { return application.Get().Browser.OpenFile(path) }

// showInFolder opens the folder path, or with selectFile the folder holding
// the file path, in the file manager.
func showInFolder(path string, selectFile bool) error {
	return application.Get().Env.OpenFileManager(path, selectFile)
}
