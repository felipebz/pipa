package agent

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

func TestWithoutField(t *testing.T) {
	for _, tt := range []struct{ in, want string }{
		{`{"trace":{"v":1,"history":[{"a":"}"},2],"units":[]}}`, `{"trace":{"v":1,"units":[]}}`},
		{`{"trace":{"history":[1],"units":[]}}`, `{"trace":{"units":[]}}`},
		{`{"trace":{"units":[],"history":[1]},"x":1}`, `{"trace":{"units":[]},"x":1}`},
		{`{"trace":{"history":[1]}}`, `{"trace":{}}`},
		{` { "x" : [ { "history" : 1 } ] , "trace" : { "history" : "a\"b" , "s" : 0 } } `, `{"x":[{"history":1}],"trace":{"s":0}}`},
		{`{"history":1,"trace":{"s":"history"}}`, `{"history":1,"trace":{"s":"history"}}`},
		{`{"trace":"history"}`, `{"trace":"history"}`},
		{`{"trace":null,"history":2}`, `{"trace":null,"history":2}`},
	} {
		got := withoutField([]byte(tt.in), "trace", "history")
		var g, w any
		if err := json.Unmarshal(got, &g); err != nil {
			t.Errorf("%s: %v in %s", tt.in, err, got)
			continue
		}
		_ = json.Unmarshal([]byte(tt.want), &w)
		if !reflect.DeepEqual(g, w) {
			t.Errorf("%s: got %s, want %s", tt.in, got, tt.want)
		}
	}
	for _, broken := range []string{``, `null`, `[{"history":1}]`, `{"trace":{"history":[1}`, `{"trace":{"history"`} {
		if got := withoutField([]byte(broken), "trace", "history"); string(got) != broken {
			t.Errorf("%q changed to %q", broken, got)
		}
	}
}

func frameOf(t *testing.T, line string) omprpc.RpcServerFrame {
	t.Helper()
	var f omprpc.RpcServerFrame
	if err := json.Unmarshal([]byte(line), &f); err != nil {
		t.Fatalf("%s: %v", line, err)
	}
	return f
}

func toolUpdate(id, text string) string {
	return `{"type":"tool_execution_update","toolCallId":"` + id + `","toolName":"bash","args":{},"partialResult":{"content":[{"type":"text","text":"` + text + `"}],"details":{"trace":{"status":0,"history":["long"]}}}}`
}

func subagentEvent(id, event string) string {
	return `{"type":"subagent_event","payload":{"id":"` + id + `","event":` + event + `}}`
}

func subagentText(id, text string) string {
	msg := `{"role":"assistant","content":[{"type":"text","text":"` + text + `"}],"api":"a","provider":"p","model":"m","usage":{"input":1,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":2,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"stop","timestamp":1}`
	return subagentEvent(id, `{"type":"message_update","message":`+msg+`,"assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":"x","partial":`+msg+`}}`)
}

// sentTexts is what each frame of a batch shows, to read an order from.
func sentTexts(batch []json.RawMessage) []string {
	out := []string{}
	for _, b := range batch {
		s := string(b)
		for _, word := range []string{"one", "two", "three", "tool_execution_start", "tool_execution_end", "agent_start"} {
			if strings.Contains(s, `"`+word+`"`) {
				out = append(out, word)
				break
			}
		}
	}
	return out
}

func TestOutboxSendsOnlyTheLastSnapshot(t *testing.T) {
	for name, update := range map[string]func(text string) string{
		"output of a command":   func(text string) string { return toolUpdate("c1", text) },
		"message of a subagent": func(text string) string { return subagentText("Map", text) },
		"output in a subagent":  func(text string) string { return subagentEvent("Map", toolUpdate("c1", text)) },
	} {
		var o outbox
		t0 := time.Now()
		o.add(frameOf(t, update("one")), t0)
		o.add(frameOf(t, update("two")), t0.Add(20*time.Millisecond))
		if got := o.take(t0.Add(flushInterval)); len(got) != 0 {
			t.Errorf("%s: sent %s before its time", name, got)
		}
		// Updates that keep coming do not put it off.
		o.add(frameOf(t, update("three")), t0.Add(snapshotInterval-time.Millisecond))
		if got := sentTexts(o.take(t0.Add(snapshotInterval))); !reflect.DeepEqual(got, []string{"three"}) {
			t.Errorf("%s: sent %v", name, got)
		}
		if !o.empty() {
			t.Errorf("%s: something still waits", name)
		}
	}
}

func TestOutboxKeepsTheOrderOfAnAgent(t *testing.T) {
	var o outbox
	now := time.Now()
	o.add(frameOf(t, toolUpdate("c1", "one")), now)
	o.add(frameOf(t, toolUpdate("c2", "two")), now)
	o.add(frameOf(t, subagentText("Map", "three")), now)
	// An end after its updates; what the subagent shows can wait.
	o.add(frameOf(t, `{"type":"tool_execution_end","toolCallId":"c1","toolName":"bash","result":{"content":[]}}`), now)
	if got, want := sentTexts(o.take(now)), []string{"one", "two", "tool_execution_end"}; !reflect.DeepEqual(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
	o.add(frameOf(t, subagentEvent("Other", `{"type":"agent_start"}`)), now)
	if got, want := sentTexts(o.take(now)), []string{"agent_start"}; !reflect.DeepEqual(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
	o.add(frameOf(t, subagentEvent("Map", `{"type":"tool_execution_start","toolCallId":"c","toolName":"read","args":{}}`)), now)
	if got, want := sentTexts(o.take(now)), []string{"three", "tool_execution_start"}; !reflect.DeepEqual(got, want) {
		t.Errorf("sent %v, want %v", got, want)
	}
	o.add(frameOf(t, toolUpdate("c3", "one")), now)
	if got := sentTexts(o.takeAll()); !reflect.DeepEqual(got, []string{"one"}) {
		t.Errorf("the stream ended without its last frame: %v", got)
	}
}

// The tab's own messages come as deltas: each one counts.
func TestOutboxSendsEveryDelta(t *testing.T) {
	var o outbox
	now := time.Now()
	for range 3 {
		o.add(frameOf(t, `{"type":"message_update","messageId":"m1","message":{"role":"assistant","content":[],"api":"a","provider":"p","model":"m","usage":{"input":1,"output":1,"cacheRead":0,"cacheWrite":0,"totalTokens":2,"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0,"total":0}},"stopReason":"stop","timestamp":1},"assistantMessageEvent":{"type":"text_delta","contentIndex":0,"delta":"x"}}`), now)
	}
	if got := o.take(now); len(got) != 3 {
		t.Errorf("sent %d deltas of 3", len(got))
	}
}

func TestFramesLeaveTheTraceHistoryOut(t *testing.T) {
	details := `"details":{"trace":{"status":0,"units":[],"history":["long"]}}`
	result := `{"role":"toolResult","toolCallId":"c1","toolName":"bash","content":[],"isError":false,"timestamp":1,` + details + `}`
	end := `{"type":"tool_execution_end","toolCallId":"c1","toolName":"bash","result":{"content":[],` + details + `}}`
	for _, line := range []string{
		toolUpdate("c1", "one"),
		end,
		`{"type":"message_start","message":` + result + `}`,
		`{"type":"message_end","message":` + result + `}`,
		`{"type":"agent_end","messages":[` + result + `]}`,
		subagentEvent("Map", end),
		subagentEvent("Map", `{"type":"message_end","message":`+result+`}`),
	} {
		var o outbox
		o.add(frameOf(t, line), time.Now())
		got := o.takeAll()
		if len(got) != 1 {
			t.Fatalf("%s: sent %d frames", line, len(got))
		}
		if s := string(got[0]); strings.Contains(s, "history") || !strings.Contains(s, `"status":0`) {
			t.Errorf("%s\nsent as %s", line, s)
		}
	}
	if got := string(SlimMessages(json.RawMessage(`{"sessionFile":"f","messages":[` + result + `]}`))); strings.Contains(got, "history") || !strings.Contains(got, `"sessionFile":"f"`) || !strings.Contains(got, `"status":0`) {
		t.Errorf("subagent messages: %s", got)
	}
}
