package sysenv

import (
	"slices"
	"testing"
)

func TestWithoutTheAppImage(t *testing.T) {
	const dir = "/tmp/.mount_pipaAb12"
	// As the AppImage's launcher leaves them, over the user's own.
	env := []string{
		"HOME=/home/u",
		"PATH=" + dir + "/usr/bin:/home/u/.local/bin:/usr/bin",
		"LD_LIBRARY_PATH=" + dir + "/usr/lib:" + dir + "/usr/lib/x86_64-linux-gnu:" + dir + "/usr/lib64",
		"XDG_DATA_DIRS=" + dir + "/usr/share:/usr/local/share:/usr/share",
		"GSETTINGS_SCHEMA_DIR=" + dir + "/usr/share/glib-2.0/schemas",
		"WEBKIT_INJECTED_BUNDLE_PATH=" + dir + "/usr/lib/webkitgtk-6.0/injected-bundle/",
		"APPDIR=" + dir,
		"APPIMAGE=/home/u/Apps/pipa-0.1.0-x86_64.AppImage",
		"OWD=/home/u",
		// A path that only starts like the mount point is the user's.
		"MY_DIRS=" + dir + "2/x",
		"EMPTY=",
	}
	want := []string{
		"HOME=/home/u",
		"PATH=/home/u/.local/bin:/usr/bin",
		"XDG_DATA_DIRS=/usr/local/share:/usr/share",
		"APPIMAGE=/home/u/Apps/pipa-0.1.0-x86_64.AppImage",
		"OWD=/home/u",
		"MY_DIRS=" + dir + "2/x",
		"EMPTY=",
	}
	if got := without(env, dir); !slices.Equal(got, want) {
		t.Fatalf("got\n%q\nwant\n%q", got, want)
	}
}

func TestEnvironOutsideAnAppImage(t *testing.T) {
	t.Setenv("APPIMAGE", "")
	t.Setenv("APPDIR", "/tmp/.mount_x")
	t.Setenv("LD_LIBRARY_PATH", "/tmp/.mount_x/usr/lib")
	if !slices.Contains(Environ(), "LD_LIBRARY_PATH=/tmp/.mount_x/usr/lib") {
		t.Fatal("changed the environment outside an AppImage")
	}
}
