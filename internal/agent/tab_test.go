package agent

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strings"
	"testing"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// fakeServer speaks just enough of the protocol for NewClient's handshake and
// records what the host writes.
func fakeServer(t *testing.T) (*omprpc.Client, *bytes.Buffer, func()) {
	t.Helper()
	serverOut, clientIn := io.Pipe()
	clientOut, serverIn := io.Pipe()
	var got bytes.Buffer
	go func() {
		_, _ = serverIn.Write([]byte(`{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}` + "\n"))
	}()
	go func() {
		buf := make([]byte, 4096)
		for {
			n, err := serverOut.Read(buf)
			got.Write(buf[:n])
			if err != nil {
				return
			}
		}
	}()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	c, err := omprpc.NewClient(ctx, clientOut, clientIn)
	if err != nil {
		t.Fatal(err)
	}
	return c, &got, func() { _ = serverIn.Close(); _ = serverOut.Close(); _ = c.Close() }
}

func TestRespondShapes(t *testing.T) {
	c, got, done := fakeServer(t)
	defer done()
	tab := &Tab{proc: &process{client: c}}
	cases := []map[string]any{
		{"id": "a", "value": "Approve"},
		{"id": "b", "confirmed": false},
		{"id": "c", "cancelled": true},
		{"id": "d", "answers": []any{map[string]any{"id": "q", "selectedOptions": []string{"x"}}}},
		{"id": "e", "data": map[string]any{"db": "SQLite", "n": 3}},
	}
	for _, r := range cases {
		if err := tab.Respond(r); err != nil {
			t.Fatalf("respond %v: %v", r, err)
		}
	}
	time.Sleep(100 * time.Millisecond)
	lines := strings.Split(strings.TrimSpace(got.String()), "\n")
	if len(lines) != len(cases) {
		t.Fatalf("want %d frames, got %d: %q", len(cases), len(lines), got.String())
	}
	for i, line := range lines {
		var m map[string]any
		if err := json.Unmarshal([]byte(line), &m); err != nil {
			t.Fatal(err)
		}
		if m["type"] != "extension_ui_response" || m["id"] != cases[i]["id"] {
			t.Fatalf("frame %d: %s", i, line)
		}
	}
	if err := tab.Respond(map[string]any{"id": "z"}); err == nil {
		t.Fatal("expected an error for an empty response")
	}
}
