//go:build !darwin

package main

import "github.com/wailsapp/wails/v3/pkg/application"

// setMenu does nothing: the window has no menu bar.
func setMenu(*application.App) {}
