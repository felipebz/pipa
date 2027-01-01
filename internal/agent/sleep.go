package agent

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// ErrAsleep is returned to a call that only reads from the omp of a tab that
// sleeps: any other call wakes it.
var ErrAsleep = errors.New("the tab sleeps")

// rest is where a tab is between an omp of its and none.
type rest int

const (
	awake rest = iota
	// dozing: Sleep looks at whether it can, or ends omp. Calls wait.
	dozing
	// asleep: omp ended for Sleep, and none runs until a call or Wake.
	asleep
	// waking: omp starts again after that. Calls wait.
	waking
)

// fileStamp tells whether a file was written since.
type fileStamp struct {
	size int64
	mod  time.Time
}

func stampOf(file string) fileStamp {
	st, err := os.Stat(file)
	if err != nil {
		return fileStamp{}
	}
	return fileStamp{st.Size(), st.ModTime()}
}

// Sleep ends the omp of a tab nothing goes on in, to give its memory back; the
// next call, or Wake, starts one again on the session. This is where it is
// decided, whatever the caller saw: calls made meanwhile wait, and then go to
// the omp that stayed or wake the tab. It returns why the tab did not sleep,
// "" when it did. In doubt it does not.
func (t *Tab) Sleep(ctx context.Context) (why string, err error) {
	if err := t.lockSettled(ctx); err != nil {
		return "", err
	}
	p, err := t.liveLocked()
	switch {
	case err != nil:
	case t.Host != "":
		why = "on another machine"
	case t.moving != nil || t.relaunching || p.calls > 0:
		why = "a call is under way"
	}
	if err != nil || why != "" {
		t.mu.Unlock()
		return why, err
	}
	t.turnLocked(dozing)
	t.mu.Unlock()

	why, err = t.keepsAwake(ctx, p)
	t.mu.Lock()
	if why == "" && err == nil && (t.proc != p || t.closed) {
		why = "omp ended"
	}
	if why != "" || err != nil {
		if t.rest == dozing {
			t.turnLocked(awake)
		}
		t.mu.Unlock()
		return why, err
	}
	t.sleeping = true
	done := t.done
	t.mu.Unlock()
	// The supervisor sees the stream end, and leaves the tab asleep.
	_ = p.close()
	<-done
	return "", nil
}

// Wake starts the omp of a tab that sleeps, as Restart does but without a word
// of it to the sink unless the first try fails; then Woke. It does nothing to
// one that does not sleep.
func (t *Tab) Wake(ctx context.Context) error {
	if err := t.lockSettled(ctx); err != nil {
		return err
	}
	defer t.mu.Unlock()
	if t.closed {
		return ErrTabClosed
	}
	if t.rest == asleep {
		t.wakeLocked()
	}
	return nil
}

// Asleep reports whether no omp runs because the tab sleeps.
func (t *Tab) Asleep() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.rest == asleep
}

func (t *Tab) wakeLocked() {
	t.turnLocked(waking)
	t.done = make(chan struct{})
	t.rec.mark("waking", nil)
	go t.supervise(nil, t.done)
}

// turnLocked takes the tab to r. Those who wait for a turn to end (dozing,
// waking) go on when it does.
func (t *Tab) turnLocked(r rest) {
	t.rest = r
	if t.turn != nil {
		close(t.turn)
		t.turn = nil
	}
	if r == dozing || r == waking {
		t.turn = make(chan struct{})
	}
}

// lockSettled takes the lock once the tab neither falls asleep nor wakes; on an
// error it does not hold it.
func (t *Tab) lockSettled(ctx context.Context) error {
	t.mu.Lock()
	for t.turn != nil {
		turn := t.turn
		t.mu.Unlock()
		select {
		case <-turn:
		case <-ctx.Done():
			return ctx.Err()
		}
		t.mu.Lock()
	}
	return nil
}

// use returns the live process for a call, which keeps the tab from sleeping
// until done, or why it takes none. One that sleeps wakes first, if wakes.
func (t *Tab) use(ctx context.Context, wakes bool) (p *process, done func(), err error) {
	for {
		if err := t.lockSettled(ctx); err != nil {
			return nil, nil, err
		}
		p, err = t.liveLocked()
		if errors.Is(err, ErrAsleep) && wakes {
			t.wakeLocked()
			t.mu.Unlock()
			continue
		}
		if err == nil && t.moving == p {
			err = ErrMoving
		}
		if err == nil {
			p.calls++
		}
		t.mu.Unlock()
		if err != nil {
			return nil, nil, err
		}
		return p, func() {
			t.mu.Lock()
			p.calls--
			t.mu.Unlock()
		}, nil
	}
}

// keepsAwake says what p has that would be lost with it, or that is not known
// to be kept: "" when another omp on the session goes on as this one would.
func (t *Tab) keepsAwake(ctx context.Context, p *process) (string, error) {
	if why := p.traces.why(); why != "" {
		return why, nil
	}
	commands, busy, err := t.atWork(ctx, p)
	if err != nil {
		return "", err
	}
	if busy {
		return "at work", nil
	}
	if name := p.traces.command(commands); name != "" {
		return "/" + name + " was used", nil
	}
	// Last: what the calls before took the time to see may have changed.
	data, err := t.callOn(ctx, p, "get_state", nil)
	if err != nil {
		return "", err
	}
	var s struct {
		atRest
		Queued  int             `json:"queuedMessageCount"`
		Pending bool            `json:"hasPendingAsyncWork"`
		Loop    json.RawMessage `json:"loop"`
		Goal    *struct {
			Enabled bool `json:"enabled"`
		} `json:"goal"`
		Thinking *string  `json:"thinkingLevel"`
		Levels   []string `json:"thinkingLevels"`
		Advisors []struct {
			Name      string `json:"name"`
			Reviewing bool   `json:"reviewing"`
		} `json:"advisors"`
	}
	if err := json.Unmarshal(data, &s); err != nil {
		return "", err
	}
	t.mu.Lock()
	file, saved := t.sessionFile, t.saved
	t.mu.Unlock()
	switch {
	case s.busy(p) || s.Pending:
		return "at work", nil
	case s.Queued > 0:
		return "messages wait", nil
	case len(s.Loop) > 0 && string(s.Loop) != "null":
		return "a loop is on", nil
	case s.Goal != nil && s.Goal.Enabled:
		return "a goal is on", nil
	case len(s.Levels) > 0 && s.Thinking == nil:
		// After a change from a model that does not think: the session has no
		// level, and omp opens it with thinking off.
		return "the thinking level is not in the session", nil
	case !saved || stampOf(file).size == 0:
		return "the conversation has no file", nil
	}
	var reviewing []string
	for _, a := range s.Advisors {
		if a.Reviewing {
			reviewing = append(reviewing, a.Name)
		}
	}
	if p.traces.reviews(reviewing, time.Now()) {
		return "an advisor reviews", nil
	}
	return p.traces.why(), nil
}

// traces are what was done in a process that omp keeps in its memory only, and
// so would be gone, with nobody told, in another on the same session. What the
// agent hears of is not here: omp tells it that the variables of its eval are
// lost before the next reply.
type traces struct {
	mu sync.Mutex
	// shell: a command may have changed the shell the agent's next ones run in.
	shell bool
	// service: a named service or an MCP server may have been started.
	service bool
	// commands are the / commands sent, by name; their output alone, with an argument.
	commands map[string]bool
	// asked are the requests of extensions and tools that wait for the user.
	asked map[string]bool
	// btw is the side question running.
	btw string
	// first is what extensions had on screen before the agent first ran, which
	// they put there again as omp starts, and late what differs from it since.
	first, late map[string]string
	ran         bool
	// running: between an AgentStartEvent and its end. unheard: a /tan ended
	// during a reply, and omp keeps what it has to tell the agent of it until
	// the next message.
	running, unheard bool
	// reviewed is when Sleep first found the review that each advisor is at, by
	// its name.
	reviewed map[string]time.Time
}

// reviewWait is how long the review of an advisor keeps a tab from sleeping, from
// when Sleep first finds it: one that takes longer is taken for stuck.
const reviewWait = 15 * time.Minute

// reviews says whether the tab waits for the advisors that review, given their
// names: a review goes with omp, as what it found is in no file before it ends.
func (l *traces) reviews(advisors []string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	found := make(map[string]time.Time, len(advisors))
	wait := false
	for _, name := range advisors {
		since, ok := l.reviewed[name]
		if !ok {
			since = now
		}
		found[name] = since
		wait = wait || now.Sub(since) < reviewWait
	}
	l.reviewed = found
	return wait
}

// why says which trace keeps the tab awake, "" for none. The commands are left to command.
func (l *traces) why() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	switch {
	case l.shell:
		return "the agent's shell may have changed"
	case l.service:
		return "a service or an MCP server may run"
	case len(l.asked) > 0:
		return "a request waits"
	case l.btw != "":
		return "a side question runs"
	case len(l.late) > 0:
		return "an extension shows something new"
	case l.unheard:
		return "the agent has yet to hear of a /tan"
	}
	return ""
}

// kept are omp's commands after which another omp on the session is as this one:
// they only show something, or what they change is in the session or in a file.
var kept = strings.Fields(`plan goal guided-goal loop model switch fast ultrafast slow text-tools extended-context sampling effort
	export dump share todo jobs usage changelog tools context mcp commit compact handoff shake retry reload fresh memory rename pin unpin
	move wt tan add-dir remove-dir dirs marketplace plugins ssh forget-approvals`)

// commandName is what a text for the agent has as the name of a / command, and
// not as a path or a remark.
var commandName = regexp.MustCompile(`^/([A-Za-z][\w:.-]*)(?:\s+(\S+)|$)`)

// command returns a command that was sent and is not known to leave nothing in
// omp's memory, given the ones omp offers; "" for none. One made of a prompt
// (a skill, a file) is a message as any other.
func (l *traces) command(offered []slashCommand) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	for name := range l.commands {
		i := slices.IndexFunc(offered, func(c slashCommand) bool { return c.Name == name || slices.Contains(c.Aliases, name) })
		if i < 0 {
			return name
		}
		switch c := offered[i]; c.Source {
		case "builtin":
			if !slices.Contains(kept, c.Name) {
				return name
			}
		case "extension":
			return name
		}
	}
	return ""
}

// sent takes in a command given to omp.
func (l *traces) sent(command string, params any) {
	m, _ := params.(map[string]any)
	switch command {
	case "bash":
		// The user's own: it runs in the agent's shell.
		text, _ := m["command"].(string)
		l.ranShell(text, true)
	case "prompt":
		text, _ := m["message"].(string)
		found := commandName.FindStringSubmatch(strings.TrimSpace(text))
		if found == nil || found[1] == "advisor" && found[2] == "status" {
			return
		}
		l.mu.Lock()
		if l.commands == nil {
			l.commands = map[string]bool{}
		}
		l.commands[found[1]] = true
		l.mu.Unlock()
	}
}

// frame takes in what p said.
func (l *traces) frame(frame omprpc.RpcServerFrameVariant) {
	switch f := frame.(type) {
	case omprpc.ToolExecutionStartEvent:
		l.tool(f, true)
	case omprpc.SubagentEvent:
		// A subagent has a shell of its own; its services are omp's.
		if start, ok := f.Payload.Event.Value.(omprpc.ToolExecutionStartEvent); ok {
			l.tool(start, false)
		}
	case omprpc.AgentStartEvent:
		l.mu.Lock()
		l.ran, l.running = true, true
		l.reviewed = nil
		l.mu.Unlock()
	case omprpc.UnknownNotification:
		// The review found before is over, or another one began: its time is its own.
		var of struct {
			Name string `json:"name"`
		}
		if f.Type == advisorReviewing && json.Unmarshal(f.Raw, &of) == nil {
			l.mu.Lock()
			delete(l.reviewed, of.Name)
			l.mu.Unlock()
		}
	case omprpc.AgentEndEvent:
		l.mu.Lock()
		l.running = false
		l.mu.Unlock()
	case omprpc.MessageStartEvent:
		if m, ok := f.Message.Value.(omprpc.CustomMessage); ok && m.CustomType == "tan-result" {
			// The one the user sees comes as the reply ends, before the agent's.
			l.mu.Lock()
			l.unheard = m.Display && (l.running || l.unheard)
			l.mu.Unlock()
		}
	case omprpc.BtwRecordEvent:
		status := f.Record.Status
		if n := len(f.Record.FollowUps); n > 0 {
			status = f.Record.FollowUps[n-1].Status
		}
		l.mu.Lock()
		if status == "running" {
			l.btw = f.Record.ID
		} else if l.btw == f.Record.ID {
			l.btw = ""
		}
		l.mu.Unlock()
	case omprpc.ExtensionUiRequest:
		l.ui(f.Value)
	}
}

func (l *traces) tool(start omprpc.ToolExecutionStartEvent, main bool) {
	var a struct{ Command, Name, Code string }
	_ = json.Unmarshal(start.Args, &a)
	switch start.ToolName {
	case "bash":
		l.ranShell(a.Command, main)
		if a.Name == "" {
			return
		}
	case "eval":
		// Its tool.bash is the agent's bash, and no frame tells what it ran.
		if !strings.Contains(a.Code, "tool.bash") && !ownCommand.MatchString(a.Code) {
			return
		}
	default:
		return
	}
	l.mu.Lock()
	l.service = true
	l.mu.Unlock()
}

// ranShell takes in a shell command; session: it ran in the agent's shell.
func (l *traces) ranShell(command string, session bool) {
	shell, own := session && changesShell(command), ownCommand.MatchString(command)
	l.mu.Lock()
	defer l.mu.Unlock()
	l.shell, l.service = l.shell || shell, l.service || own
}

func (l *traces) ui(request omprpc.ExtensionUiRequestVariant) {
	l.mu.Lock()
	defer l.mu.Unlock()
	show := func(key string, value any) {
		b, _ := json.Marshal(value)
		text := string(b)
		if text == `""` || text == "null" || text == "[]" {
			text = ""
		}
		if l.first == nil {
			l.first, l.late = map[string]string{}, map[string]string{}
		}
		switch {
		case !l.ran:
			l.first[key] = text
		case l.first[key] == text:
			delete(l.late, key)
		default:
			l.late[key] = text
		}
	}
	switch r := request.(type) {
	case omprpc.SetStatusUiRequest:
		show("status "+r.StatusKey, r.StatusText)
	case omprpc.SetWidgetUiRequest:
		show("widget "+r.WidgetKey, r.WidgetLines)
	case omprpc.SetTitleUiRequest:
		show("title", strings.TrimSpace(r.Title))
	case omprpc.CancelUiRequest:
		delete(l.asked, r.TargetID)
	case omprpc.NotifyUiRequest, omprpc.SetEditorTextUiRequest, omprpc.OpenUrlUiRequest:
	default:
		var id struct{ ID string }
		if b, err := json.Marshal(request); err == nil && json.Unmarshal(b, &id) == nil && id.ID != "" {
			if l.asked == nil {
				l.asked = map[string]bool{}
			}
			l.asked[id.ID] = true
		}
	}
}

// answered takes in the user's answer to a request.
func (l *traces) answered(id string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.asked, id)
}
