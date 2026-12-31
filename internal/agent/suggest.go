package agent

import (
	"encoding/json"
	"errors"
	"strings"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// SuggestTool is the tool pipa gives the agent to suggest a conversation. Its
// call is a card in the conversation, with which the user opens it or not: the
// call itself opens and runs nothing, so the config overlay allows it.
const SuggestTool = "pipa_suggest_conversation"

var suggestTool = ownTool(SuggestTool, "Suggest a conversation",
	"Suggests a separate conversation to the user, with its first prompt already written. "+
		"Use it when you come across work apart from the current request that they may want done later, such as an unrelated bug or a refactoring. "+
		"Be sparing: only what they would likely want to know. Do not repeat a suggestion, nor ask for an answer to one. "+
		"Not for splitting the current task, nor in place of a subagent. "+
		"It opens and runs nothing: the user decides.",
	`{"title":{"type":"string","description":"Short title"},`+
		`"prompt":{"type":"string","description":"The whole request. That conversation knows nothing of this one: include the paths and the context it needs"}}`,
	`["title","prompt"]`,
	func(args json.RawMessage) (omprpc.HostToolResultPayload, error) {
		var a struct{ Title, Prompt string }
		if err := json.Unmarshal(args, &a); err != nil {
			return omprpc.HostToolResultPayload{}, err
		}
		if strings.TrimSpace(a.Title) == "" || strings.TrimSpace(a.Prompt) == "" {
			return omprpc.HostToolResultPayload{}, errors.New("the suggestion was not shown: it needs a title and a prompt")
		}
		return omprpc.TextResult("The suggestion is shown to the user, who decides what to do with it. Go on with your work, without waiting for that or bringing it up again."), nil
	})
