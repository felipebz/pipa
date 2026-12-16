package agent

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecorder(t *testing.T) {
	var off *recorder
	off.sent("prompt", nil) // recording off: no file, no panic
	off.close()

	dir := filepath.Join(t.TempDir(), "rec")
	r, err := newRecorder(dir, "tab-1")
	if err != nil {
		t.Fatal(err)
	}
	r.mark("start", map[string]any{"cwd": "/p"})
	r.sent("prompt", map[string]any{"message": "oi"})
	r.frame(json.RawMessage(`{"type":"agent_start"}`))
	r.response("prompt", json.RawMessage(`{"ok":true}`), nil)
	r.response("abort", nil, errors.New("boom"))
	r.close()

	files, _ := filepath.Glob(filepath.Join(dir, "tab-1-*.ndjson"))
	if len(files) != 1 {
		t.Fatalf("want one recording, got %v", files)
	}
	b, err := os.ReadFile(files[0])
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		`{"cwd":"/p","pipa":"start"}`,
		`{"command":"prompt","params":{"message":"oi"},"pipa":"sent"}`,
		`{"type":"agent_start"}`,
		`{"command":"prompt","data":{"ok":true},"pipa":"response"}`,
		`{"command":"abort","error":"boom","pipa":"response"}`,
	}
	if got := strings.Split(strings.TrimSpace(string(b)), "\n"); strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("recording:\n%s", b)
	}
}

func TestRecorderOffWithoutDir(t *testing.T) {
	r, err := newRecorder("", "tab-1")
	if r != nil || err != nil {
		t.Fatalf("want no recorder, got %v %v", r, err)
	}
}
