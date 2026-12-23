//go:build !linux

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// pageKeys are the keys Wails leaves alone, for the page to answer: none
// here, where the webview undoes and redoes by itself.
func pageKeys() map[string]func(application.Window) {
	return nil
}
