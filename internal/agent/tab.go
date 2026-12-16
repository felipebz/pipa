// Package agent runs one `omp --mode rpc-ui` process per tab and relays its
// frames to the UI in small batches.
package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"os/exec"
	"sync"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// flushInterval batches frames so a fast token stream costs one UI update
// per display frame instead of one per token.
const flushInterval = 16 * time.Millisecond

// Sink receives frame batches and the end of a tab's process.
type Sink interface {
	Frames(tabID string, frames []json.RawMessage)
	Closed(tabID string, reason string)
}

// Options start a tab.
type Options struct {
	ID         string
	Cwd        string
	Executable string   // omp binary; "omp" when empty
	ExtraArgs  []string // passed after the mode flags
	Env        []string // added to the process environment
	RecordDir  string   // when set, the tab's traffic is recorded there
}

// Tab is one live omp process.
type Tab struct {
	ID     string
	Cwd    string
	client *omprpc.Client
	tree   *processTree
	rec    *recorder
	sink   Sink

	mu     sync.Mutex
	closed bool
	done   chan struct{}
}

// Start launches omp in rpc-ui mode and subscribes to the frames the UI needs.
func Start(ctx context.Context, opts Options, sink Sink) (*Tab, error) {
	exe := opts.Executable
	if exe == "" {
		exe = "omp"
	}
	args := append([]string{"--mode", "rpc-ui", "--no-title"}, opts.ExtraArgs...)
	cmd := exec.Command(exe, args...)
	cmd.Dir = opts.Cwd
	cmd.Env = append(os.Environ(), opts.Env...)
	cmd.Stderr = &stderrTail{}
	HideConsole(cmd)

	rec, err := newRecorder(opts.RecordDir, opts.ID)
	if err != nil {
		return nil, fmt.Errorf("recording: %w", err)
	}
	// The sanitizer reads these to replace personal paths.
	rec.mark("start", map[string]any{"cwd": opts.Cwd, "agentDir": AgentDir()})
	tree, err := newProcessTree()
	if err != nil {
		rec.close()
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	startCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	client, err := omprpc.Start(startCtx, cmd)
	if err != nil {
		tree.close()
		rec.close()
		if tail := cmd.Stderr.(*stderrTail).String(); tail != "" {
			return nil, fmt.Errorf("omp failed to start: %w\n%s", err, tail)
		}
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	// omprpc.Start gives no hook between starting omp and its ready frame,
	// so omp joins the job only now and anything it started before ready
	// escapes it. Acceptable: shells, subagents and tools only start once a
	// prompt arrives.
	if err := tree.add(cmd.Process); err != nil {
		_ = client.Close()
		tree.close()
		rec.close()
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	t := &Tab{ID: opts.ID, Cwd: opts.Cwd, client: client, tree: tree, rec: rec, sink: sink, done: make(chan struct{})}
	go t.pump()

	// Full subagent events power the live transcript in the subagent panel;
	// delta projection keeps the main stream small.
	if _, err := t.Call(ctx, "set_subagent_subscription", map[string]any{"level": "events"}); err != nil {
		t.Close()
		return nil, err
	}
	if _, err := t.Call(ctx, "set_event_filter", map[string]any{"events": nil, "messageUpdates": "delta"}); err != nil {
		t.Close()
		return nil, err
	}
	return t, nil
}

// Call sends one command and returns its response data.
func (t *Tab) Call(ctx context.Context, command string, params any) (json.RawMessage, error) {
	timeout := 30 * time.Second
	switch command {
	case "compact", "handoff", "bash", "navigate_tree", "get_available_models", "login":
		timeout = 10 * time.Minute
	}
	if t.rec == nil {
		return t.client.Call(ctx, command, params, timeout)
	}
	t.rec.sent(command, params)
	data, err := t.client.Call(ctx, command, params, timeout)
	var v any
	if len(data) > 0 {
		v = data
	}
	t.rec.response(command, v, err)
	return data, err
}

// Messages returns the whole transcript of the active session.
func (t *Tab) Messages(ctx context.Context) ([]omprpc.AgentMessage, error) {
	if t.rec == nil {
		return t.client.GetMessages(ctx)
	}
	t.rec.sent("get_messages", nil)
	msgs, err := t.client.GetMessages(ctx)
	t.rec.response("get_messages", msgs, err)
	return msgs, err
}

// Respond answers an extension_ui_request. The response is the JSON object
// the protocol expects, minus `type`.
func (t *Tab) Respond(raw map[string]any) error {
	msg := make(map[string]any, len(raw)+1)
	maps.Copy(msg, raw)
	msg["type"] = "extension_ui_response"
	b, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(b, &probe); err != nil {
		return err
	}
	var variant omprpc.RpcInboundVariant
	switch {
	case probe["cancelled"] != nil:
		var v omprpc.CancelUiResponse
		err = json.Unmarshal(b, &v)
		variant = v
	case probe["confirmed"] != nil:
		var v omprpc.ConfirmUiResponse
		err = json.Unmarshal(b, &v)
		variant = v
	case probe["answers"] != nil:
		var v omprpc.AnswersUiResponse
		err = json.Unmarshal(b, &v)
		variant = v
	case probe["data"] != nil:
		var v omprpc.DataUiResponse
		err = json.Unmarshal(b, &v)
		variant = v
	case probe["value"] != nil:
		var v omprpc.ValueUiResponse
		err = json.Unmarshal(b, &v)
		variant = v
	default:
		return errors.New("unknown UI response shape")
	}
	if err != nil {
		return err
	}
	t.rec.sent("extension_ui_response", raw)
	return t.client.Send(variant)
}

// Close stops the process and waits for the frame pump to finish.
func (t *Tab) Close() {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.closed = true
	t.mu.Unlock()
	_ = t.client.Close()
	t.tree.close()
	<-t.done
	t.rec.close()
}

func (t *Tab) pump() {
	defer close(t.done)
	frames := t.client.Frames()
	ticker := time.NewTicker(flushInterval)
	defer ticker.Stop()
	var batch []json.RawMessage
	flush := func() {
		if len(batch) > 0 {
			t.sink.Frames(t.ID, batch)
			batch = nil
		}
	}
	for {
		select {
		case frame, ok := <-frames:
			if !ok {
				flush()
				reason := ""
				if err := t.client.Err(); err != nil && !errors.Is(err, omprpc.ErrClosed) {
					reason = err.Error()
				}
				t.rec.mark("closed", map[string]any{"reason": reason})
				t.sink.Closed(t.ID, reason)
				return
			}
			b, err := json.Marshal(frame)
			if err != nil {
				continue
			}
			t.rec.frame(b)
			batch = append(batch, b)
		case <-ticker.C:
			flush()
		}
	}
}

// stderrTail keeps the last few KiB of omp's stderr for error reports.
type stderrTail struct {
	mu  sync.Mutex
	buf []byte
}

func (s *stderrTail) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.buf = append(s.buf, p...)
	if len(s.buf) > 8192 {
		s.buf = s.buf[len(s.buf)-8192:]
	}
	return len(p), nil
}

func (s *stderrTail) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return string(s.buf)
}
