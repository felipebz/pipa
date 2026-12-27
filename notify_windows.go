package main

import "github.com/wailsapp/wails/v3/pkg/services/notifications"

func notificationsAvailable() bool { return true }

func mayNotify(*notifications.NotificationService) (bool, error) { return true, nil }
