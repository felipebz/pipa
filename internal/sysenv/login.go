//go:build !windows

package sysenv

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"strings"
	"syscall"
	"time"
)

// loginTimeout bounds the shell: an rc file that waits for input must not hold omp back.
const loginTimeout = 5 * time.Second

// Start reads, in the background, the PATH of the user's login shell, which
// Environ then gives the programs pipa starts. Call it once, at launch.
func Start() {
	if !started.CompareAndSwap(false, true) {
		return
	}
	go func() {
		defer close(resolved)
		shell := os.Getenv("SHELL")
		if shell == "" {
			shell = "/bin/sh"
		}
		// The shell starts with the system's variables: the AppImage's entries are not its own.
		env := os.Environ()
		if AppImage() {
			env = without(env, os.Getenv("APPDIR"))
		}
		p, err := loginPath(shell, env, loginTimeout)
		if err != nil {
			log.Printf("the shell's PATH is not read, keeping pipa's: %v", err)
			return
		}
		loginPATH = p
	}()
}

// loginPath is the PATH of an interactive login shell: shell -l -i -c prints
// it between markers, so what the rc files write to the output is ignored.
// The shell has no terminal and no input, runs in its own session, and ends,
// with what it started, when timeout passes.
func loginPath(shell string, env []string, timeout time.Duration) (string, error) {
	mark := fmt.Sprintf("__pipa_path_%d_%d__", os.Getpid(), time.Now().UnixNano())
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, shell, "-l", "-i", "-c", fmt.Sprintf("printf %%s %s; printenv PATH; printf %%s %s", mark, mark))
	cmd.Env = env
	cmd.Stdin = nil
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
	// A child the shell left holds the pipe open: do not wait for it.
	cmd.WaitDelay = time.Second
	err := cmd.Run()
	if ctx.Err() != nil {
		return "", fmt.Errorf("%s took more than %s", shell, timeout)
	}
	p, ok := between(out.String(), mark)
	if !ok {
		if err != nil {
			return "", fmt.Errorf("%s: %w", shell, err)
		}
		return "", errors.New(shell + " printed no PATH")
	}
	return p, nil
}

// between is the text between the first two marks of s, without the line end printenv adds.
func between(s, mark string) (string, bool) {
	_, rest, ok := strings.Cut(s, mark)
	if !ok {
		return "", false
	}
	p, _, ok := strings.Cut(rest, mark)
	p = strings.TrimSpace(p)
	if !ok || p == "" {
		return "", false
	}
	return p, true
}
