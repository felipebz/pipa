package main

import (
	"strconv"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/dock"
)

var dockTile = dock.New()

// setTaskbarBadge shows count on the Dock icon; 0 takes it away.
func setTaskbarBadge(_ *application.WebviewWindow, count int) error {
	if count == 0 {
		return dockTile.RemoveBadge()
	}
	return dockTile.SetBadge(strconv.Itoa(count))
}
