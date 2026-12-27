//go:build !linux

package main

import (
	"log"
	"strconv"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// wailsNotifier uses Wails' notification service (toasts on Windows, the
// Notification Center on macOS), flashes the taskbar button (bounces the Dock
// icon) for attention and shows the count over its icon.
type wailsNotifier struct {
	// svc is nil where nothing can notify.
	svc *notifications.NotificationService
	win *application.WebviewWindow
	// run tells this run's toasts from older ones still in the Action Center:
	// tab ids start over at each launch.
	run string
}

func newNotifier(app *application.App, win *application.WebviewWindow, activate func(string)) notifier {
	n := &wailsNotifier{win: win, run: strconv.FormatInt(time.Now().UnixNano(), 36)}
	if !notificationsAvailable() {
		return n
	}
	n.svc = notifications.New()
	app.RegisterService(application.NewService(n.svc))
	n.svc.OnNotificationResponse(func(r notifications.NotificationResult) {
		if r.Error != nil {
			log.Printf("notification click: %v", r.Error)
			return
		}
		tab, _ := r.Response.UserInfo["tab"].(string)
		if tab == "" || r.Response.UserInfo["run"] != n.run {
			return
		}
		n.raise("")
		activate(tab)
	})
	return n
}

func (n *wailsNotifier) notify(tab, title, body string) error {
	if n.svc == nil {
		return nil
	}
	if ok, err := mayNotify(n.svc); !ok {
		return err
	}
	return n.svc.SendNotification(notifications.NotificationOptions{
		ID:    n.id(tab),
		Title: title,
		Body:  body,
		Data:  map[string]any{"tab": tab, "run": n.run},
	})
}

func (n *wailsNotifier) withdraw(tab string) {
	if n.svc != nil {
		_ = n.svc.RemoveDeliveredNotification(n.id(tab))
	}
}

func (n *wailsNotifier) id(tab string) string {
	return "pipa-" + n.run + "-" + tab
}

// attention flashes the taskbar button until the window comes to the front.
func (n *wailsNotifier) attention(on bool) {
	n.win.Flash(on)
}

func (n *wailsNotifier) badge(count int) {
	if err := setTaskbarBadge(n.win, count); err != nil {
		log.Printf("taskbar count: %v", err)
	}
}

func (n *wailsNotifier) raise(string) {
	if n.win.IsMinimised() {
		n.win.Restore()
	}
	n.win.Focus()
}
