// Package agent runs one `omp --mode rpc-ui` process per tab, relays its
// frames to the UI in small batches and restarts it when it crashes.
package agent

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/felipebz/pipa/internal/winexec"
)

// After a crash omp is restarted after each of these delays in turn; when the
// last attempt fails too, the tab stops for good. A crash less than
// stableAfter after a (re)start counts as one more failure of the same run.
var (
	restartDelays = []time.Duration{time.Second, 3 * time.Second, 10 * time.Second}
	stableAfter   = time.Minute
	// startTimeout is how long omp has to be ready.
	startTimeout = time.Minute
	// planOutputWait is how long the output of a /plan that omp answered may take.
	planOutputWait = 5 * time.Second
	// moreOutputWait is how long what follows the first output of a command may take.
	moreOutputWait = 300 * time.Millisecond
)

var (
	// ErrRestarting is returned by calls made while omp is being restarted.
	ErrRestarting = errors.New("omp is restarting")
	// ErrMoving is returned by calls made while omp is off the tab's
	// conversation, to copy it.
	ErrMoving = errors.New("the conversation is being copied")
	// ErrStopped is returned once omp could not be restarted; Restart tries again.
	ErrStopped = errors.New("omp is not running")
	// ErrTabClosed is returned after Close.
	ErrTabClosed = errors.New("tab is closed")
)

// Sink receives a tab's frames and the changes of its process.
type Sink interface {
	Frames(tabID string, frames []json.RawMessage)
	// Restarting reports that omp stopped and restart attempt n of max is
	// coming. reason says how it ended, with the end of its stderr; it is
	// empty when Restart asked for it.
	Restarting(tabID string, attempt, max int, reason string)
	// Restarted reports a new omp process on the same session, or on a new
	// one when the old session had no file yet (newSession). state is its
	// get_state. planLost says why plan mode, on before, is now off: "" when
	// it was not on, or is again. moveLost is as Tab.MoveLost, after ContinueIn.
	Restarted(tabID string, state json.RawMessage, newSession bool, planLost, moveLost string)
	// Slept reports that the tab's omp ended because nothing went on in it (Sleep).
	Slept(tabID string)
	// Woke reports a new omp on the session of a tab that slept, as Restarted
	// does. changed: the conversation is not what it was then, as another omp
	// wrote to it, or has it open and this one went on in a copy.
	Woke(tabID string, state json.RawMessage, changed, newSession bool, planLost string)
	// Closed reports that omp stopped and could not be restarted.
	Closed(tabID string, reason string)
	// Moved reports that omp took the conversation to another folder, before
	// the frame that says so goes to Frames.
	Moved(tabID, cwd string)
	// SessionMoved reports that the file of the tab's session is another one
	// now, of the same session: a new, forked or switched one is not that.
	SessionMoved(tabID, from, to string)
}

// Options start a tab.
type Options struct {
	ID string
	// Host is the machine omp runs on, "" for this one. Cwd and Resume are then
	// paths there: nothing here looks at them on this disk. Cwd may start at
	// the home there ("~/src"); the tab's is the path it stands for.
	Host       string
	Cwd        string
	Executable string   // omp binary, "omp" when empty; for a Host, the ssh that reaches it
	ExtraArgs  []string // passed after the mode flags
	// Profile is the omp profile, "" for the default. A --profile in
	// ExtraArgs wins over it.
	Profile   string
	Env       []string // added to omp's environment
	RecordDir string   // when set, the tab's traffic is recorded there
	// ConfigOverlay is an omp config file passed with --config, over the
	// user's config. An omp that will not start with it runs without it. It is
	// a file of this machine: a Host's omp runs without it.
	ConfigOverlay string
	// Suggest and Notify say, as each omp starts, if the agent gets SuggestTool
	// and NotifyTool. One that runs without ConfigOverlay, which allows them,
	// does not: omp would ask the user about each call. Nor does it get one that
	// the user's config denies.
	Suggest func() bool
	Notify  func() bool
	// Schedule is the same for ScheduleTool, which the overlay does not allow
	// but goes with it all the same: a Host's omp has none of pipa's tools.
	// SetSchedule does what a call of it asks, for the session of file and id.
	Schedule    func() bool
	SetSchedule func(file, id string, r ScheduleRequest) (ScheduleAnswer, error)
	// Resume is a session file omp opens as it starts (--resume), as its own
	// resume does: a goal that was running comes back paused, and plan mode on
	// if it was left on.
	Resume string
	// Relocate, on this machine, has omp take the session to Resume to where it
	// keeps those of Cwd, with its /move: the folder it was of is gone.
	Relocate bool
	// Ask answers what the ssh of a Host asks as it connects, now or when omp
	// starts again: the answer, or false to give the connection up. Its ctx
	// ends when ssh no longer waits. Without it ssh asks nothing, and what
	// needs an answer fails.
	Ask func(ctx context.Context, q SSHQuestion) (string, bool)
	// Runs is told of each omp started on a Host.
	Runs RunLog
	// Left are the runs before on the session to Resume on a Host, which end
	// before omp starts. When that is not sure the start fails with HostOther,
	// HostNoCheck or HostAlive, unless Anyway.
	Left   []Run
	Anyway bool
	// Choose, on a Host without Resume, is given the conversations of Cwd there
	// before omp starts, unless it has none, and says which to open. Its ctx ends
	// when the start is given up or the connection goes.
	Choose func(ctx context.Context, l HostSessions) (HostPick, error)
	// Gateway is where a Host's omp gets its models from, nil for its own accounts.
	Gateway *Gateway
	// ApprovalMode is the tab's own tools.approvalMode (--approval-mode),
	// over its profile's; "" for the profile's. SetApprovalMode changes it.
	ApprovalMode string
}

// Tab is one conversation tab and the omp process serving it, which it
// replaces when it crashes. Its ID and recording outlive the processes.
type Tab struct {
	ID string
	// Host is the machine the tab's omp runs on, "" for this one.
	Host string
	// Profile is the omp profile the tab runs, "" for the default.
	Profile string
	// PlanLost says why the conversation it started on, left in plan mode, is
	// not in it: "" when it was not, or is.
	PlanLost string
	// MoveLost says why the session Relocate asks to move stayed where it was,
	// "" when it did not. The tab works in its folder all the same.
	MoveLost string
	opts     Options
	rec      *recorder
	sink     Sink
	// ctx ends with Close; it cancels restart delays and starts.
	ctx    context.Context
	cancel context.CancelFunc

	mu sync.Mutex
	// cwd is the folder omp works in, which /wt and /move change (follow).
	cwd string
	// proc is the live process: nil while restarting and once stopped.
	proc *process
	// stopped: omp could not be restarted and no supervisor runs.
	stopped bool
	// reconnecting: Reconnect is under way, on a stopped tab.
	reconnecting bool
	closed       bool
	// noOverlay: omp would not start with the config overlay; restarts skip it.
	noOverlay bool
	// relocate: ContinueIn changed cwd, and the next omp is to take the session along.
	relocate bool
	// relaunching: the process ends because SetApprovalMode asked for a new
	// one, not because it crashed.
	relaunching bool
	// rest says if the tab sleeps; turn, while that changes, closes once it did.
	rest rest
	turn chan struct{}
	// sleeping: the process ends for Sleep.
	sleeping bool
	// slept is the session's file as the omp before Sleep left it.
	slept fileStamp
	// sessionFile is the last session omp reported, for restarts, and saved
	// whether it had messages. sessionID tells a file that moved from another session's.
	sessionFile string
	sessionID   string
	saved       bool
	// hostMode is what the omp config of the host said of the approval mode as
	// omp last started, "" once omp works in another folder than then.
	hostMode string
	// planning: omp was last known in plan mode, which the next process does not come back to by itself.
	planning bool
	// moving is the process Fork moves between sessions: what it says of the one
	// it is on is not the tab's, which takes no calls meanwhile.
	moving *process
	// done closes when the current supervisor ends.
	done chan struct{}
}

// process is one omp process.
type process struct {
	client  *omprpc.Client
	child   *child
	hello   *greeting // nil for an omp here
	run     Run       // on a host
	stderr  *stderrTail
	tree    *processTree
	started time.Time
	// early are the frames read before pump, which has them to relay first.
	early []omprpc.RpcServerFrame
	// output, when not nil, takes the output of a command of pipa's own.
	output atomic.Pointer[chan string]
	// shells counts the user's shell commands that run, of which omp's state says nothing.
	shells atomic.Int32
	// calls counts the calls under way, under the tab's lock.
	calls  int
	traces traces
	// tools are those of pipa's that omp took, under the tab's lock.
	tools []string
	// offered is what it was given them as, for offerAgain.
	offered []omprpc.HostTool

	stopOnce sync.Once
	ended    string
}

// Start launches omp in rpc-ui mode and subscribes to the frames the UI needs.
func Start(ctx context.Context, opts Options, sink Sink) (*Tab, error) {
	rec, err := newRecorder(opts.RecordDir, opts.ID)
	if err != nil {
		return nil, fmt.Errorf("recording: %w", err)
	}
	if opts.Host != "" {
		if !ValidHost(opts.Host) {
			return nil, fmt.Errorf("invalid host: %q", opts.Host)
		}
		if !ValidHostDir(opts.Cwd) {
			return nil, fmt.Errorf("not a folder: %q", opts.Cwd)
		}
		if opts.Executable == "" {
			return nil, &HostError{Kind: HostNoSSH}
		}
		opts.ConfigOverlay = ""
		if opts.Runs == nil {
			opts.Runs = noRuns{}
		}
	}
	profile, fromArgs := ProfileArg(opts.ExtraArgs)
	if !fromArgs {
		profile = opts.Profile
		// Set even when empty: an empty OMP_PROFILE selects the default
		// profile over an OMP_PROFILE or PI_PROFILE pipa inherited.
		opts.Env = append(slices.Clip(opts.Env), "OMP_PROFILE="+profile)
	}
	if rec != nil && opts.Host != "" {
		rec.mark("start", map[string]any{"host": opts.Host, "cwd": opts.Cwd, "profile": profile})
	} else if rec != nil {
		// The sanitizer reads these to replace personal paths and profile names.
		profiles := map[string]string{}
		for _, p := range Profiles() {
			profiles[p.Name] = p.AgentDir
		}
		rec.mark("start", map[string]any{"cwd": opts.Cwd, "agentDir": AgentDir(profile), "profile": profile, "profiles": profiles})
	}
	t := &Tab{ID: opts.ID, Host: opts.Host, cwd: opts.Cwd, Profile: profile, opts: opts, rec: rec, sink: sink, done: make(chan struct{})}
	t.ctx, t.cancel = context.WithCancel(context.Background())
	// Now: omp records that plan mode is off as it opens the conversation.
	plan := opts.Host == "" && opts.Resume != "" && lastMode(opts.Resume) == "plan"
	p, err := t.launch(ctx, opts.Resume, hostStart{left: opts.Left, anyway: opts.Anyway, reopened: opts.Resume, choose: opts.Choose})
	if err == nil && opts.Relocate {
		t.MoveLost = t.takeAlong(ctx, p)
	}
	if err == nil && (plan || p.hello.planned()) {
		if _, t.PlanLost, err = t.takeOver(ctx, p, true); err != nil {
			p.stop()
			t.settleRun(p, true)
		}
	}
	if err != nil {
		t.cancel()
		rec.close()
		return nil, err
	}
	if t.Host != "" {
		_, t.cwd = p.hello.status()
	}
	t.proc = p
	go t.supervise(p, t.done)
	return t, nil
}

// launch starts an omp process, on the session file resume when it is not
// "", and subscribes to the frames the UI needs. When omp exits before
// ready with the config overlay, it runs again without it: an older omp
// without --config, or a setting it rejects, still opens the tab (its goals
// do not continue on their own).
func (t *Tab) launch(ctx context.Context, resume string, h hostStart) (*process, error) {
	if cwd := t.Cwd(); t.Host == "" && cwd != "" {
		if err := CheckFolder(cwd); err != nil {
			return nil, err
		}
	}
	t.mu.Lock()
	overlay := t.opts.ConfigOverlay
	if t.noOverlay {
		overlay = ""
	}
	mode := t.opts.ApprovalMode
	t.mu.Unlock()
	p, err := t.start(ctx, overlay, resume, mode, h)
	if err == nil || overlay == "" || ctx.Err() != nil || errors.Is(err, context.DeadlineExceeded) {
		return p, err
	}
	t.rec.mark("overlay-dropped", map[string]any{"overlay": overlay, "error": err.Error()})
	p, err = t.start(ctx, "", resume, mode, h)
	if err == nil {
		t.mu.Lock()
		t.noOverlay = true
		t.mu.Unlock()
	}
	return p, err
}

// start runs one omp process, with the config overlay, the session to
// resume and the approval mode when they are not "". h is for a host.
func (t *Tab) start(ctx context.Context, overlay, resume, mode string, h hostStart) (*process, error) {
	exe := t.opts.Executable
	if exe == "" {
		exe = "omp"
	}
	// omp reads a value starting with "-" as an option of its own: a
	// session is an absolute path, never that.
	if resume != "" && !isAbsOn(t.opts.Host, resume) {
		return nil, fmt.Errorf("not a session file: %s", resume)
	}
	args := t.args(overlay, "--resume", resume, mode)
	var tools chan []omprpc.HostTool
	if own := t.ownTools(); overlay != "" && len(own) > 0 {
		// Beside omp's own start, which takes longer.
		tools = make(chan []omprpc.HostTool, 1)
		go func() { tools <- t.notDenied(own) }()
	}
	// Extensions' setTitle reaches RPC hosts only when asked for: the tab shows it as its name.
	env := append(slices.Clip(t.opts.Env), "PI_RPC_EMIT_TITLE=1")
	cwd := t.Cwd()
	var p *process
	var err error
	if t.opts.Host != "" {
		lend := t.opts.Gateway
		hello := &greeting{mark: newMark(), lend: lend}
		if lend != nil {
			hello.tunnel = newTunnel(lend.Port)
		}
		run := newRun()
		env = append(env, runEnv+"="+run.ID)
		sshCtx, clock, sshEnv, end, sshErr := sshSession(ctx, t.opts.Ask)
		if sshErr != nil {
			return nil, sshErr
		}
		session := cmp.Or(resume, h.unsaved)
		var command string
		if h.choose == nil {
			// Before: pipa may be killed while omp starts there.
			t.opts.Runs.Keep(run, session)
			command = remoteCommand(hello.mark, cwd, env, args, h, lend != nil)
		} else {
			command = remoteScript(append(remoteHead(hello.mark, cwd), remoteList(hello.mark, t.opts.Env)...))
			hello.choosing = &choosing{ctx: sshCtx, gone: make(chan struct{}), pick: func(ctx context.Context, l HostSessions) (string, error) {
				clock.pause()
				defer clock.resume()
				args, start, err := t.choose(ctx, l, h.choose)
				if err != nil {
					return "", err
				}
				hello.mu.Lock()
				h, session, hello.choosing.done = start, start.reopened, true
				if h.unheld == "" {
					// A copy is a conversation of its own, whose file is not known yet.
					session = ""
				}
				t.opts.Runs.Keep(run, session)
				hello.mu.Unlock()
				return strings.Join(remoteOmp(env, args, start, lend != nil), "; "), nil
			}}
		}
		p, err = startProcess(sshCtx, exe, sshArgs(t.opts.Host, command, t.opts.Ask != nil, lend), "", sshEnv, hello)
		end()
		hello.mu.Lock()
		left, session, cleared := h.left, session, hello.cleared
		hello.mu.Unlock()
		for _, r := range left {
			if cleared {
				t.opts.Runs.Drop(r.ID)
			}
		}
		if err != nil && hello.nothing {
			t.opts.Runs.Drop(run.ID)
		}
		if err == nil {
			run.Machine = hello.machine
			t.mu.Lock()
			t.hostMode = hello.mode
			t.mu.Unlock()
			p.run = run
			t.opts.Runs.Keep(run, session)
		}
	} else {
		p, err = startProcess(ctx, exe, args, cwd, env, nil)
	}
	if err != nil {
		return nil, err
	}

	_, err = t.callOn(ctx, p, "set_subagent_subscription", map[string]any{"level": subagentLevel(t.Host)})
	if err == nil {
		_, err = t.callOn(ctx, p, "set_event_filter", eventFilter(t.Host))
	}
	if err == nil && t.opts.Gateway != nil {
		err = t.settleModel(ctx, p)
	}
	if err != nil {
		p.stop()
		t.settleRun(p, true)
		return nil, err
	}
	if tools != nil {
		t.offerTools(p, tools)
	}
	return p, nil
}

// args is omp's command line to serve the tab, with the config overlay, the
// session to open, as open says ("--resume" or "--fork"), and the approval mode
// when they are not "".
func (t *Tab) args(overlay, open, session, mode string) []string {
	args := []string{"--mode", "rpc-ui", "--no-title"}
	if overlay != "" {
		args = append(args, "--config", overlay)
	}
	if session != "" {
		args = append(args, open, session)
	}
	if mode != "" {
		args = append(args, "--approval-mode", mode)
	}
	args = append(args, t.opts.ExtraArgs...)
	if t.opts.Host != "" {
		// Else omp leaves the home for a temporary folder, and the tab would name the wrong one.
		args = append(args, "--allow-home")
	}
	return args
}

// choose has ask say which conversation of l to open, and returns omp's
// command line for it and how it starts. With none there it is a new one.
func (t *Tab) choose(ctx context.Context, l HostSessions, ask func(context.Context, HostSessions) (HostPick, error)) ([]string, hostStart, error) {
	var pick HostPick
	var start hostStart
	if len(l.Sessions) > 0 || l.Error != "" {
		var err error
		if pick, err = ask(ctx, l); err != nil {
			return nil, start, err
		}
	}
	open := "--resume"
	if pick.File != "" {
		i := slices.IndexFunc(l.Sessions, func(s HostSession) bool { return s.File == pick.File })
		if i < 0 {
			return nil, start, fmt.Errorf("not one of the conversations listed: %s", pick.File)
		}
		start = hostStart{left: pick.Left, anyway: pick.Anyway, reopened: pick.File}
		if pick.Copy {
			open, start.left = "--fork", nil
		} else {
			start.unheld = l.Sessions[i].ID
		}
	}
	t.mu.Lock()
	t.opts.ApprovalMode = pick.ApprovalMode
	t.mu.Unlock()
	return t.args("", open, pick.File, pick.ApprovalMode), start, nil
}

// settleRun is for after p, of a host, was stopped: what the next start on
// the conversation has to end. asked: it ended because pipa told it to, after
// what it was running.
func (t *Tab) settleRun(p *process, asked bool) {
	switch {
	case t.Host == "" || !p.endedThere():
	case asked:
		t.opts.Runs.Drop(p.run.ID)
	default:
		p.run.Gone = true
		t.opts.Runs.Keep(p.run, t.SessionFile())
	}
}

// settleModel waits for omp to have the gateway's list of models, and gives it
// its model again: until then it goes by the lists it came with, whose
// thinking levels, among others, may not be the gateway's.
func (t *Tab) settleModel(ctx context.Context, p *process) error {
	// The answer waits for the lists: the smallest that does.
	if _, err := t.callOn(ctx, p, "get_model_picker", map[string]any{"limit": 1}); err != nil {
		return err
	}
	state, err := t.callOn(ctx, p, "get_state", nil)
	if err != nil {
		return err
	}
	var s struct {
		Model struct {
			ID       string `json:"id"`
			Provider string `json:"provider"`
		} `json:"model"`
	}
	if json.Unmarshal(state, &s) != nil || s.Model.ID == "" {
		return nil
	}
	_, err = t.callOn(ctx, p, "set_model", map[string]any{"provider": s.Model.Provider, "modelId": s.Model.ID})
	return err
}

// startProcess runs omp with args in dir, env added to pipa's, until it is
// ready, in a process tree that ends with it. With hello, exe is an ssh, which
// runs omp on a host, and an error is a HostError.
func startProcess(ctx context.Context, exe string, args []string, dir string, env []string, hello *greeting) (*process, error) {
	cmd, err := winexec.Command(context.Background(), exe, args...)
	if err != nil {
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	cmd.Dir = dir
	cmd.Env = append(sysenv.Environ(), env...)
	stderr := &stderrTail{}
	if hello != nil {
		stderr.mark, stderr.tunnel = hello.mark, hello.tunnel
	}
	cmd.Stderr = stderr
	HideConsole(cmd)

	tree, err := newProcessTree()
	if err != nil {
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	startCtx := ctx
	if hello == nil { // sshSession has its own
		var cancel context.CancelFunc
		startCtx, cancel = context.WithTimeout(ctx, startTimeout)
		defer cancel()
	}
	child, client, err := connect(startCtx, cmd, hello)
	if err != nil {
		tree.close()
		if hello != nil {
			if startCtx.Err() != nil {
				err = context.Cause(startCtx)
			}
			chosen := hello.chosen()
			said, more := hello.status()
			if failed := hello.failure(); failed != nil {
				if failed.Detail == "" {
					failed.Detail = stderr.lastLines(20)
				}
				hello.nothing = true
				return nil, failed
			}
			tail := stderr.lastLines(20)
			if said == "" {
				hello.mu.Lock()
				tail = strings.TrimSpace(tail + "\n" + hello.heard)
				hello.mu.Unlock()
			}
			failed := startError(err, said, more, tail)
			failed.Detail = hello.hide(failed.Detail)
			if hello.tunnel != nil && failed.Kind == HostNoModel {
				failed.Kind = HostNoAccounts
			}
			switch failed.Kind {
			case HostAuth, HostUnknown, HostChanged, HostNoTunnel:
				hello.nothing = true
			default:
				hello.nothing = !chosen || said != "" && said != "ok" || exitedThere(cmd)
			}
			return nil, failed
		}
		if tail := stderr.lastLines(20); tail != "" {
			return nil, fmt.Errorf("omp failed to start: %w\n%s", err, errorFirst(tail))
		}
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	// omp joins the job only once it is ready, so anything it started before
	// escapes it. Acceptable: shells, subagents and tools only start once a
	// prompt arrives.
	if err := tree.add(cmd.Process); err != nil {
		_ = client.Close()
		_ = child.wait()
		tree.close()
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	return &process{client: client, child: child, hello: hello, stderr: stderr, tree: tree, started: time.Now()}, nil
}

// Call sends one command and returns its response data. It fails at once
// with ErrRestarting while omp is being restarted, ErrMoving during a Fork. A
// tab that sleeps wakes for it, unless it only reads (ErrAsleep).
func (t *Tab) Call(ctx context.Context, command string, params any) (json.RawMessage, error) {
	p, done, err := t.use(ctx, !strings.HasPrefix(command, "get_"))
	if err != nil {
		return nil, err
	}
	defer done()
	return t.callOn(ctx, p, command, params)
}

func (t *Tab) callOn(ctx context.Context, p *process, command string, params any) (json.RawMessage, error) {
	timeout := 30 * time.Second
	switch command {
	case "compact", "handoff", "bash", "navigate_tree", "get_available_models", "login":
		timeout = 10 * time.Minute
	case "get_forge_items":
		// It waits for GitHub, and omp itself gives up after 75 seconds.
		timeout = 90 * time.Second
	}
	if command == "bash" {
		p.shells.Add(1)
		defer p.shells.Add(-1)
	}
	p.traces.sent(command, params)
	t.rec.sent(command, params)
	data, err := p.client.Call(ctx, command, params, timeout)
	if t.rec != nil {
		var v any
		if len(data) > 0 {
			v = data
		}
		t.rec.response(command, v, err)
	}
	if err == nil && command == "get_state" {
		t.mu.Lock()
		moving := t.moving == p
		t.mu.Unlock()
		if s, err := readSession(data); err == nil && !moving {
			t.keep(p, s)
		}
	}
	if err == nil && command == "navigate_tree" {
		// Before the answer: the next prompt may follow at once.
		t.offerAgain(ctx, p)
	}
	if err == nil && command == "prompt" && isPlanCommand(params) {
		// omp sends no event for plan mode, and may end before the next get_state.
		_, _ = t.callOn(ctx, p, "get_state", nil)
	}
	return data, err
}

// session is what a get_state says of the session omp is on.
type session struct {
	File         string `json:"sessionFile"`
	ID           string `json:"sessionId"`
	MessageCount int    `json:"messageCount"`
	Planning     bool   `json:"planModeEnabled"`
}

func readSession(state json.RawMessage) (s session, err error) {
	err = json.Unmarshal(state, &s)
	return s, err
}

// session asks p what session it is on.
func (t *Tab) session(ctx context.Context, p *process) (session, error) {
	data, err := t.callOn(ctx, p, "get_state", nil)
	if err != nil {
		return session{}, err
	}
	return readSession(data)
}

// keep makes s, which p is on, the tab's session, for restarts.
func (t *Tab) keep(p *process, s session) {
	t.mu.Lock()
	from, same := t.sessionFile, s.ID != "" && s.ID == t.sessionID
	t.sessionFile, t.sessionID, t.saved, t.planning = s.File, s.ID, s.MessageCount > 0, s.Planning
	t.mu.Unlock()
	if from == s.File {
		return
	}
	if t.Host != "" {
		t.opts.Runs.Keep(p.run, s.File)
	}
	if same && from != "" && s.File != "" {
		t.sink.SessionMoved(t.ID, from, s.File)
	}
}

// Cwd is the folder omp works in: the one the tab opened on, or the one /wt or
// /move took the conversation to. On a Host it is a path there.
func (t *Tab) Cwd() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.cwd
}

// movedTo is the folder a frame says omp took the conversation to, "" for any
// other frame. omp says it with a message of its own; the get_state has no
// folder, only the file, which moved along.
func movedTo(frame omprpc.RpcServerFrameVariant) string {
	start, ok := frame.(omprpc.MessageStartEvent)
	if !ok {
		return ""
	}
	m, ok := start.Message.Value.(omprpc.CustomMessage)
	if !ok || m.CustomType != "session-move" {
		return ""
	}
	var d struct {
		Cwd string `json:"cwd"`
	}
	_ = json.Unmarshal(m.Details, &d)
	return d.Cwd
}

// follow makes cwd, which p works in now, the tab's folder, and asks for the
// session's file: a restart before the next get_state would look for the old one.
func (t *Tab) follow(p *process, cwd string) {
	if !isAbsOn(t.Host, cwd) || t.Host != "" && !ValidHostDir(cwd) {
		return
	}
	t.mu.Lock()
	same := t.cwd == cwd
	if !same {
		t.cwd, t.hostMode = cwd, ""
	}
	t.mu.Unlock()
	if same {
		return
	}
	t.rec.mark("moved", map[string]any{"cwd": cwd})
	t.sink.Moved(t.ID, cwd)
	// Not here: the answer comes behind frames that wait for this one.
	go func() { _, _ = t.callOn(t.ctx, p, "get_state", nil) }()
}

func isPlanCommand(params any) bool {
	m, _ := params.(map[string]any)
	text, _ := m["message"].(string)
	name, _, _ := strings.Cut(strings.TrimSpace(text), " ")
	return name == "/plan"
}

// takeOver readies p, on the session of an omp before, to serve the tab: with
// plan, plan mode is on again before anything else can reach the agent, as omp
// leaves it whenever it opens a session. It returns p's get_state, and in
// planLost why plan mode is not on.
func (t *Tab) takeOver(ctx context.Context, p *process, plan bool) (state json.RawMessage, planLost string, err error) {
	if plan {
		planLost = t.planAgain(ctx, p)
	}
	if state, err = t.callOn(ctx, p, "get_state", nil); err != nil {
		return nil, "", err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if !plan || t.planning {
		return state, "", nil
	}
	return state, cmp.Or(planLost, noReason), nil
}

const noReason = "omp gave no reason"

// takeAlong has omp, started in the tab's folder on a session of a folder that
// is gone, take the session's file to where it keeps those of this one. omp
// sends no session-move, as it works here already, and its word for it is kept
// out of the conversation. It returns why the file stayed, "" when it did not.
func (t *Tab) takeAlong(ctx context.Context, p *process) (lost string) {
	// Before and after: the tab learns that the file moved (keep), unless omp
	// went on in a copy because another omp has the session open.
	before, err := t.session(ctx, p)
	if err != nil {
		return err.Error()
	}
	if _, err := t.callOn(ctx, p, "prompt", map[string]any{"message": "/move " + t.Cwd()}); err != nil {
		return err.Error()
	}
	var said []omprpc.RpcServerFrame
	var words []string
	moved := false
	wait := time.NewTimer(planOutputWait)
	defer wait.Stop()
read:
	for !moved {
		select {
		case frame, ok := <-p.client.Frames():
			if !ok {
				break read
			}
			out, ok := frame.Value.(omprpc.CommandOutputEvent)
			if !ok {
				p.early = append(p.early, frame)
				continue
			}
			if moved = strings.HasPrefix(out.Text, "Moved to "); !moved {
				said, words = append(said, frame), append(words, out.Text)
				// A warning, which more follows, or why it failed.
				wait.Reset(moreOutputWait)
			}
		case <-wait.C:
			break read
		case <-ctx.Done():
			break read
		}
	}
	after, err := t.session(ctx, p)
	if moved || err == nil && after.ID == before.ID && after.File != before.File {
		p.early = append(p.early, said...)
		return ""
	}
	return cmp.Or(strings.Join(words, "\n"), noReason)
}

// planAgain turns plan mode on with omp's own /plan and returns what omp said
// of it, which is kept out of the conversation.
func (t *Tab) planAgain(ctx context.Context, p *process) string {
	if _, err := t.callOn(ctx, p, "prompt", map[string]any{"message": "/plan on"}); err != nil {
		return err.Error()
	}
	// The output came before the answer, behind what omp said as it started.
	wait := time.NewTimer(planOutputWait)
	defer wait.Stop()
	for {
		select {
		case frame, ok := <-p.client.Frames():
			if !ok {
				return ""
			}
			if out, ok := frame.Value.(omprpc.CommandOutputEvent); ok {
				return out.Text
			}
			p.early = append(p.early, frame)
		case <-wait.C:
			return ""
		case <-ctx.Done():
			return ""
		}
	}
}

// SessionFile is the session omp last reported for the tab.
func (t *Tab) SessionFile() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.sessionFile
}

// live returns the live process, or why there is none.
func (t *Tab) live() (*process, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.liveLocked()
}

func (t *Tab) liveLocked() (*process, error) {
	switch {
	case t.closed:
		return nil, ErrTabClosed
	case t.stopped:
		return nil, ErrStopped
	case t.rest == asleep:
		return nil, ErrAsleep
	case t.proc == nil:
		return nil, ErrRestarting
	}
	return t.proc, nil
}

// Messages returns the whole transcript of the active session.
func (t *Tab) Messages(ctx context.Context) ([]omprpc.AgentMessage, error) {
	p, done, err := t.use(ctx, false)
	if err != nil {
		return nil, err
	}
	defer done()
	t.rec.sent("get_messages", nil)
	msgs, err := p.client.GetMessages(ctx)
	slimMessages(msgs)
	t.rec.response("get_messages", msgs, err)
	return msgs, err
}

// Respond answers an extension_ui_request. The response is the JSON object
// the protocol expects, minus `type`.
func (t *Tab) Respond(raw map[string]any) error {
	variant, err := uiResponse(raw)
	if err != nil {
		return err
	}
	// Also during a Fork, which an extension may ask about.
	p, err := t.live()
	if err != nil {
		return err
	}
	t.rec.sent("extension_ui_response", raw)
	if err := p.client.Send(variant); err != nil {
		return err
	}
	id, _ := raw["id"].(string)
	p.traces.answered(id)
	return nil
}

// uiResponse turns the JSON object an extension_ui_response carries, minus
// `type`, into the frame omp expects.
func uiResponse(raw map[string]any) (omprpc.RpcInboundVariant, error) {
	msg := make(map[string]any, len(raw)+1)
	maps.Copy(msg, raw)
	msg["type"] = "extension_ui_response"
	b, err := json.Marshal(msg)
	if err != nil {
		return nil, err
	}
	var probe map[string]json.RawMessage
	if err := json.Unmarshal(b, &probe); err != nil {
		return nil, err
	}
	switch {
	case probe["cancelled"] != nil:
		return decodeAs[omprpc.CancelUiResponse](b)
	case probe["confirmed"] != nil:
		return decodeAs[omprpc.ConfirmUiResponse](b)
	case probe["answers"] != nil:
		return decodeAs[omprpc.AnswersUiResponse](b)
	case probe["data"] != nil:
		return decodeAs[omprpc.DataUiResponse](b)
	case probe["value"] != nil:
		return decodeAs[omprpc.ValueUiResponse](b)
	}
	return nil, errors.New("unknown UI response shape")
}

func decodeAs[T omprpc.RpcInboundVariant](b []byte) (omprpc.RpcInboundVariant, error) {
	var v T
	if err := json.Unmarshal(b, &v); err != nil {
		return nil, err
	}
	return v, nil
}

// ApprovalMode is the tab's own approval mode, "" when it follows its profile's.
func (t *Tab) ApprovalMode() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.opts.ApprovalMode
}

// SetApprovalMode starts omp again on the tab's session with its own
// approval mode, or with its profile's for "". It restarts as Restart does,
// and later restarts after a crash keep the mode.
func (t *Tab) SetApprovalMode(mode string) error {
	return t.reload(func() { t.opts.ApprovalMode = mode })
}

// Reload starts omp again on the tab's session, as SetApprovalMode does. omp
// reads a profile's credentials as it starts: logins and logouts another
// process made reach a running one only once it uses them in a request.
func (t *Tab) Reload() error {
	return t.reload(nil)
}

// reload applies change, under the lock, and replaces the process. In a tab
// that sleeps there is none: the next one takes the change.
func (t *Tab) reload(change func()) error {
	if err := t.lockSettled(t.ctx); err != nil {
		return ErrTabClosed
	}
	if t.closed {
		t.mu.Unlock()
		return ErrTabClosed
	}
	if change != nil {
		change()
	}
	p, stopped := t.proc, t.stopped
	if p != nil {
		t.relaunching = true
	}
	t.mu.Unlock()
	switch {
	case stopped:
		return t.Restart()
	case p == nil:
		// Restarting already: the next process takes the mode.
		return nil
	}
	// The supervisor sees the stream end and starts the new process at once.
	return p.close()
}

// Restart starts omp again after it could not be restarted on its own, on
// the same tab and session, reporting progress to the sink as after a crash.
func (t *Tab) Restart() error {
	return t.restart("")
}

// ContinueIn is Restart in dir, for a tab whose folder is gone: omp takes the
// session along, and MoveLost, told with Restarted, says if it did not.
func (t *Tab) ContinueIn(dir string) error {
	if t.Host != "" || !filepath.IsAbs(dir) {
		return fmt.Errorf("not a folder: %s", dir)
	}
	if err := t.restart(dir); err != nil {
		return err
	}
	t.rec.mark("continued", map[string]any{"cwd": dir})
	t.sink.Moved(t.ID, dir)
	return nil
}

// restart is Restart, in dir unless it is "".
func (t *Tab) restart(dir string) error {
	if cwd := cmp.Or(dir, t.Cwd()); t.Host == "" && cwd != "" {
		if err := CheckFolder(cwd); err != nil {
			return err
		}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	switch {
	case t.closed:
		return ErrTabClosed
	case !t.stopped:
		return errors.New("omp is already running")
	case t.Host != "":
		// The omp before may still run there: Reconnect ends it.
		return ErrStopped
	}
	if dir != "" && dir != t.cwd {
		t.cwd, t.relocate = dir, true
	}
	t.stopped = false
	t.done = make(chan struct{})
	go t.supervise(nil, t.done)
	return nil
}

// Reconnection is what a stopped tab of a Host connects again with.
type Reconnection struct {
	Gateway *Gateway
	// Left and Anyway are as in Options.
	Left   []Run
	Anyway bool
}

// Reconnect starts omp again on the host of a tab that stopped, on its
// session, once what was left there of the one before ended; the sink hears of
// it as Restarted. omp resumes the session as it starts, as for a tab opened
// on it: nothing in it goes on by itself. On an error the tab stays stopped.
func (t *Tab) Reconnect(ctx context.Context, r Reconnection) error {
	t.mu.Lock()
	switch {
	case t.closed:
		t.mu.Unlock()
		return ErrTabClosed
	case t.Host == "" || !t.stopped || t.reconnecting:
		t.mu.Unlock()
		return errors.New("omp is already running")
	}
	t.reconnecting = true
	t.opts.Gateway = r.Gateway
	// Close waits for it.
	done := make(chan struct{})
	t.done = done
	file, id, saved, plan := t.sessionFile, t.sessionID, t.saved, t.planning
	t.mu.Unlock()
	t.rec.mark("reconnecting", map[string]any{"left": len(r.Left), "anyway": r.Anyway})

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	defer context.AfterFunc(t.ctx, cancel)()
	h := hostStart{left: r.Left, anyway: r.Anyway}
	resume := file
	if !saved {
		resume, h.unsaved = "", file
	}
	p, err := t.launch(ctx, resume, h)
	var state json.RawMessage
	var planLost string
	if err == nil {
		if state, planLost, err = t.takeOver(ctx, p, plan); err != nil {
			p.stop()
			t.settleRun(p, true)
		}
	}
	t.mu.Lock()
	t.reconnecting = false
	if err != nil {
		// The session is the one to go on with, whatever that omp said of its own.
		t.sessionFile, t.sessionID, t.saved, t.planning = file, id, saved, plan
	}
	if err != nil || t.closed {
		closed := t.closed
		t.mu.Unlock()
		if err == nil {
			p.stop()
			t.settleRun(p, true)
		}
		close(done)
		if closed {
			return ErrTabClosed
		}
		t.rec.mark("reconnect_failed", map[string]any{"error": err.Error()})
		return err
	}
	fresh := t.sessionFile != file
	t.proc, t.stopped = p, false
	t.mu.Unlock()
	t.rec.mark("reconnected", map[string]any{"newSession": fresh, "planLost": planLost})
	t.sink.Restarted(t.ID, state, fresh, planLost, "")
	go t.supervise(p, done)
	return nil
}

// Live is the run of the omp that serves the tab now, "" while none does.
func (t *Tab) Live() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.proc == nil {
		return ""
	}
	return t.proc.run.ID
}

// Close stops the process, cancels a restart in progress and waits for both.
// The process stopping because of Close is never restarted. On a host, what
// omp is running ends first: a command outlives the omp that ran it there.
func (t *Tab) Close() {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.closed = true
	p, done := t.proc, t.done
	t.mu.Unlock()
	t.cancel()
	if p != nil {
		if t.Host != "" {
			ctx, cancel := context.WithTimeout(context.Background(), hostAbort)
			_, _ = t.callOn(ctx, p, "abort", nil)
			cancel()
		}
		// The supervisor sees the end of the stream and finishes the teardown.
		_ = p.close()
	}
	<-done
	t.rec.mark("closed", map[string]any{"reason": ""})
	t.rec.close()
}

// supervise relays p's frames until it ends and restarts it after a crash;
// with p nil it starts with a restart (Restart). It closes done when the tab
// closes or omp cannot be restarted. On a host omp starts again only when
// asked for and known to have ended there: after a connection lost, two would
// go on with one conversation. Nor does it start in a folder that is gone.
// It ends too when the tab falls asleep, and starts with a restart as it wakes,
// told to the sink only once a try failed.
func (t *Tab) supervise(p *process, done chan struct{}) {
	defer close(done)
	manual := p == nil
	t.mu.Lock()
	fromSleep := t.rest == waking
	file, changed := t.sessionFile, fromSleep && stampOf(t.sessionFile) != t.slept
	t.mu.Unlock()
	// Whatever ends this, those who wait for the tab go on.
	defer func() {
		t.mu.Lock()
		defer t.mu.Unlock()
		if t.turn != nil && (fromSleep || t.closed) {
			t.turnLocked(awake)
		}
	}()
	failures := 0
	reason := ""
	for {
		if p != nil {
			t.pump(p)
			reason = p.stop()
			t.mu.Lock()
			t.proc = nil
			closed, relaunch := t.closed, t.relaunching
			t.relaunching = false
			sleeping := t.sleeping && !closed
			t.sleeping = false
			if sleeping {
				t.slept = stampOf(t.sessionFile)
			}
			t.mu.Unlock()
			t.settleRun(p, closed || relaunch)
			if closed {
				return
			}
			if sleeping {
				t.rec.mark("asleep", nil)
				t.sink.Slept(t.ID)
				t.mu.Lock()
				t.turnLocked(asleep)
				t.mu.Unlock()
				return
			}
			if t.Host != "" && !(relaunch && p.endedThere()) {
				t.stop(p.endError().Error())
				return
			}
			if relaunch {
				// Asked for, as Restart is: at once, and not a failure.
				t.rec.mark("relaunch", map[string]any{"approvalMode": t.ApprovalMode()})
				failures, manual, reason = 0, true, ""
			} else {
				// omp says it only in its log.
				if why := deliveryFailure(t.Profile, p.child.cmd.Process.Pid, p.started); why != "" {
					reason += "\n" + why
				}
				t.rec.mark("crash", map[string]any{"reason": reason})
				if time.Since(p.started) >= stableAfter {
					failures = 0
				}
				manual = false
			}
			p = nil
		}
		if t.Host == "" && t.Cwd() != "" {
			if err := CheckFolder(t.Cwd()); isGone(err) {
				t.stop(err.Error())
				return
			}
		}
		failures++
		if failures > len(restartDelays) {
			t.stop(reason)
			return
		}
		t.rec.mark("restarting", map[string]any{"attempt": failures})
		if !fromSleep || failures > 1 {
			t.sink.Restarting(t.ID, failures, len(restartDelays), reason)
		}
		delay := restartDelays[failures-1]
		if manual && failures == 1 {
			delay = 0
		}
		if !sleep(t.ctx, delay) {
			return
		}
		np, state, fresh, planLost, moveLost, err := t.relaunch()
		if err != nil {
			if t.ctx.Err() != nil {
				return
			}
			reason = err.Error()
			t.rec.mark("restart_failed", map[string]any{"error": reason})
			if t.Host != "" {
				t.stop(reason)
				return
			}
			continue
		}
		t.mu.Lock()
		if t.closed {
			t.mu.Unlock()
			np.stop()
			return
		}
		t.proc = np
		changed = changed || t.sessionFile != file
		t.mu.Unlock()
		t.rec.mark("restarted", map[string]any{"newSession": fresh, "planLost": planLost, "moveLost": moveLost})
		if fromSleep {
			t.sink.Woke(t.ID, state, changed, fresh, planLost)
			t.mu.Lock()
			t.turnLocked(awake)
			t.mu.Unlock()
			fromSleep, failures = false, 0
		} else {
			t.sink.Restarted(t.ID, state, fresh, planLost, moveLost)
		}
		p = np
	}
}

// relaunch starts omp again on the last session the tab knew. omp resumes it
// as it starts, which closes a turn the end of the omp before cut short with
// each of its tool calls, for /retry to go on with: a switch leaves the calls
// out, and /retry then does nothing. A resume pauses a goal that was running,
// which is to go on by itself: only then omp switches to the session. A session
// without a file yet cannot be reopened, so omp starts a new one (fresh). On
// another machine the file cannot be looked at: omp opens a session without
// one as an empty session, which is a new one too. After ContinueIn omp always
// resumes, a goal paused as in a conversation reopened, and takes the session
// along. planLost and moveLost are as in Sink.
func (t *Tab) relaunch() (p *process, state json.RawMessage, fresh bool, planLost, moveLost string, err error) {
	// Now: the new omp reports a session and a mode of its own as it starts.
	t.mu.Lock()
	file, id, saved, plan, relocate := t.sessionFile, t.sessionID, t.saved, t.planning, t.relocate
	t.mu.Unlock()
	defer func() {
		if err != nil {
			t.mu.Lock()
			t.sessionFile, t.sessionID, t.saved, t.planning = file, id, saved, plan
			t.mu.Unlock()
		}
	}()
	fresh = file == ""
	if !fresh && t.Host == "" {
		_, statErr := os.Stat(file)
		fresh = statErr != nil
	}
	resume := ""
	if !fresh && t.Host == "" && (relocate || lastMode(file) != "goal") {
		resume = file
	}
	p, err = t.launch(t.ctx, resume, hostStart{})
	if err != nil {
		return nil, nil, false, "", "", err
	}
	if !fresh && resume == "" {
		data, err := t.callOn(t.ctx, p, "switch_session", map[string]any{"sessionPath": file})
		if err == nil {
			var r struct {
				Cancelled bool `json:"cancelled"`
			}
			if json.Unmarshal(data, &r) == nil && r.Cancelled {
				err = errors.New("omp cancelled reopening the session")
			}
		}
		if err != nil {
			p.stop()
			return nil, nil, false, "", "", fmt.Errorf("reopening %s: %w", file, err)
		}
	}
	if relocate && !fresh {
		moveLost = t.takeAlong(t.ctx, p)
	}
	state, planLost, err = t.takeOver(t.ctx, p, plan)
	if err != nil {
		p.stop()
		return nil, nil, false, "", "", err
	}
	if !fresh && t.Host != "" {
		var s struct {
			MessageCount *int `json:"messageCount"`
		}
		fresh = json.Unmarshal(state, &s) == nil && s.MessageCount != nil && *s.MessageCount == 0
	}
	t.mu.Lock()
	t.relocate = false
	t.mu.Unlock()
	return p, state, fresh, planLost, moveLost, nil
}

// stop gives up restarting after reason and reports the tab closed.
func (t *Tab) stop(reason string) {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.stopped = true
	t.mu.Unlock()
	t.rec.mark("stopped", map[string]any{"reason": reason})
	t.sink.Closed(t.ID, reason)
}

// pump relays p's frames to the sink until its stream ends. Nothing wakes it
// while no frame waits: a tab at rest costs nothing.
func (t *Tab) pump(p *process) {
	frames := p.client.Frames()
	var out outbox
	timer := time.NewTimer(0)
	defer timer.Stop()
	timer.Stop()
	add := func(frame omprpc.RpcServerFrame) {
		p.traces.frame(frame.Value)
		if cwd := movedTo(frame.Value); cwd != "" {
			t.follow(p, cwd)
		}
		out.add(frame, time.Now())
	}
	armed := len(p.early) > 0
	for _, frame := range p.early {
		add(frame)
	}
	p.early = nil
	if armed {
		timer.Reset(flushInterval)
	}
	send := func(batch []json.RawMessage) {
		if len(batch) == 0 {
			return
		}
		for _, b := range batch {
			t.rec.frame(b)
		}
		t.sink.Frames(t.ID, batch)
	}
	for {
		select {
		case frame, ok := <-frames:
			if !ok {
				send(out.takeAll())
				return
			}
			if p.divert(frame) {
				continue
			}
			add(frame)
			if !armed {
				armed = true
				timer.Reset(flushInterval)
			}
		case <-timer.C:
			send(out.take(time.Now()))
			if armed = !out.empty(); armed {
				timer.Reset(flushInterval)
			}
		}
	}
}

// lastMode is the mode a session was left in, "" for none recorded: "plan",
// "goal" while a goal runs. omp opening it may record another.
func lastMode(file string) string {
	b, err := os.ReadFile(file)
	if err != nil {
		return ""
	}
	// Inside a message the quotes are escaped.
	at := bytes.LastIndex(b, []byte(`"type":"mode_change"`))
	if at < 0 {
		return ""
	}
	line, _, _ := bytes.Cut(b[bytes.LastIndexByte(b[:at], '\n')+1:], []byte{'\n'})
	var e struct {
		Mode string `json:"mode"`
	}
	_ = json.Unmarshal(line, &e)
	return e.Mode
}

// close ends omp and its connection; the error says why omp survived it.
func (p *process) close() error {
	_ = p.client.Close()
	return p.child.wait()
}

// stop ends the process with everything it started and says how it ended:
// the exit status and the end of its stderr. Later calls return the same.
func (p *process) stop() string {
	p.stopOnce.Do(func() {
		closeErr := p.close()
		p.tree.close()
		var parts []string
		// Close waits for the process to be reaped unless it fails.
		if st := p.child.cmd.ProcessState; closeErr == nil && st != nil {
			parts = append(parts, "omp exited: "+st.String())
		} else {
			parts = append(parts, "omp exited")
		}
		if err := p.client.Err(); errors.Is(err, omprpc.ErrProtocol) {
			parts = append(parts, err.Error())
		}
		if tail := p.stderr.lastLines(20); tail != "" {
			parts = append(parts, errorFirst(tail))
		}
		p.ended = strings.Join(parts, "\n")
	})
	return p.ended
}

// sleep waits for d or until ctx ends; it reports whether d passed.
func sleep(ctx context.Context, d time.Duration) bool {
	if d <= 0 {
		return ctx.Err() == nil
	}
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return true
	case <-ctx.Done():
		return false
	}
}

// stderrTail keeps the last few KiB of omp's stderr for error reports.
type stderrTail struct {
	mu  sync.Mutex
	buf []byte
	// mark, when not "", is the line after which the output is omp's: what
	// came before it is dropped.
	mark string
	// tunnel, when not nil, reads ssh's messages about it, wherever they come.
	tunnel *tunnel
}

func (s *stderrTail) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.buf = append(s.buf, p...)
	if s.tunnel != nil {
		s.tunnel.look(s.buf)
	}
	if s.mark != "" {
		if i := bytes.Index(s.buf, []byte(s.mark+"\n")); i >= 0 {
			s.buf = append(s.buf[:0], s.buf[i+len(s.mark)+1:]...)
			s.mark = ""
		}
	}
	if len(s.buf) > 8192 {
		s.buf = s.buf[len(s.buf)-8192:]
	}
	return len(p), nil
}

// lastLines returns up to n of the last lines written, trimmed.
func (s *stderrTail) lastLines(n int) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	lines := strings.Split(strings.TrimSpace(string(s.buf)), "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}
