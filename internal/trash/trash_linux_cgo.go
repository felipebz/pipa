//go:build linux && cgo && !purego

// Package trash moves files to the desktop's trash, where they can be
// recovered, instead of deleting them.
package trash

/*
#cgo pkg-config: gio-2.0
#include <stdlib.h>
#include <gio/gio.h>

static char *pipa_trash(const char *path) {
	GFile *file = g_file_new_for_path(path);
	GError *error = NULL;
	gboolean ok = g_file_trash(file, NULL, &error);
	g_object_unref(file);
	if (ok) return NULL;
	char *msg = g_strdup(error ? error->message : "could not move to the trash");
	if (error) g_error_free(error);
	return msg;
}

static gboolean pipa_can_trash(const char *path) {
	GFile *file = g_file_new_for_path(path);
	GFileInfo *info = g_file_query_info(file, G_FILE_ATTRIBUTE_ACCESS_CAN_TRASH, G_FILE_QUERY_INFO_NOFOLLOW_SYMLINKS, NULL, NULL);
	g_object_unref(file);
	if (!info) return FALSE;
	gboolean ok = g_file_info_get_attribute_boolean(info, G_FILE_ATTRIBUTE_ACCESS_CAN_TRASH);
	g_object_unref(info);
	return ok;
}
*/
import "C"

import (
	"errors"
	"unsafe"
)

// Move moves path to the trash, through GIO as the file manager does: the
// home trash, or the trash folder of the file's own volume.
func Move(path string) error {
	cs := C.CString(path)
	defer C.free(unsafe.Pointer(cs))
	msg := C.pipa_trash(cs)
	if msg == nil {
		return nil
	}
	defer C.g_free(C.gpointer(msg))
	return errors.New(C.GoString(msg))
}

// Available reports whether path can go to the trash: GIO finds none for a
// file on a volume without a trash folder of its own (a network share, a
// volume the user cannot write a .Trash to), where deleting is for good.
func Available(path string) bool {
	cs := C.CString(path)
	defer C.free(unsafe.Pointer(cs))
	return C.pipa_can_trash(cs) != 0
}
