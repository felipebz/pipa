//go:build linux && (!cgo || purego)

// Package trash moves files to the desktop's trash, where they can be
// recovered, instead of deleting them.
package trash

import (
	"fmt"
	"os/exec"
	"strings"
)

// Move moves path to the trash with GIO's command, which comes with GLib.
func Move(path string) error {
	out, err := exec.Command("gio", "trash", "--", path).CombinedOutput()
	if err != nil {
		return fmt.Errorf("gio trash: %w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// Available reports whether path can go to the trash: GIO finds none for a
// file on a volume without a trash folder of its own (a network share, a
// volume the user cannot write a .Trash to), where deleting is for good.
func Available(path string) bool {
	out, err := exec.Command("gio", "info", "-a", "access::can-trash", "--", path).Output()
	return err == nil && strings.Contains(string(out), "access::can-trash: TRUE")
}
