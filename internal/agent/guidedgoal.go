package agent

import "strings"

// guidedGoal is omp's command that has the agent interview the user and then
// set a goal.
const guidedGoal = "/guided-goal"

// guidedGoalPrompt is the /guided-goal a prompt of omp's was made of: omp
// records its instructions for the interview, with the user's idea in them.
// ok is false for any other text. The frontend reads them the same way
// (lib/guidedGoal.ts).
func guidedGoalPrompt(text string) (typed string, ok bool) {
	if !strings.HasPrefix(text, "`"+guidedGoal+"`:") || !strings.Contains(text, "`op: \"create\"`") {
		return "", false
	}
	idea := ""
	if _, rest, ok := strings.Cut(text, "<rough-goal>\n"); ok {
		// Up to the last closing tag: the idea may hold one itself.
		if end := strings.LastIndex(rest, "\n</rough-goal>"); end >= 0 {
			idea = strings.TrimSpace(rest[:end])
		}
	}
	return strings.TrimSpace(guidedGoal + " " + idea), true
}
