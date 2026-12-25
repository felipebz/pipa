package agent

import (
	"os"

	"golang.org/x/sys/unix"
)

// stdoutRoom is the room asked for between omp and pipa, more than any of its frames takes.
const stdoutRoom = 4 << 20

// stdoutPair is what omp writes its stdout to and the end pipa reads. A pair
// of sockets, not a pipe: a pipe holds 64 KiB, and only 8 once the user's
// pipes together pass a limit of the system, which a container's network
// alone can take. omp then waits for the reader many times in each frame, and
// what it writes meanwhile piles up on disk until it gives up (see relay).
func stdoutPair() (r, w *os.File, err error) {
	fds, err := unix.Socketpair(unix.AF_UNIX, unix.SOCK_STREAM|unix.SOCK_CLOEXEC, 0)
	if err != nil {
		return os.Pipe()
	}
	// The system may give less than asked for.
	_ = unix.SetsockoptInt(fds[1], unix.SOL_SOCKET, unix.SO_SNDBUF, stdoutRoom)
	// As a pipe's of os.Pipe: closing this end ends a read in progress.
	_ = unix.SetNonblock(fds[0], true)
	return os.NewFile(uintptr(fds[0]), "omp stdout"), os.NewFile(uintptr(fds[1]), "omp stdout"), nil
}
