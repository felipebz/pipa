//go:build linux && (!cgo || gtk3 || purego)

package main

import "unsafe"

// setActivationToken needs cgo and GTK 4 to reach the window; without them
// a click on a notification raises the window only where the compositor
// allows it.
func setActivationToken(unsafe.Pointer, string) {}
