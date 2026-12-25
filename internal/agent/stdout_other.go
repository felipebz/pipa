//go:build !linux

package agent

import "os"

// stdoutPair is what omp writes its stdout to and the end pipa reads.
func stdoutPair() (r, w *os.File, err error) { return os.Pipe() }
