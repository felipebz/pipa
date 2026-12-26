package main

import "github.com/wailsapp/wails/v3/pkg/w32"

// allowForeground lets another process take the foreground, which Windows gave
// to this one as the user started it: the pipa already open needs it to come
// to the front.
func allowForeground() {
	w32.AllowSetForegroundWindow(w32.ASFW_ANY)
}
