package agent

import "strings"

// commitCommand is omp's command that has the agent commit its own changes.
const commitCommand = "/commit"

// TypedPrompt is what the user typed for a prompt omp recorded: the command,
// for one omp made of a command. Any other is returned as it is. The frontend
// reads them the same way (lib/typedPrompt.ts).
func TypedPrompt(text string) string {
	if typed, ok := guidedGoalPrompt(text); ok {
		return typed
	}
	if typed, ok := commitPrompt(text); ok {
		return typed
	}
	if rest, ok := strings.CutPrefix(text, scheduledOpening); ok {
		if _, prompt, ok := strings.Cut(rest, scheduledRequest); ok {
			return prompt
		}
	}
	return text
}

// The opening and the last heading of a scheduled prompt, by which it is known
// in the history; what is between them may change.
const (
	scheduledOpening = "## Scheduled Run\n\npipa "
	scheduledRequest = "\n\n### Request\n\n"
)

// ScheduledPrompt is what pipa sends for a prompt the user had scheduled:
// notifies says that the agent has NotifyTool. The frontend takes the end of
// a run told to notify as one to say nothing of (scheduledPrompt).
func ScheduledPrompt(prompt string, notifies bool) string {
	about := "sent this at the time the user had scheduled for it. They may not be looking at the conversation."
	if notifies {
		about += " Call `" + NotifyTool + "` only if there is something worth telling them; otherwise just end your reply, which they are not notified of."
	}
	return scheduledOpening + about + scheduledRequest + prompt
}

// commitPrompt is the /commit a prompt of omp's was made of, with its
// instructions, read by the prompt's opening and headings alone; ok is false
// for any other text.
func commitPrompt(text string) (typed string, ok bool) {
	rest, ok := strings.CutPrefix(text, "## Commit Request\n\nThe user ran `"+commitCommand+"`")
	if !ok {
		return "", false
	}
	// The last heading, and the last paragraph before it, are omp's: the
	// instructions may hold the like.
	draft := strings.LastIndex(rest, "\n\n### Draft\n")
	if draft < 0 {
		return "", false
	}
	end := strings.LastIndex(rest[:draft], "\n\n")
	if end < 0 {
		return "", false
	}
	rest = rest[:end]
	if strings.TrimSpace(rest) == "" {
		return commitCommand, true
	}
	instructions, ok := strings.CutPrefix(rest, " with: ")
	if !ok {
		return "", false
	}
	return commitCommand + " " + strings.TrimSpace(instructions), true
}
