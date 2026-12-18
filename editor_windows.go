package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
)

const createNoWindow = 0x08000000

// editorProcess runs exe with args. A .cmd or .bat (code.cmd, the JetBrains
// Toolbox scripts) runs through cmd.exe, which parses the command line by its
// own rules: os/exec quotes arguments for CommandLineToArgvW only, so a file
// name with & or % could run commands. Here each argument is quoted for cmd
// and those that quoting cannot protect (" % ! line breaks) are refused.
// Neither shows a console window.
func editorProcess(exe string, args []string) (*exec.Cmd, error) {
	ext := strings.ToLower(filepath.Ext(exe))
	if ext != ".cmd" && ext != ".bat" {
		cmd := exec.Command(exe, args...)
		cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNoWindow}
		return cmd, nil
	}
	root := os.Getenv("SystemRoot")
	if root == "" {
		root = `C:\Windows`
	}
	shell := filepath.Join(root, "System32", "cmd.exe")
	line, err := batchCommandLine(shell, exe, args)
	if err != nil {
		return nil, err
	}
	cmd := exec.Command(shell)
	cmd.SysProcAttr = &syscall.SysProcAttr{CmdLine: line, CreationFlags: createNoWindow}
	return cmd, nil
}

// batchCommandLine is cmd.exe's whole command line running script with args:
// /s takes the text between the outer quotes as it is, and inside it each
// word is quoted, which keeps & | < > ^ ( ) as text.
func batchCommandLine(shell, script string, args []string) (string, error) {
	words := make([]string, 0, len(args)+1)
	for _, w := range append([]string{script}, args...) {
		if w == "" || strings.ContainsAny(w, "\"%!\r\n") || strings.HasSuffix(w, `\`) || strings.ContainsFunc(w, func(r rune) bool { return r < 0x20 }) {
			return "", fmt.Errorf("cannot pass %q to %s safely", w, filepath.Base(script))
		}
		words = append(words, `"`+w+`"`)
	}
	return `"` + shell + `" /d /s /c "` + strings.Join(words, " ") + `"`, nil
}
