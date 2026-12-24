package agent

import (
	"regexp"
	"strings"
)

// errorLineRe is the line that says what went wrong when omp dies of an
// error. Bun prints the source around the throw first, then this line
// ("error: …", or the error's own name: "TypeError: …"), then the stack.
var errorLineRe = regexp.MustCompile(`(?m)^(?:error|[A-Za-z]*Error): .*$`)

// errorLine is the line of out that says what went wrong, "" when it has none.
func errorLine(out string) string {
	return strings.TrimSpace(errorLineRe.FindString(strings.ReplaceAll(out, "\r\n", "\n")))
}

// errorFirst is what omp printed as it failed, for showing to the user: the
// line that says what went wrong first and the rest under it, in the order
// it came. Without such a line it is the text as it came.
func errorFirst(out string) string {
	out = strings.TrimSpace(strings.ReplaceAll(out, "\r\n", "\n"))
	at := errorLineRe.FindStringIndex(out)
	if at == nil || at[0] == 0 {
		return out
	}
	rest := strings.TrimRight(out[:at[0]]+strings.TrimPrefix(out[at[1]:], "\n"), "\n")
	return out[at[0]:at[1]] + "\n" + rest
}
