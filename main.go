package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed all:frontend/dist
var assets embed.FS

func init() {
	application.RegisterEvent[FrameBatch]("omp:frames")
	application.RegisterEvent[TabClosed]("omp:closed")
	application.RegisterEvent[TabRestarting]("omp:restarting")
	application.RegisterEvent[TabRestarted]("omp:restarted")
}

func main() {
	app := application.New(application.Options{
		Name:        "pipa",
		Description: "Desktop client for oh-my-pi",
		Services: []application.Service{
			application.NewService(NewOmpService()),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
		// Wayland compositors match the window to its .desktop file (and icon)
		// by this id; without it Wails uses org.wails.pipa.
		Linux: application.LinuxOptions{
			ApplicationID: "io.github.felipebz.pipa",
		},
	})

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "pipa",
		Width:            1360,
		Height:           860,
		MinWidth:         720,
		MinHeight:        480,
		BackgroundColour: application.NewRGB(18, 18, 18),
		URL:              "/",
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
