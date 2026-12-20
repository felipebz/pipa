// Package winexec starts programs the way os/exec does, except for Windows
// batch scripts (.cmd, .bat: npm's omp.cmd, code.cmd), which run through
// cmd.exe. cmd parses its command line by its own rules, and os/exec quotes
// arguments for CommandLineToArgvW only: a bare argument holding & | < > ^
// would run commands. Command quotes each argument for cmd instead and
// refuses those quoting cannot protect.
package winexec

import (
	"fmt"
	"path/filepath"
	"strings"
)

// batchCommandLine is cmd.exe's whole command line running script with args:
// /d skips cmd's AutoRun, /s takes the text between the outer quotes as it
// is, and inside it each word is quoted, which keeps & | < > ^ ( ) as text.
// % and ! still expand inside quotes, a quote would end one, and a trailing
// backslash would escape the closing quote: an argument with any of them, a
// control character or nothing is refused.
func batchCommandLine(shell, script string, args []string) (string, error) {
	words := make([]string, 0, len(args)+1)
	for _, w := range append([]string{script}, args...) {
		if w == "" || strings.ContainsAny(w, "\"%!") || strings.HasSuffix(w, `\`) || strings.ContainsFunc(w, func(r rune) bool { return r < 0x20 }) {
			return "", fmt.Errorf("cannot pass %q to %s safely", w, filepath.Base(script))
		}
		words = append(words, `"`+w+`"`)
	}
	return `"` + shell + `" /d /s /c "` + strings.Join(words, " ") + `"`, nil
}

// isBatch tells whether exe is a script cmd.exe runs.
func isBatch(exe string) bool {
	ext := strings.ToLower(filepath.Ext(exe))
	return ext == ".cmd" || ext == ".bat"
}
