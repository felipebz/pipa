package agent

import (
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/sysenv"
)

// A tab on another machine runs the system's ssh, which reads its own config:
// pipa passes the host's name and nothing it worked out from it. The remote
// command, a line for whatever shell the user has there, finds omp and
// becomes it.

// Why a tab on a host did not start, or stopped. The UI has a text for each.
const (
	HostNoSSH       = "ssh"         // no ssh program on this machine
	HostUnreachable = "unreachable" // no connection to the host
	HostAuth        = "auth"        // the host refused the user
	HostUnknown     = "unknown"     // the host's key is not in known_hosts
	HostChanged     = "changed"     // the host's key is not the one in known_hosts
	HostNoFolder    = "folder"      // the folder cannot be entered there
	HostNoOmp       = "omp"         // omp is not in the PATH there
	HostNoModel     = "model"       // omp has no model to start with there
	HostTimeout     = "timeout"     // it took too long to be ready
	HostCancelled   = "cancelled"   // the user gave up
	HostFailed      = "failed"      // anything else: Detail is all there is
	HostLost        = "lost"        // the connection went; omp may still run there
	HostEnded       = "ended"       // omp itself ended there

	// With the accounts of this machine.
	HostAccounts   = "accounts"   // they cannot be lent: the trouble is here
	HostNoAccounts = "noaccounts" // there is none, or none with a model
	HostNoTunnel   = "tunnel"     // the host does not let ssh open a port on it
	HostExposed    = "exposed"    // it opens it to other machines

	// The omp before may go on with the conversation (remoteEnd): omp starts
	// only when told to all the same.
	HostOther   = "other"   // another machine answered, or one that cannot be told from another
	HostNoCheck = "nocheck" // its processes cannot be looked at
	HostAlive   = "alive"   // Detail did not end

	HostInUse = "inuse" // another omp has the conversation open by now
)

// HostError is one of those, with what ssh or omp said of it.
type HostError struct {
	Kind   string
	Detail string
}

func (e *HostError) Error() string {
	return "host(" + e.Kind + "): " + e.Detail
}

const (
	// hostGrace is how long a host's omp has to end once its input closed,
	// before ssh is ended without knowing what became of it.
	hostGrace = 5 * time.Second
	// hostAbort bounds the end of what omp is running there, before that.
	hostAbort = 3 * time.Second
)

// FindSSH is the system's ssh program.
func FindSSH() (string, error) {
	exe, err := sysenv.LookPath("ssh")
	if err != nil && runtime.GOOS == "windows" {
		p := filepath.Join(os.Getenv("SystemRoot"), "System32", "OpenSSH", "ssh.exe")
		if st, statErr := os.Stat(p); statErr == nil && !st.IsDir() {
			return p, nil
		}
	}
	if err != nil {
		return "", &HostError{Kind: HostNoSSH, Detail: err.Error()}
	}
	return exe, nil
}

// ValidHostDir reports whether dir can be a folder on a host: an absolute
// path, or one from the user's home there ("~", "~/src").
func ValidHostDir(dir string) bool {
	if strings.ContainsFunc(dir, func(r rune) bool { return r < 0x20 || r == 0x7f }) {
		return false
	}
	return path.IsAbs(dir) || dir == "~" || strings.HasPrefix(dir, "~/")
}

// sshArgs is ssh's command line to run command on host. What it sets is what
// a program at the other end of two pipes needs, over the user's config.
// asks: somebody is there to answer ssh. lend is the gateway the host gets
// its models from, or nil.
func sshArgs(host, command string, asks bool, lend *Gateway) []string {
	args := []string{"-T"}
	if !asks {
		args = append(args, "-o", "BatchMode=yes")
	}
	if lend != nil {
		args = append(args, lend.sshArgs()...)
	}
	return append(args,
		// A connection gone silent ends within a minute.
		"-o", "ServerAliveInterval=15",
		"-o", "ServerAliveCountMax=3",
		"-o", "ConnectTimeout=20",
		// A connection shared with the user's terminals would end with this one, and them with it.
		"-o", "ControlMaster=no",
		// ssh refuses a command beside the config's own.
		"-o", "RemoteCommand=none",
		"--", host, command,
	)
}

// shQuote is s as one word of a POSIX shell.
func shQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'"'"'`) + "'"
}

// loginQuote is s as one word of any login shell: fish reads a backslash
// between single quotes as an escape before a quote or another one, and csh
// one between double quotes as itself, so none is left in either. csh also
// expands "!word" from its history, between single quotes too, unless a
// backslash comes before: a "!" stands outside them.
func loginQuote(s string) string {
	return "'" + strings.NewReplacer("'", `'"'"'`, `\`, `'\\'`, "!", `'\!'`).Replace(s) + "'"
}

// remoteCommand is the command sshd gives the user's shell there: a script for
// sh that enters dir, with the environment of the login shell and env over it,
// and becomes omp with args.
//
// The rc files build the PATH omp is in, and set the keys of its accounts;
// many do so for an interactive shell alone. That shell only prints its
// environment, between marks, with no input: what the files print is left
// out, and one that starts another shell finds nothing to read.
//
// The script says how it went in a line of its own, after mark, on stdout:
// "ok" and the folder's path, or what is missing. No echo is given a
// backslash: some shells' expand them.
//
// It ends what goes on from before first, with left (remoteEnd), and says
// which machine it is with the "ok" (remoteMachine). An unsaved session is
// resumed if it has a file after all.
//
// Of a conversation reopened it says "plan" if it was left in plan mode, as
// lastMode reads it here: before omp opens it, and after the omp before ended.
//
// With lend, omp gets its models from pipa's machine (remoteLend), and the
// script stays to take away what it was given.
func remoteCommand(mark, dir string, env, args []string, h hostStart, lend bool) string {
	return remoteScript(append(remoteHead(mark, dir), remoteOmp(env, args, h, lend)...))
}

func remoteScript(lines []string) string {
	return "exec sh -c " + loginQuote(strings.Join(lines, "; "))
}

// remoteHead is the part of the script that comes before anything about the
// conversation: it enters dir and finds omp.
func remoteHead(mark, dir string) []string {
	word := shQuote(dir)
	if rest, ok := strings.CutPrefix(dir, "~"); ok {
		word = `"$HOME"` + shQuote(rest)
	}
	return []string{
		// What came before on stderr is not the script's either.
		`echo ` + mark + ` >&2`,
		`say() { echo; printf %s "` + mark + ` $1"; echo; }`,
		`q='exec sh -c "printf ` + mark + `; export -p; printf ` + mark + `"'`,
		`s=${SHELL:-/bin/sh}`,
		`e=$("$s" -l -i -c "$q" </dev/null 2>/dev/null)`,
		// tcsh takes -l alone, and reads its rc files anyway.
		`case $e in *` + mark + `*` + mark + `*) ;; *) e=$("$s" -c "$q" </dev/null 2>/dev/null) ;; esac`,
		`case $e in *` + mark + `*` + mark + `*) e=${e#*` + mark + `}; eval "${e%%` + mark + `*}" ;; esac`,
		`PATH=$PATH:$HOME/.bun/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$HOME/.omp/bin`,
		`export PATH`,
		`cd ` + word + ` || { say ` + HostNoFolder + `; exit 1; }`,
		`command -v omp >/dev/null || { say ` + HostNoOmp + `; exit 1; }`,
	}
}

// remoteOmp is the rest: it becomes omp, on the conversation of args.
func remoteOmp(env, args []string, h hostStart, lend bool) []string {
	lines := []string{remoteMachine}
	if len(h.left) > 0 {
		lines = append(lines, remoteEnd(h.left, h.anyway)...)
	}
	if h.unheld != "" {
		lines = append(lines, remoteUnheld(h.unheld, len(h.left) > 0))
	}
	if h.reopened != "" {
		lines = append(lines, `case $(LC_ALL=C grep '"type":"mode_change"' `+shQuote(h.reopened)+` 2>/dev/null | tail -n 1) in *'"mode":"plan"'*) say plan ;; esac`)
	}
	lines = append(lines, exports(env)...)
	// omp says nothing of it once it runs.
	lines = append(lines, `say "mode $(omp config get tools.approvalMode --json </dev/null 2>/dev/null | tr -d '\n')"`)
	words := []string{"omp"}
	for _, a := range args {
		words = append(words, shQuote(a))
	}
	run := strings.Join(words, " ")
	if h.unsaved != "" {
		lines = append(lines, `set --`, `[ -f `+shQuote(h.unsaved)+` ] && set -- --resume `+shQuote(h.unsaved))
		run += ` "$@"`
	}
	if lend {
		lines = append(lines, remoteLend()...)
		lines = append(lines, `say "ok $here $PWD"`, `trap : HUP INT TERM`, run+` -e "$d/lend.ts" --config "$d/config.yml"`, `c=$?`, `rm -rf "$d"`, `exit $c`)
	} else {
		lines = append(lines, `say "ok $here $PWD"`, "exec "+run)
	}
	return lines
}

// hostStart is what a start on a host has beside omp's own arguments.
type hostStart struct {
	// left are the runs that may go on there on the same conversation: they
	// end first. anyway: omp starts even when that is not sure.
	left   []Run
	anyway bool
	// unsaved is a session nothing was seen saved in: omp refuses a file that is not there.
	unsaved string
	// reopened is the conversation a tab opens on, "" for a new one.
	reopened string
	// unheld is the id of the session to resume when no omp may have it open.
	unheld string
	// choose asks for the conversation, once those there are known.
	choose func(ctx context.Context, l HostSessions) (HostPick, error)
}

// newMark is a word nothing else prints.
func newMark() string {
	var b [12]byte
	_, _ = rand.Read(b[:])
	return fmt.Sprintf("pipa%x", b)
}

// greeting reads the output of a remote command from after its script's line
// on: what came before, which the shell's files print, is dropped.
type greeting struct {
	mark string
	src  io.Reader
	// lend is what the script asks for with "send", if anything; tunnel says
	// how it reaches it, and in is the script's input.
	lend   *Gateway
	tunnel *tunnel
	in     io.Writer
	// choosing is how it learns the conversation to start on, nil when that is known.
	choosing *choosing

	rest []byte

	mu sync.Mutex
	// said is what the script said: "ok", or what is missing; "" while it has not.
	said string
	// failed is why it did not get what it asked for.
	failed *HostError
	// dir is the path of the folder omp runs in there, or more on what is missing.
	dir string
	// machine is the host's, as a Run has it.
	machine string
	// cleared: the script ended the runs before.
	cleared bool
	// mode is what omp config said of the approval mode there.
	mode string
	// plan: the conversation was left in plan mode.
	plan bool
	// nothing: the start failed, and nothing of it can be on the host.
	nothing bool
	// heard is the end of what came instead of the script's line, once the
	// output is over: an account with no shell says so there.
	heard string
}

func (g *greeting) Read(p []byte) (int, error) {
	for {
		if said, _ := g.status(); said == "ok" {
			if len(g.rest) > 0 {
				n := copy(p, g.rest)
				g.rest = g.rest[n:]
				return n, nil
			}
			return g.src.Read(p)
		} else if said != "" {
			return 0, io.EOF
		}
		n, err := g.src.Read(p)
		g.rest = append(g.rest, p[:n]...)
		g.look()
		g.choose()
		g.send()
		if said, _ := g.status(); said == "" && err != nil {
			g.mu.Lock()
			g.heard = strings.TrimSpace(string(g.rest))
			g.mu.Unlock()
			return 0, err
		}
	}
}

// look takes the script's line out of rest, if it is whole there.
func (g *greeting) look() {
	start := []byte("\n" + g.mark + " ")
	i := bytes.Index(g.rest, start)
	if i < 0 {
		// Its beginning may be there, and the end is kept to be told.
		if n := len(g.rest) - 2048; n > 0 {
			g.rest = append(g.rest[:0], g.rest[n:]...)
		}
		return
	}
	line, after, ok := bytes.Cut(g.rest[i+len(start):], []byte("\n"))
	if !ok {
		return
	}
	said, more, _ := strings.Cut(string(line), " ")
	g.rest = after
	if g.choosing != nil && (said == "list" || said == "nolist") {
		g.choosing.heard(said, more)
		g.look()
		return
	}
	if said == "mode" {
		g.mu.Lock()
		g.mode = more
		g.mu.Unlock()
		g.look()
		return
	}
	if said == "clear" || said == "plan" {
		g.mu.Lock()
		g.cleared = g.cleared || said == "clear"
		g.plan = g.plan || said == "plan"
		g.mu.Unlock()
		g.look()
		return
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	if said == "ok" {
		g.machine, more, _ = strings.Cut(more, " ")
	}
	g.said, g.dir = said, strings.TrimSpace(more)
}

// choose has the user say which conversation, and gives the script its rest.
func (g *greeting) choose() {
	said, dir := g.status()
	if said != "choose" || g.choosing == nil {
		return
	}
	err := g.choosing.answer(dir, g.in)
	g.mu.Lock()
	defer g.mu.Unlock()
	g.said, g.dir = "", ""
	if err != nil {
		g.said, g.failed = "failed", hostErrorOf(err)
	}
}

// chosen reports whether the start got to know its conversation.
func (g *greeting) chosen() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.choosing == nil || g.choosing.done
}

// send gives the script what it asked for, and goes on to its next line.
func (g *greeting) send() {
	said, asked := g.status()
	if said != "send" || g.lend == nil {
		return
	}
	lend, err := g.lend.Ready()
	var port int
	if err == nil {
		g.mu.Lock()
		g.lend = lend
		g.mu.Unlock()
		port, err = g.tunnel.wait()
	}
	var files []byte
	if err == nil {
		files, err = lend.files(port, asked)
	}
	if err == nil {
		_, err = g.in.Write(files)
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.said, g.dir = "", ""
	if err != nil {
		g.said, g.failed = "failed", hostErrorOf(err)
	}
}

// hide takes the token of what it was lent out of a text that may be shown.
func (g *greeting) hide(text string) string {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.lend.hide(text)
}

func (g *greeting) failure() *HostError {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.failed
}

// planned reports whether the conversation reopened on a host was left in plan
// mode; g is nil for an omp here.
func (g *greeting) planned() bool {
	if g == nil {
		return false
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.plan
}

func (g *greeting) status() (said, dir string) {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.said, g.dir
}

var (
	gatewayRe     = regexp.MustCompile(`the gateway cannot be used: .*`)
	noModelRe     = regexp.MustCompile(`(?i)No default model selected|No models available`)
	unreachableRe = regexp.MustCompile(`(?i)Could not resolve hostname|Connection refused|Connection timed out|Operation timed out|No route to host|Network is (?:unreachable|down)|Host is down|Connection (?:closed|reset) by|kex_exchange_identification|banner exchange|not responding`)
	authRe        = regexp.MustCompile(`Permission denied|Too many authentication failures|No supported authentication methods|No more authentication methods`)
)

// startError is why omp did not start on a host, from err, how the start
// ended, what the script there said, with more on it, and the end of the output for errors.
func startError(err error, said, more, tail string) *HostError {
	kind := HostFailed
	switch {
	case errors.Is(err, context.Canceled):
		kind = HostCancelled
	case said == HostNoFolder, said == HostNoOmp, said == HostNoCheck, said == HostInUse:
		return &HostError{Kind: said, Detail: errorFirst(tail)}
	case said == HostOther:
		name, _, _ := strings.Cut(more, "/")
		return &HostError{Kind: said, Detail: name}
	case said == HostAlive:
		return &HostError{Kind: said, Detail: more}
	case said == "ok" && strings.Contains(tail, "pipa: the tunnel is open"):
		return &HostError{Kind: HostExposed}
	case said == "ok" && gatewayRe.MatchString(tail):
		return &HostError{Kind: HostAccounts, Detail: gatewayRe.FindString(tail)}
	case said == "ok" && noModelRe.MatchString(tail):
		kind = HostNoModel
	case errors.Is(err, context.DeadlineExceeded):
		kind = HostTimeout
	case said != "":
	// With ExitOnForwardFailure in the user's config.
	case tunnelRefusedRe.MatchString(tail):
		kind = HostNoTunnel
	case strings.Contains(tail, "REMOTE HOST IDENTIFICATION HAS CHANGED"), strings.Contains(tail, "REVOKED HOST KEY"):
		kind = HostChanged
	case strings.Contains(tail, "Host key verification failed"):
		kind = HostUnknown
	case authRe.MatchString(tail):
		kind = HostAuth
	case unreachableRe.MatchString(tail):
		kind = HostUnreachable
	}
	detail := errorFirst(tail)
	if detail == "" && kind != HostNoOmp {
		detail = err.Error()
	}
	return &HostError{Kind: kind, Detail: detail}
}

// endError is why a host's omp that had started is gone. ssh ends with 255
// for itself, and else with the status of what it ran.
func (p *process) endError() *HostError {
	p.stop()
	// The last word is ssh's: what comes before is omp's.
	e := &HostError{Kind: HostLost, Detail: p.stderr.lastLines(1)}
	if p.endedThere() {
		e.Kind, e.Detail = HostEnded, errorFirst(p.stderr.lastLines(20))
		if e.Detail == "" {
			e.Detail = p.child.cmd.ProcessState.String()
		}
	}
	e.Detail = p.hello.hide(e.Detail)
	return e
}

// endedThere reports whether omp is known to have ended on its host: ssh
// brought its exit status back.
func (p *process) endedThere() bool {
	return exitedThere(p.child.cmd) && !p.child.forced
}

func exitedThere(ssh *exec.Cmd) bool {
	st := ssh.ProcessState
	return st != nil && st.Exited() && st.ExitCode() != 255
}
