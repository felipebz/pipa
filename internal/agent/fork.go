package agent

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// Fork is what copying a tab's conversation left.
type Fork struct {
	// File is the session file of the copy, "" when omp made none.
	File string `json:"file"`
	// PlanLost and CopyPlanLost say why plan mode, on before, is off in the
	// tab's conversation and in the copy: "" when it is on, or was not.
	PlanLost     string `json:"planLost"`
	CopyPlanLost string `json:"copyPlanLost"`
	// Problem is why the tab is not where it was in its conversation: omp is
	// starting again, or it stays on another branch.
	Problem string `json:"problem"`
}

// Fork copies the conversation up to entry into a new session file, for
// another tab. omp moves itself onto the copy, and leaves plan mode as it
// opens either: this turns it on again in the copy, where its file then says
// so, and in the tab's own, which it goes back to, at leaf. Until then the tab
// takes no calls (ErrMoving), and for a restart it is still on its own session
// and in its own mode. An error means that there is no copy.
func (t *Tab) Fork(ctx context.Context, entry, leaf string) (Fork, error) {
	p, done, err := t.use(ctx, true)
	if err != nil {
		return Fork{}, err
	}
	defer done()
	t.mu.Lock()
	if t.moving != nil {
		t.mu.Unlock()
		return Fork{}, ErrMoving
	}
	t.moving = p
	t.mu.Unlock()
	defer func() {
		t.mu.Lock()
		t.moving = nil
		t.mu.Unlock()
	}()

	before, err := t.session(ctx, p)
	if err != nil {
		return Fork{}, err
	}
	t.keep(p, before)
	err = t.move(ctx, p, "fork", map[string]any{"entryId": entry})
	now, stateErr := t.session(ctx, p)
	if err != nil || stateErr != nil || now.File == before.File {
		// Refused, it changed nothing. Cut short, it may still be under way.
		if stateErr != nil || now.File != before.File || now.Planning != before.Planning || errors.Is(err, context.DeadlineExceeded) {
			t.replace(p)
		}
		if errors.Is(err, errCancelled) {
			err = nil
		}
		return Fork{}, cmp.Or(err, stateErr)
	}

	f := Fork{File: now.File}
	if before.Planning {
		f.CopyPlanLost = t.planOn(ctx, p)
	}
	if err := t.move(ctx, p, "switch_session", map[string]any{"sessionPath": before.File}); err != nil {
		f.Problem = err.Error()
		t.replace(p)
		return f, nil
	}
	// Reopened, the session is on its newest entry, maybe of another branch.
	elsewhere := leaf != "" && !t.at(ctx, p, leaf)
	if before.Planning {
		// Here, where omp recorded that it is off: on the branch the tab was on nothing says so.
		f.PlanLost = t.planOn(ctx, p)
	}
	if elsewhere {
		if err := t.move(ctx, p, "navigate_tree", map[string]any{"entryId": leaf}); err != nil {
			f.Problem = err.Error()
		}
	}
	after, err := t.session(ctx, p)
	if err != nil {
		// The next omp turns plan mode on, or says itself that it could not.
		f.Problem, f.PlanLost = err.Error(), ""
		t.replace(p)
		return f, nil
	}
	t.keep(p, after)
	return f, nil
}

var errCancelled = errors.New("an extension of omp cancelled it")

// move sends a command that moves omp in its sessions, which an extension may cancel.
func (t *Tab) move(ctx context.Context, p *process, command string, params map[string]any) error {
	data, err := t.callOn(ctx, p, command, params)
	if err != nil {
		return err
	}
	var r struct {
		Cancelled bool `json:"cancelled"`
	}
	if json.Unmarshal(data, &r) == nil && r.Cancelled {
		return errCancelled
	}
	return nil
}

// at reports whether p, on a session it just opened, is where leaf is in the
// conversation: nothing but omp's own records came after it.
func (t *Tab) at(ctx context.Context, p *process, leaf string) bool {
	data, err := t.callOn(ctx, p, "get_entries", map[string]any{"since": leaf})
	if err != nil {
		return false
	}
	var r struct {
		LeafID  string `json:"leafId"`
		Entries []struct {
			ID       string `json:"id"`
			ParentID string `json:"parentId"`
			Type     string `json:"type"`
		} `json:"entries"`
	}
	if json.Unmarshal(data, &r) != nil {
		return false
	}
	at := r.LeafID
	for i := len(r.Entries) - 1; i >= 0 && at != leaf; i-- {
		if e := r.Entries[i]; e.ID == at && (e.Type == "mode_change" || e.Type == "custom") {
			at = e.ParentID
		}
	}
	return at == leaf
}

// planOn turns plan mode on in the session p is on, with what omp says of it
// kept out of the conversation, and returns why it is not on.
func (t *Tab) planOn(ctx context.Context, p *process) string {
	said := ""
	if words, err := t.tell(ctx, p, "/plan on", func(string) bool { return true }); err != nil {
		said = err.Error()
	} else if len(words) > 0 {
		said = words[0]
	}
	switch s, err := t.session(ctx, p); {
	case err != nil:
		return err.Error()
	case s.Planning:
		return ""
	}
	return cmp.Or(said, noReason)
}

// replace has the supervisor start another omp in the place of p, on the
// session and in the mode the tab last had.
func (t *Tab) replace(p *process) {
	t.mu.Lock()
	live := t.proc == p && !t.closed
	if live {
		t.relaunching = true
	}
	t.mu.Unlock()
	if live {
		_ = p.close()
	}
}

// tell gives p, whose frames pump relays, a command of pipa's own, and returns
// what omp said of it, which is kept out of the conversation. done tells the
// output after which nothing more comes; without one, what comes in a while is all.
func (t *Tab) tell(ctx context.Context, p *process, command string, done func(string) bool) ([]string, error) {
	output := make(chan string, 16)
	p.output.Store(&output)
	defer p.output.Store(nil)
	if _, err := t.callOn(ctx, p, "prompt", map[string]any{"message": command}); err != nil {
		return nil, err
	}
	var said []string
	wait := time.NewTimer(planOutputWait)
	defer wait.Stop()
	for {
		select {
		case text := <-output:
			said = append(said, text)
			if done(text) {
				return said, nil
			}
			wait.Reset(moreOutputWait)
		case <-wait.C:
			return said, nil
		case <-ctx.Done():
			return said, ctx.Err()
		}
	}
}

// divert hands the output of a command pipa gave omp on its own to tell,
// which waits for it; false for any other frame.
func (p *process) divert(frame omprpc.RpcServerFrame) bool {
	output := p.output.Load()
	if output == nil {
		return false
	}
	out, ok := frame.Value.(omprpc.CommandOutputEvent)
	if ok {
		select {
		case *output <- out.Text:
		default:
		}
	}
	return ok
}
