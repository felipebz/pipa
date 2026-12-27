package agent

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/askpass"
	"github.com/felipebz/pipa/internal/sysenv"
)

// What ssh asks for.
const (
	AskKey        = "key"        // whether to trust a host whose key is not known
	AskPassphrase = "passphrase" // of a private key
	AskPassword   = "password"   // of the user on the host
	AskConfirm    = "confirm"    // another yes or no: the agent using a key
	AskNotice     = "notice"     // nothing: a security key waits for a touch
	AskSecret     = "secret"     // anything else, as a code; it may be secret
)

// SSHQuestion is a question of the ssh of a tab being started.
type SSHQuestion struct {
	Kind string
	// Text is ssh's own.
	Text string
	// Again: it was answered already, and ssh did not take the answer.
	Again bool
}

func askKind(q askpass.Question) string {
	text := strings.ToLower(q.Prompt)
	switch {
	case q.Hint == "none":
		return AskNotice
	case strings.Contains(text, "continue connecting"):
		return AskKey
	case q.Hint == "confirm":
		return AskConfirm
	case strings.HasPrefix(text, "enter passphrase"):
		return AskPassphrase
	case strings.HasSuffix(strings.TrimSpace(text), "password:"):
		return AskPassword
	}
	return AskSecret
}

// startClock ends a start on a host that takes too long. The time the user
// takes to answer does not count.
type startClock struct {
	mu      sync.Mutex
	timer   *time.Timer
	waiting int
}

func (c *startClock) pause() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.waiting++
	c.timer.Stop()
}

func (c *startClock) resume() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.waiting--; c.waiting == 0 {
		c.timer.Reset(startTimeout)
	}
}

// sshSession is what the start of an ssh needs beside it: its context, which
// ends when it takes too long or the user leaves a question unanswered, and
// its askpass. clock is to stop while the user is asked for something else.
func sshSession(ctx context.Context, ask func(context.Context, SSHQuestion) (string, bool)) (_ context.Context, clock *startClock, env []string, end func(), err error) {
	ctx, cancel := context.WithCancelCause(ctx)
	clock = &startClock{timer: time.AfterFunc(startTimeout, func() { cancel(context.DeadlineExceeded) })}
	end = func() {
		clock.timer.Stop()
		cancel(nil)
	}
	if ask == nil {
		return ctx, clock, nil, end, nil
	}
	program, err := os.Executable()
	if err != nil {
		end()
		return nil, nil, nil, nil, err
	}
	if sysenv.AppImage() {
		// ssh gets none of the AppImage's paths: its launcher sets them again.
		program = filepath.Join(os.Getenv("APPDIR"), "AppRun")
	}
	var mu sync.Mutex
	asked := map[string]bool{}
	server, err := askpass.Listen(program, func(qctx context.Context, q askpass.Question) (string, bool) {
		clock.pause()
		defer clock.resume()
		mu.Lock()
		again := asked[q.Prompt]
		asked[q.Prompt] = true
		mu.Unlock()
		kind := askKind(q)
		answer, ok := ask(qctx, SSHQuestion{Kind: kind, Text: q.Prompt, Again: again})
		if !ok && qctx.Err() == nil {
			// Else ssh goes on to the next way in, and asks again.
			cancel(context.Canceled)
		}
		return answer, ok
	})
	if err != nil {
		end()
		return nil, nil, nil, nil, err
	}
	stop := end
	return ctx, clock, server.Env, func() {
		stop()
		server.Close()
	}, nil
}
