package agent

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// SuggestTool is the tool pipa gives the agent to suggest a conversation. Its
// call is a card in the conversation, with which the user opens it or not: the
// call itself opens and runs nothing, so the config overlay allows it.
const SuggestTool = "pipa_suggest_conversation"

// hostToolsWait is how long the start of omp waits for it to take the tool.
var hostToolsWait = time.Second

var suggestTool = omprpc.HostTool{
	Definition: omprpc.HostToolDefinition{
		Name:  SuggestTool,
		Label: omprpc.Ptr("Suggest a conversation"),
		Description: "Suggests a separate conversation to the user, with its first prompt already written. " +
			"Use it when you come across work apart from the current request that they may want done later, such as an unrelated bug or a refactoring. " +
			"Be sparing: only what they would likely want to know. Do not repeat a suggestion, nor ask for an answer to one. " +
			"Not for splitting the current task, nor in place of a subagent. " +
			"It opens and runs nothing: the user decides. Call it directly, not from eval.",
		Parameters: map[string]json.RawMessage{
			"type": json.RawMessage(`"object"`),
			"properties": json.RawMessage(`{` +
				`"title":{"type":"string","description":"Short title"},` +
				`"prompt":{"type":"string","description":"The whole request. That conversation knows nothing of this one: include the paths and the context it needs"}}`),
			"required":             json.RawMessage(`["title","prompt"]`),
			"additionalProperties": json.RawMessage(`false`),
		},
		// Else omp makes it a command of the agent's shell, whose calls are not in the conversation.
		LoadMode: omprpc.Ptr(omprpc.ToolLoadMode("essential")),
	},
	Handler: suggest,
}

// suggest answers a call of SuggestTool. The card is made of the call in the
// conversation: one made by the code of an eval is not there, and is refused
// for the agent to make it itself.
func suggest(_ context.Context, call *omprpc.HostToolCall, args json.RawMessage) (omprpc.HostToolResultPayload, error) {
	if strings.HasPrefix(call.ToolCallID, "js-"+SuggestTool+"-") {
		return omprpc.HostToolResultPayload{}, errors.New("the suggestion was not shown: a call from eval is not in the conversation. Call " + SuggestTool + " directly, as a tool call of its own")
	}
	var a struct{ Title, Prompt string }
	if err := json.Unmarshal(args, &a); err != nil {
		return omprpc.HostToolResultPayload{}, err
	}
	if strings.TrimSpace(a.Title) == "" || strings.TrimSpace(a.Prompt) == "" {
		return omprpc.HostToolResultPayload{}, errors.New("the suggestion was not shown: it needs a title and a prompt")
	}
	return omprpc.TextResult("The suggestion is shown to the user, who decides what to do with it. Go on with your work, without waiting for that or bringing it up again."), nil
}

// offerSuggest gives p the tool. An omp that refuses it goes on without, and
// one slow to answer is not waited for.
func (t *Tab) offerSuggest(p *process) {
	done := make(chan struct{})
	go func() {
		defer close(done)
		if _, err := p.client.SetCustomTools(t.ctx, []omprpc.HostTool{suggestTool}); err != nil {
			t.rec.mark("suggest-tool-refused", map[string]any{"error": err.Error()})
		}
	}()
	select {
	case <-done:
	case <-time.After(hostToolsWait):
	}
}
