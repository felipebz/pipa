package agent

import "slices"

// sessionEvents are the events of a session the SDK knows. set_event_filter
// takes the ones to send, not the ones to hold back, so one missing here would
// never reach a tab on another machine; a test compares the list with the SDK.
var sessionEvents = []string{
	"agent_start",
	"agent_end",
	"turn_start",
	"turn_end",
	"message_start",
	"message_update",
	"message_end",
	"tool_execution_start",
	"tool_execution_update",
	"tool_stream_update",
	"tool_execution_end",
	"auto_compaction_start",
	"auto_compaction_end",
	"manual_compaction_start",
	"manual_compaction_end",
	"auto_retry_start",
	"auto_retry_end",
	"cache_warming_start",
	"cache_warming_end",
	"retry_fallback_applied",
	"retry_fallback_succeeded",
	"model_changed",
	"config_warnings_changed",
	"advisor_cost_changed",
	"advisor_yielded",
	"advisor_catchup_start",
	"advisor_catchup_end",
	"ttsr_triggered",
	"todo_reminder",
	"todo_auto_clear",
	"todo_updated",
	"irc_message",
	"notice",
	"thinking_level_changed",
	"goal_updated",
	"queue_update",
}

// advisorReviewing is the event of an advisor that started or stopped
// reviewing, from omp 19.9.2 on.
const advisorReviewing = "advisor_reviewing_changed"

// newerEvents are those the SDK does not know yet: they come as an
// UnknownNotification, which reaches the UI as omp sent it. An older omp takes
// their names in a filter and sends none. A test says when the SDK learns one.
var newerEvents = []string{advisorReviewing}

// heldOnHost are the events a tab on another machine goes without. Each
// update of a running command repeats its whole trace: over a network they
// pile up in omp until it gives up (its output spool limit).
var heldOnHost = []string{"tool_execution_update"}

// eventFilter is what set_event_filter takes for a tab on host, "" for this
// machine, which gets every event. Deltas keep the main stream small.
func eventFilter(host string) map[string]any {
	if host == "" {
		return map[string]any{"events": nil, "messageUpdates": "delta"}
	}
	events := slices.DeleteFunc(slices.Concat(sessionEvents, newerEvents), func(e string) bool { return slices.Contains(heldOnHost, e) })
	return map[string]any{"events": events, "messageUpdates": "delta"}
}

// subagentLevel is the subagent subscription of a tab on host. Their full
// events power the live transcript in the subagent panel, but no filter
// applies to them: another machine's send how they are doing, and the panel
// reads a transcript when it opens.
func subagentLevel(host string) string {
	if host == "" {
		return "events"
	}
	return "progress"
}
