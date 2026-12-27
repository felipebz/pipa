package agent

import (
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"sync"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"
)

// stopGrace bounds each step of a child's teardown: its exit after SIGTERM
// (on Windows, after its stdin closes), after SIGKILL, its group's end after that, and the end of its stdout.
const stopGrace = time.Second

// child is an omp process and its connection. It is run and ended as
// omprpc.Start does it, which cannot be used: it leaves no place for the
// relay between omp's stdout and the SDK.
type child struct {
	cmd    *exec.Cmd
	stdin  *os.File
	stdout *os.File
	out    *relay
	// exited closes once the process is reaped.
	exited chan struct{}
	// remote: the child is an ssh, and omp ends on its host by itself once its
	// input closes; hurry, closed, cuts that short.
	remote    bool
	hurry     chan struct{}
	hurryOnce sync.Once
	// forced: the ssh was ended before it said that omp had. For after wait.
	forced bool

	stopOnce sync.Once
	// stopped closes once the teardown is over; err is then why the process survived it, if it did.
	stopped chan struct{}
	err     error
}

// connect runs cmd and waits until it is ready. On an error nothing of it is
// left. Closing the client ends the process, as closeChild does. hello is what
// comes before omp's output on a host, nil for an omp here.
func connect(ctx context.Context, cmd *exec.Cmd, hello *greeting) (*child, *omprpc.Client, error) {
	c, err := startChild(cmd, hello)
	if err != nil {
		return nil, nil, err
	}
	// A start given up waits for nobody.
	defer context.AfterFunc(ctx, c.now)()
	client, err := omprpc.NewClient(ctx, c.out, c)
	if err != nil {
		return nil, nil, errors.Join(err, c.wait())
	}
	return c, client, nil
}

// startChild runs cmd between two pipes and reaps it in the background. The
// pipes are plain files: reaping never closes stdout under the relay.
func startChild(cmd *exec.Cmd, hello *greeting) (*child, error) {
	stdinR, stdinW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	stdoutR, stdoutW, err := stdoutPair()
	if err != nil {
		_ = stdinR.Close()
		_ = stdinW.Close()
		return nil, err
	}
	cmd.Stdin, cmd.Stdout = stdinR, stdoutW
	if hello == nil {
		ownGroup(cmd)
	} else {
		ownSession(cmd)
	}
	// Bounds Wait when a descendant keeps the stderr pipe open.
	cmd.WaitDelay = stopGrace
	err = cmd.Start()
	_ = stdinR.Close()
	_ = stdoutW.Close()
	if err != nil {
		_ = stdinW.Close()
		_ = stdoutR.Close()
		return nil, err
	}
	var out io.Reader = stdoutR
	if hello != nil {
		hello.src, hello.in = out, stdinW
		out = hello
	}
	c := &child{cmd: cmd, stdin: stdinW, stdout: stdoutR, out: newRelay(out), exited: make(chan struct{}), stopped: make(chan struct{}), remote: hello != nil, hurry: make(chan struct{})}
	go func() {
		_ = cmd.Wait()
		close(c.exited)
		if hello != nil && hello.choosing != nil {
			close(hello.choosing.gone)
		}
	}()
	return c, nil
}

// Write and Close are the SDK's end of the child's stdin.
func (c *child) Write(p []byte) (int, error) { return c.stdin.Write(p) }

// Close closes the child's stdin and starts ending the child: the client
// closes it first, then waits for the end of the output.
func (c *child) Close() error {
	c.stopOnce.Do(func() {
		_ = c.stdin.Close()
		go func() {
			defer close(c.stopped)
			if c.remote {
				select {
				case <-c.exited:
				case <-c.hurry:
				case <-time.After(hostGrace):
				}
				c.forced = !c.exitedWithin(0)
			}
			c.err = c.terminate()
			// What it had written goes to the SDK still, for as long.
			select {
			case <-c.out.drained:
			case <-time.After(stopGrace):
			}
			_ = c.stdout.Close()
			c.out.abandon()
		}()
	})
	return nil
}

// now has the child's end not wait for its host.
func (c *child) now() { c.hurryOnce.Do(func() { close(c.hurry) }) }

// wait returns once the child ended, with why it did not, if it did not. It
// is for after Close.
func (c *child) wait() error {
	<-c.stopped
	return c.err
}

func (c *child) exitedWithin(d time.Duration) bool {
	select {
	case <-c.exited:
	case <-time.After(d):
	}
	// Both may be so by now: the end counts.
	select {
	case <-c.exited:
		return true
	default:
		return false
	}
}
