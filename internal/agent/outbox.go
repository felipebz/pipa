package agent

import (
	"encoding/json"
	"slices"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

const (
	// flushInterval batches frames so a fast token stream costs the UI some 20
	// updates a second instead of one per token.
	flushInterval = 50 * time.Millisecond
	// snapshotInterval is how long a snapshot waits for the one that replaces it.
	snapshotInterval = 100 * time.Millisecond
)

// outbox holds the frames that wait to go to the UI, in order.
//
// Some frames are snapshots: each carries the whole of something as it is so
// far (what a command printed, a subagent's message), and the next one takes
// its place. Sent one by one they cost the square of what they show, so each
// is held for snapshotInterval and only the last goes.
type outbox struct {
	batch []json.RawMessage
	held  []snapshot
}

type snapshot struct {
	// agent is the subagent it is about, "" for the tab's own agent; key says
	// what it shows: a snapshot replaces the held one with its key.
	agent, key string
	frame      omprpc.RpcServerFrame
	since      time.Time
}

func (o *outbox) add(frame omprpc.RpcServerFrame, now time.Time) {
	agent, key := snapshotOf(frame.Value)
	if key == "" {
		// What an agent does next comes after what was shown of it.
		o.release(func(s snapshot) bool { return s.agent == agent })
		o.push(frame)
		return
	}
	for i := range o.held {
		if o.held[i].key == key {
			o.held[i].frame = frame
			return
		}
	}
	o.held = append(o.held, snapshot{agent, key, frame, now})
}

// take returns the frames that go now: all but the snapshots still waiting.
func (o *outbox) take(now time.Time) []json.RawMessage {
	o.release(func(s snapshot) bool { return now.Sub(s.since) >= snapshotInterval })
	batch := o.batch
	o.batch = nil
	return batch
}

// takeAll returns every frame, for the end of the stream.
func (o *outbox) takeAll() []json.RawMessage {
	o.release(func(snapshot) bool { return true })
	batch := o.batch
	o.batch = nil
	return batch
}

func (o *outbox) empty() bool { return len(o.batch) == 0 && len(o.held) == 0 }

// release moves the held snapshots due says to the batch.
func (o *outbox) release(due func(snapshot) bool) {
	o.held = slices.DeleteFunc(o.held, func(s snapshot) bool {
		if !due(s) {
			return false
		}
		o.push(s.frame)
		return true
	})
}

func (o *outbox) push(frame omprpc.RpcServerFrame) {
	frame.Value = slimFrame(frame.Value)
	if b, err := json.Marshal(frame); err == nil {
		o.batch = append(o.batch, b)
	}
}

// snapshotOf returns the agent a frame is about ("" for the tab's own) and,
// for a snapshot, what it shows. The tab's own messages come as deltas: none
// of them can be left out.
func snapshotOf(frame omprpc.RpcServerFrameVariant) (agent, key string) {
	switch f := frame.(type) {
	case omprpc.ToolExecutionUpdateEvent:
		return "", "tool\x00" + f.ToolCallID
	case omprpc.SubagentLifecycleEvent:
		return f.Payload.ID, ""
	case omprpc.SubagentProgressEvent:
		id, _, ok := stringAt(f.Payload.Progress["id"], 0)
		if !ok {
			return "", ""
		}
		return id, "progress\x00" + id
	case omprpc.SubagentEvent:
		id := f.Payload.ID
		switch ev := f.Payload.Event.Value.(type) {
		case omprpc.MessageUpdateEvent:
			return id, "message\x00" + id
		case omprpc.ToolExecutionUpdateEvent:
			return id, "tool\x00" + id + "\x00" + ev.ToolCallID
		}
		return id, ""
	}
	return "", ""
}

// slimFrame takes out of a frame what the UI has no use for: see slimDetails.
func slimFrame(frame omprpc.RpcServerFrameVariant) omprpc.RpcServerFrameVariant {
	if f, ok := frame.(omprpc.SubagentEvent); ok {
		f.Payload.Event.Value = slimEvent(f.Payload.Event.Value)
		return f
	}
	if ev, ok := frame.(omprpc.RpcAgentEventVariant); ok {
		if slim, ok := slimEvent(ev).(omprpc.RpcServerFrameVariant); ok {
			return slim
		}
	}
	return frame
}

func slimEvent(event omprpc.RpcAgentEventVariant) omprpc.RpcAgentEventVariant {
	switch ev := event.(type) {
	case omprpc.ToolExecutionUpdateEvent:
		ev.PartialResult = withoutField(ev.PartialResult, "details", "trace", "history")
		return ev
	case omprpc.ToolExecutionEndEvent:
		ev.Result = withoutField(ev.Result, "details", "trace", "history")
		return ev
	case omprpc.MessageStartEvent:
		ev.Message = slimMessage(ev.Message)
		return ev
	case omprpc.MessageEndEvent:
		ev.Message = slimMessage(ev.Message)
		return ev
	case omprpc.TurnEndEvent:
		for i := range ev.ToolResults {
			ev.ToolResults[i].Details = slimDetails(ev.ToolResults[i].Details)
		}
		return ev
	case omprpc.AgentEndEvent:
		slimMessages(ev.Messages)
		return ev
	}
	return event
}

func slimMessages(msgs []omprpc.AgentMessage) {
	for i := range msgs {
		msgs[i] = slimMessage(msgs[i])
	}
}

func slimMessage(m omprpc.AgentMessage) omprpc.AgentMessage {
	if r, ok := m.Value.(omprpc.ToolResultMessage); ok {
		r.Details = slimDetails(r.Details)
		m.Value = r
	}
	return m
}

// slimDetails drops the history of a command's trace from its result's
// details: a record of every step the shell took, of megabytes for a loop,
// that omp sends again with each update. The UI reads the trace's other fields.
func slimDetails(details json.RawMessage) json.RawMessage {
	return withoutField(details, "trace", "history")
}

// SlimEntry does what slimDetails does to a session entry, and drops what a
// compaction keeps for the model.
func SlimEntry(entry json.RawMessage) json.RawMessage {
	return withoutField(withoutField(entry, "message", "details", "trace", "history"), "preserveData")
}

// SlimMessages does what slimDetails does to the messages of a
// get_subagent_messages response; a response it cannot read stays as it is.
func SlimMessages(response json.RawMessage) json.RawMessage {
	var fields map[string]json.RawMessage
	var msgs []json.RawMessage
	if json.Unmarshal(response, &fields) != nil || json.Unmarshal(fields["messages"], &msgs) != nil {
		return response
	}
	for i := range msgs {
		msgs[i] = withoutField(msgs[i], "details", "trace", "history")
	}
	var err error
	if fields["messages"], err = json.Marshal(msgs); err != nil {
		return response
	}
	out, err := json.Marshal(fields)
	if err != nil {
		return response
	}
	return out
}
