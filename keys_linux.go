//go:build linux

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// pageKeys are the keys Wails leaves alone, for the page to answer. On Linux
// Wails undoes and redoes in the page for Ctrl+Z and Ctrl+Shift+Z, each time
// GTK shows it the key; WebKitGTK shows a key the page did not take twice, so
// one press undid two steps. A key bound here gets none of that: the page
// undoes itself, once (frontend/src/lib/undo.ts).
func pageKeys() map[string]func(application.Window) {
	leave := func(application.Window) {}
	return map[string]func(application.Window){"ctrl+z": leave, "ctrl+shift+z": leave}
}
