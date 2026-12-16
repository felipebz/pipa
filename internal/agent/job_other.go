//go:build !windows

package agent

import "os"

// processTree is a no-op: omprpc already stops omp's process group.
type processTree struct{}

func newProcessTree() (*processTree, error) { return &processTree{}, nil }

func (*processTree) add(*os.Process) error { return nil }

func (*processTree) close() {}
