package agent

import (
	"encoding/json"
	"errors"
	"strings"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// NotifyTool is the tool pipa gives the agent to tell the user something while
// it works. Its call is a line in the conversation, and the UI decides where
// else it shows (frontend/src/lib/attention.ts); the config overlay allows it.
const NotifyTool = "pipa_notify"

var notifyTool = ownTool(NotifyTool, "Notify the user",
	"Notifies the user of something while you work, for them to see even when they are not looking at the conversation. "+
		"Be sparing: use it when they asked to be told of something, or when something comes up that they would want to know before your reply ends. "+
		"Not to say that you finished, which pipa already does, nor to ask questions.",
	`{"message":{"type":"string","description":"One short sentence, in plain text, that says what happened"}}`,
	`["message"]`,
	func(args json.RawMessage) (omprpc.HostToolResultPayload, error) {
		var a struct{ Message string }
		if err := json.Unmarshal(args, &a); err != nil {
			return omprpc.HostToolResultPayload{}, err
		}
		if strings.TrimSpace(a.Message) == "" {
			return omprpc.HostToolResultPayload{}, errors.New("the user was not notified: the message is empty")
		}
		return omprpc.TextResult("The message is in the conversation, and pipa notifies the user as their settings say. They may not have seen it: go on with your work, without counting on that."), nil
	})
