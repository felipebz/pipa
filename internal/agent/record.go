package agent

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// recorder appends a tab's traffic to an NDJSON file for test fixtures: each
// frame from omp as the UI receives it, and lines tagged "pipa" for what the
// UI sent and got back. A nil recorder records nothing.
type recorder struct {
	mu sync.Mutex
	f  *os.File
}

func newRecorder(dir, tabID string) (*recorder, error) {
	if dir == "" {
		return nil, nil
	}
	// A recording holds whole conversations: the user's to read only.
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	name := fmt.Sprintf("%s-%s.ndjson", tabID, time.Now().UTC().Format("20060102T150405.000Z"))
	f, err := os.OpenFile(filepath.Join(dir, name), os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o600)
	if err != nil {
		return nil, err
	}
	return &recorder{f: f}, nil
}

func (r *recorder) line(b []byte) {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	_, _ = r.f.Write(append(b, '\n'))
}

func (r *recorder) frame(b json.RawMessage) { r.line(b) }

func (r *recorder) mark(kind string, fields map[string]any) {
	if r == nil {
		return
	}
	m := map[string]any{"pipa": kind}
	for k, v := range fields {
		m[k] = v
	}
	b, err := json.Marshal(m)
	if err != nil {
		return
	}
	r.line(b)
}

func (r *recorder) sent(command string, params any) {
	r.mark("sent", map[string]any{"command": command, "params": params})
}

func (r *recorder) response(command string, data any, err error) {
	if err != nil {
		r.mark("response", map[string]any{"command": command, "error": err.Error()})
		return
	}
	r.mark("response", map[string]any{"command": command, "data": data})
}

func (r *recorder) close() {
	if r == nil {
		return
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	_ = r.f.Close()
}
