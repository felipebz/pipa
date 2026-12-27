package agent

import "regexp"

// The agent's commands run one after another in the same shell, so one may
// leave the next ones an environment, and omp does not tell the agent when it
// is gone. These find by their text the commands that may; what they take for
// one that is not only keeps an omp running.
var (
	// A word that changes the shell, where a command may start.
	shellWord = regexp.MustCompile(shellStart + `(?:export|source|\.|unset|declare|typeset|readonly|eval|set|shopt|umask|ulimit|trap|alias|unalias)\s|\bactivate\b`)
	// A variable set for the commands after it, not for the one on its line.
	shellVar = regexp.MustCompile(shellStart + `\w+\+?=(?:"[^"]*"|'[^']*'|\$\([^)]*\)|[^\s;&|"'])*\s*(?:[;&|\n]|$)`)
	// omp's own command in it: services and MCP servers.
	ownCommand = regexp.MustCompile(`\bo2ctl\s`)
)

const shellStart = `(?:^|[;&{\n]|\|\||\b(?:do|then|else)\s)\s*`

// changesShell reports whether a command may change the shell it runs in.
func changesShell(command string) bool {
	return shellWord.MatchString(command) || shellVar.MatchString(command)
}
