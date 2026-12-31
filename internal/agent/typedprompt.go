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
	return text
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
