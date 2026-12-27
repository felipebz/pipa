package agent

import (
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"syscall"
)

// Why omp cannot work in a folder of this machine: FolderError's Kind.
const (
	FolderGone      = "gone"      // it does not exist any more
	FolderUnmounted = "unmounted" // its disk, Detail, is not there now: the folder may be
	FolderClosed    = "closed"    // it cannot be entered, for what Detail says
)

// FolderError is one of those.
type FolderError struct {
	Kind   string
	Detail string
}

func (e *FolderError) Error() string {
	return "folder(" + e.Kind + "): " + e.Detail
}

// CheckFolder says why omp cannot work in dir, nil when it can: starting it
// there would fail with an error that blames omp.
func CheckFolder(dir string) error {
	st, err := os.Stat(dir)
	if err == nil && st.IsDir() {
		// Its own permissions count only for what is in it.
		if _, err = os.Stat(dir + string(filepath.Separator) + "."); err == nil {
			return nil
		}
	}
	if err != nil && !notThere(err) {
		return &FolderError{Kind: FolderClosed, Detail: err.Error()}
	}
	if disk := diskAway(dir); disk != "" {
		return &FolderError{Kind: FolderUnmounted, Detail: disk}
	}
	return &FolderError{Kind: FolderGone, Detail: dir}
}

// Missing reports whether a file or folder was deleted or moved; one that
// only cannot be looked at now, or whose disk is not there, may still exist.
func Missing(name string) bool {
	_, err := os.Stat(name)
	return err != nil && notThere(err) && diskAway(name) == ""
}

func isGone(err error) bool {
	var f *FolderError
	return errors.As(err, &f) && f.Kind == FolderGone
}

// notThere: ENOTDIR is a folder of its path that is a file by now.
func notThere(err error) bool {
	return errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ENOTDIR)
}

// diskAway is the disk or share a missing file was on, when that is what is
// missing: a drive unplugged, a share not mounted. "" when it is there, and
// for one nothing here says is a disk, as a share mounted by hand.
func diskAway(name string) string {
	name = filepath.Clean(name)
	if vol := filepath.VolumeName(name); vol != "" {
		root := vol + string(filepath.Separator)
		if _, err := os.Stat(root); err != nil {
			return root
		}
		return ""
	}
	// Where desktops mount: the folder of the disk goes with it.
	for _, pattern := range []string{"/run/media/*/*", "/media/" + os.Getenv("USER") + "/*", "/run/user/*/gvfs/*", "/Volumes/*"} {
		parts, n := strings.Split(name, "/"), strings.Count(pattern, "/")+1
		if len(parts) < n {
			continue
		}
		disk := strings.Join(parts[:n], "/")
		if ok, _ := path.Match(pattern, disk); !ok {
			continue
		}
		if _, err := os.Stat(disk); err != nil {
			return disk
		}
	}
	if runtime.GOOS != "linux" {
		return ""
	}
	fstab, _ := os.ReadFile("/etc/fstab")
	mounts, _ := os.ReadFile("/proc/self/mounts")
	return unmounted(name, string(fstab), string(mounts))
}

// unmounted is the innermost mount point of fstab that name is under, when mounts does not have it.
func unmounted(name, fstab, mounts string) string {
	at := ""
	for _, m := range mountPoints(fstab) {
		if m != "/" && len(m) > len(at) && (name == m || strings.HasPrefix(name, m+"/")) {
			at = m
		}
	}
	if at == "" || slices.Contains(mountPoints(mounts), at) {
		return ""
	}
	return at
}

// mountPoints are the second fields of a table like fstab(5), where a space is \040.
func mountPoints(table string) []string {
	var out []string
	for line := range strings.Lines(table) {
		f := strings.Fields(line)
		if len(f) > 1 && !strings.HasPrefix(f[0], "#") && strings.HasPrefix(f[1], "/") {
			out = append(out, path.Clean(strings.NewReplacer(`\040`, " ", `\011`, "\t", `\134`, `\`).Replace(f[1])))
		}
	}
	return out
}
