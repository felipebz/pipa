package agent

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// deliveryFailed is what omp logs when it ends because its output did not get
// to its client, with the reason: too much of it unread ("RPC output spool
// limit of … exceeded"), above all. It says so nowhere else.
const deliveryFailed = "RPC output delivery failed"

// deliveryFailure is why the omp process pid of a profile gave up on its
// output, in omp's words; "" when that is not how it ended. since is when the
// process started, as an older log may have the same pid.
func deliveryFailure(profile string, pid int, since time.Time) string {
	folder := ""
	if profile != "" {
		folder = filepath.Join("profiles", profile)
	}
	dirs := []string{filepath.Join(ompRoot(), folder, "logs")}
	if state := os.Getenv("XDG_STATE_HOME"); state != "" {
		dirs = append(dirs, filepath.Join(state, "omp", folder, "logs"))
	}
	// A file's time comes from a clock some milliseconds behind.
	since = since.Add(-time.Second)
	for _, dir := range dirs {
		// One a day: a process that ran past midnight has two.
		logs, _ := filepath.Glob(filepath.Join(dir, fmt.Sprintf("omp.*.%d.log", pid)))
		for _, log := range slices.Backward(logs) {
			if st, err := os.Stat(log); err != nil || st.ModTime().Before(since) {
				continue
			}
			for _, line := range slices.Backward(bytes.Split(fileEnd(log, 64<<10), []byte("\n"))) {
				var entry struct {
					Message string `json:"message"`
					Error   string `json:"error"`
				}
				if bytes.Contains(line, []byte(deliveryFailed)) && json.Unmarshal(line, &entry) == nil && entry.Message == deliveryFailed {
					return strings.TrimPrefix(entry.Error, "Error: ")
				}
			}
		}
	}
	return ""
}

// fileEnd is the last n bytes of a file, or all of it; nil when it cannot be read.
func fileEnd(path string, n int64) []byte {
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	if st, err := f.Stat(); err == nil && st.Size() > n {
		_, _ = f.Seek(-n, io.SeekEnd)
	}
	b, _ := io.ReadAll(io.LimitReader(f, n))
	return b
}
