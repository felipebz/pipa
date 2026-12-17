//go:build linux && cgo && !gtk3 && !purego

package main

/*
#cgo pkg-config: gtk4
#include <stdlib.h>
#include <gtk/gtk.h>

static void pipa_set_startup_id(void *window, const char *id) {
	gtk_window_set_startup_id(GTK_WINDOW(window), id);
}
*/
import "C"

import "unsafe"

// setActivationToken hands the window an xdg-activation token: GTK presents
// the window with it the next time, which a Wayland compositor accepts as a
// request from the user. Runs on the GTK thread.
func setActivationToken(window unsafe.Pointer, token string) {
	if window == nil {
		return
	}
	cs := C.CString(token)
	defer C.free(unsafe.Pointer(cs))
	C.pipa_set_startup_id(window, cs)
}
