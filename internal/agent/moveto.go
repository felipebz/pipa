package agent

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"os"
	"regexp"
	"strings"
)

// MoveTo has the running omp take the conversation to dir, with its /move, and
// returns once the tab is there, with what omp warned of. On an error the
// conversation is where it was, or not known to have moved.
func (t *Tab) MoveTo(ctx context.Context, dir string) (warnings []string, err error) {
	p, done, err := t.use(ctx, true)
	if err != nil {
		return nil, err
	}
	defer done()
	before, err := t.session(ctx, p)
	if err != nil {
		return nil, err
	}
	said, err := t.tell(ctx, p, "/move "+dir, func(text string) bool { return strings.HasPrefix(text, "Moved to ") })
	if err != nil {
		return nil, err
	}
	to := ""
	if n := len(said); n > 0 {
		if rest, ok := strings.CutPrefix(said[n-1], "Moved to "); ok {
			to, said = strings.TrimSuffix(strings.TrimSpace(rest), "."), said[:n-1]
		}
	}
	// The session-move came before that output, and follow took it. A conversation
	// without messages gets none: that omp says it went where it was told to, and
	// has the same session in a new file, is what tells.
	if to != "" && !sameFolder(t.Cwd(), dir) && sameFolder(to, dir) {
		after, err := t.session(ctx, p)
		if err != nil {
			return nil, err
		}
		if after.ID == before.ID && after.File != before.File {
			t.follow(p, to)
		}
	}
	if !sameFolder(t.Cwd(), dir) {
		return nil, errors.New(cmp.Or(strings.Join(said, "\n"), noReason))
	}
	return said, nil
}

func sameFolder(a, b string) bool {
	sa, err := os.Stat(a)
	if err != nil {
		return false
	}
	sb, err := os.Stat(b)
	return err == nil && os.SameFile(sa, sb)
}

var jobsRunning = regexp.MustCompile(`(?m)^Running: [1-9]`)

// AtWork reports whether anything goes on in the tab: a reply, a compaction,
// queued messages, subagents, a shell command of the user's or background jobs.
func (t *Tab) AtWork(ctx context.Context) (bool, error) {
	p, done, err := t.use(ctx, true)
	if err != nil {
		return false, err
	}
	defer done()
	_, busy, err := t.atWork(ctx, p)
	return busy, err
}

// atRest is what a get_state says of whether anything goes on.
type atRest struct {
	Streaming  bool  `json:"isStreaming"`
	Compacting bool  `json:"isCompacting"`
	Settled    *bool `json:"isSettled"`
}

func (s atRest) busy(p *process) bool {
	return s.Streaming || s.Compacting || s.Settled != nil && !*s.Settled || p.shells.Load() > 0
}

type slashCommand struct {
	Name    string   `json:"name"`
	Aliases []string `json:"aliases"`
	Source  string   `json:"source"`
}

// atWork is AtWork, and the / commands of omp when nothing does.
func (t *Tab) atWork(ctx context.Context, p *process) (commands []slashCommand, busy bool, err error) {
	data, err := t.callOn(ctx, p, "get_state", nil)
	if err != nil {
		return nil, false, err
	}
	var s atRest
	if err := json.Unmarshal(data, &s); err != nil {
		return nil, false, err
	}
	if s.busy(p) {
		return nil, true, nil
	}
	// The state leaves out the jobs that do not hold the agent, a command's &. An
	// omp without /jobs would take it as a prompt.
	data, err = t.callOn(ctx, p, "get_available_commands", nil)
	if err != nil {
		return nil, false, err
	}
	var c struct {
		Commands []slashCommand `json:"commands"`
	}
	_ = json.Unmarshal(data, &c)
	for _, cmd := range c.Commands {
		if cmd.Name != "jobs" || cmd.Source != "builtin" {
			continue
		}
		said, err := t.tell(ctx, p, "/jobs", func(string) bool { return true })
		return c.Commands, err == nil && len(said) > 0 && jobsRunning.MatchString(said[0]), err
	}
	return c.Commands, false, nil
}
