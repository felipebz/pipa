package agent

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// hostToolsWait is how long the start of omp waits for it to take pipa's tools.
var hostToolsWait = time.Second

// ownTool is a tool pipa gives the agent; properties and required are of its
// JSON schema. What it shows is made of the call in the conversation: one made
// by the code of an eval is not there, and is refused for the agent to make it
// itself.
func ownTool(name, label, description, properties, required string, answer func(args json.RawMessage) (omprpc.HostToolResultPayload, error)) omprpc.HostTool {
	return omprpc.HostTool{
		Definition: omprpc.HostToolDefinition{
			Name:        name,
			Label:       omprpc.Ptr(label),
			Description: description + " Call it directly, not from eval.",
			Parameters: map[string]json.RawMessage{
				"type":                 json.RawMessage(`"object"`),
				"properties":           json.RawMessage(properties),
				"required":             json.RawMessage(required),
				"additionalProperties": json.RawMessage(`false`),
			},
			// Else omp makes it a command of the agent's shell, whose calls are not in the conversation.
			LoadMode: omprpc.Ptr(omprpc.ToolLoadMode("essential")),
		},
		Handler: func(_ context.Context, call *omprpc.HostToolCall, args json.RawMessage) (omprpc.HostToolResultPayload, error) {
			if strings.HasPrefix(call.ToolCallID, "js-"+name+"-") {
				return omprpc.HostToolResultPayload{}, errors.New("nothing was shown: a call from eval is not in the conversation. Call " + name + " directly, as a tool call of its own")
			}
			return answer(args)
		},
	}
}

// ownTools are the tools that are on.
func (t *Tab) ownTools() []omprpc.HostTool {
	var tools []omprpc.HostTool
	if t.opts.Suggest != nil && t.opts.Suggest() {
		tools = append(tools, suggestTool)
	}
	if t.opts.Notify != nil && t.opts.Notify() {
		tools = append(tools, notifyTool)
	}
	if t.opts.Schedule != nil && t.opts.Schedule() && t.opts.SetSchedule != nil {
		tools = append(tools, t.scheduleTool())
	}
	return tools
}

// notDenied is tools without those the user's config denies: the config
// overlay, which allows them, is over it, and omp would run them. None when the
// config cannot be read.
func (t *Tab) notDenied(tools []omprpc.HostTool) []omprpc.HostTool {
	out, err := t.config(t.ctx, "get", "tools.approval", "--json")
	var r struct {
		Value map[string]any `json:"value"`
	}
	if err == nil {
		err = json.Unmarshal(out, &r)
	}
	if err != nil {
		t.rec.mark("host-tools-unread", map[string]any{"error": err.Error()})
		return nil
	}
	return slices.DeleteFunc(tools, func(tool omprpc.HostTool) bool { return r.Value[tool.Definition.Name] == "deny" })
}

// offerTools gives p what tools has for it, in one call: omp takes each list in
// place of the one before. An omp that refuses them goes on without, and one
// slow to answer is not waited for.
func (t *Tab) offerTools(p *process, tools <-chan []omprpc.HostTool) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		list := <-tools
		if len(list) == 0 {
			return
		}
		names, err := p.client.SetCustomTools(t.ctx, list)
		if err != nil {
			t.rec.mark("host-tools-refused", map[string]any{"error": err.Error()})
			return
		}
		t.mu.Lock()
		p.tools, p.offered = names, list
		t.mu.Unlock()
	}()
	select {
	case <-done:
	case <-time.After(hostToolsWait):
	}
}

// offerAgain gives p the tools it has once more, after a move in the
// conversation: omp goes back to the tools it had told the model of at that
// point, and one that came later would wait for hours (seen with omp 19.9.1).
func (t *Tab) offerAgain(ctx context.Context, p *process) {
	t.mu.Lock()
	list := p.offered
	t.mu.Unlock()
	if len(list) == 0 {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, hostToolsWait)
	defer cancel()
	if _, err := p.client.SetCustomTools(ctx, list); err != nil {
		t.rec.mark("host-tools-refused", map[string]any{"error": err.Error()})
	}
}
