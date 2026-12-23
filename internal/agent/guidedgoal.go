package agent

import "strings"

// guidedGoal is omp's command that has the agent interview the user and then
// set a goal.
const guidedGoal = "/guided-goal"

// TypedPrompt is what the user typed for a prompt omp recorded. For
// /guided-goal omp records its instructions for the interview, with the user's
// idea in them: they become the command and the idea. Any other prompt is
// returned as it is. The frontend reads them the same way (lib/guidedGoal.ts).
func TypedPrompt(text string) string {
	if !strings.HasPrefix(text, "`"+guidedGoal+"`:") || !strings.Contains(text, "`op: \"create\"`") {
		return text
	}
	idea := ""
	if _, rest, ok := strings.Cut(text, "<rough-goal>\n"); ok {
		// Up to the last closing tag: the idea may hold one itself.
		if end := strings.LastIndex(rest, "\n</rough-goal>"); end >= 0 {
			idea = strings.TrimSpace(rest[:end])
		}
	}
	return strings.TrimSpace(guidedGoal + " " + idea)
}
