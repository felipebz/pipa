//go:build !linux && !windows

package main

import "github.com/wailsapp/wails/v3/pkg/application"

func setTaskbarBadge(*application.WebviewWindow, int) error { return nil }
