package main

import (
	"embed"
	"log"
	"os"
	"os/signal"
	"runtime"
	"syscall"

	"github.com/felipebz/pipa/internal/askpass"
	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

//go:embed all:frontend/dist
var assets embed.FS

func init() {
	application.RegisterEvent[FrameBatch]("omp:frames")
	application.RegisterEvent[TabClosed]("omp:closed")
	application.RegisterEvent[TabRestarting]("omp:restarting")
	application.RegisterEvent[TabRestarted]("omp:restarted")
	application.RegisterEvent[string]("omp:slept")
	application.RegisterEvent[TabWoke]("omp:woke")
	application.RegisterEvent[FilesDropped]("pipa:files-dropped")
	application.RegisterEvent[LoginOutput]("login:output")
	application.RegisterEvent[LoginExit]("login:exit")
	application.RegisterEvent[CloseRequested]("pipa:close-requested")
	application.RegisterEvent[TabActivated]("pipa:activate-tab")
	application.RegisterEvent[FocusChanged]("pipa:focus")
	application.RegisterEvent[SessionsChanged]("pipa:sessions")
	application.RegisterEvent[SearchBatch]("pipa:search")
	application.RegisterEvent[OmpUpdateStatus]("pipa:omp-update")
	application.RegisterEvent[Launched]("pipa:launched")
	application.RegisterEvent[[]ScheduleInfo]("pipa:schedules")
}

func main() {
	// ssh runs pipa again to ask something of the pipa that started it.
	if askpass.Asking() {
		os.Exit(askpass.Main(os.Args[1:]))
	}
	svc := NewOmpService()
	opts := application.Options{
		Name:        "pipa",
		Description: "Desktop client for oh-my-pi",
		Services: []application.Service{
			application.NewService(svc),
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
			ApplicationID: desktopID,
		},
		// A later launch ends in New.
		SingleInstance: svc.singleInstance(),
	}
	if runtime.GOOS == "darwin" {
		// Cmd+Q and the Dock end the app without closing its window.
		opts.ShouldQuit = svc.mayClose
	}
	app := application.New(opts)
	if runtime.GOOS == "darwin" {
		// Wails ends the app on these too, and ShouldQuit would ask: a kill gets no answer.
		kill := make(chan os.Signal, 1)
		signal.Notify(kill, os.Interrupt, syscall.SIGTERM)
		go func() {
			<-kill
			svc.Quit()
		}()
	}
	setMenu(app)
	sysenv.Start()

	// Hidden until the app starts and the screens are known: showWindow sizes
	// it to the screen and the last run.
	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "pipa",
		Hidden:           true,
		Width:            defaultWidth,
		Height:           defaultHeight,
		MinWidth:         720,
		MinHeight:        480,
		BackgroundColour: application.NewRGB(29, 29, 30),
		URL:              "/",
		// Files dropped on elements with data-file-drop-target come here. Off,
		// WebKitGTK would only give the page the file URIs and then navigate
		// to the dropped file.
		EnableFileDrop: true,
		KeyBindings:    pageKeys(),
	})
	// Closing the window ends every conversation: the UI confirms it when one
	// is still working, then calls Quit.
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !svc.mayClose() {
			e.Cancel()
			return
		}
		svc.rememberWindow()
	})
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		svc.showWindow(app, win)
	})
	win.OnWindowEvent(events.Common.WindowFilesDropped, func(e *application.WindowEvent) {
		go emitDroppedFiles(e.Context().DroppedFiles())
	})
	svc.attach(app, win)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
