package main

import (
	"os"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// notificationsAvailable reports whether macOS lets this process notify: only
// an app bundle, and Wails ends the app when it starts them outside one.
func notificationsAvailable() bool {
	exe, err := os.Executable()
	return err == nil && strings.Contains(exe, ".app/Contents/MacOS/")
}

// mayNotify asks the user's permission, the first time, and waits for it;
// after that macOS answers by itself.
func mayNotify(svc *notifications.NotificationService) (bool, error) {
	return svc.RequestNotificationAuthorization()
}
