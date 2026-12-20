package agent

import (
	"context"
	"fmt"
	"io"
	"os"
	"sync"
	"unicode/utf8"

	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/felipebz/pipa/internal/winexec"
)

// Login is `omp login` run with its input and output in pipes: pipa shows what
// it prints and passes on what the user types, without reading either. It is
// for a profile with no model to use yet, where omp ends before it can serve
// the RPC that Accounts logs in over.
type Login struct {
	kill  func()
	stdin io.WriteCloser
	tree  *processTree
	done  chan struct{}

	mu       sync.Mutex
	stopped  bool
	writeErr error
}

// StartLogin runs omp's own login command with opts' binary and profile (an
// OMP_PROFILE in the environment, as Accounts sets it), and its environment.
// output gets what omp writes, in the order it arrives; exited is called
// once, after the last of it, with the exit status (-1 when pipa ended it, or
// omp could not be waited for).
func StartLogin(opts Options, output func(text string), exited func(code int)) (*Login, error) {
	exe := opts.Executable
	if exe == "" {
		exe = "omp"
	}
	profile, fromArgs := ProfileArg(opts.ExtraArgs)
	env := opts.Env
	if !fromArgs {
		profile = opts.Profile
	}
	env = append(env[:len(env):len(env)], "OMP_PROFILE="+profile)
	cmd, err := winexec.Command(context.Background(), exe, "login")
	if err != nil {
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	cmd.Dir = os.TempDir()
	cmd.Env = append(sysenv.Environ(), env...)
	HideConsole(cmd)
	group(cmd)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, err
	}
	tree, err := newProcessTree()
	if err != nil {
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	if err := cmd.Start(); err != nil {
		tree.close()
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	if err := tree.add(cmd.Process); err != nil {
		killGroup(cmd)
		_ = cmd.Wait()
		tree.close()
		return nil, fmt.Errorf("omp failed to start: %w", err)
	}
	l := &Login{kill: func() { killGroup(cmd) }, stdin: stdin, tree: tree, done: make(chan struct{})}

	var out sync.Mutex
	emit := func(s string) {
		out.Lock()
		defer out.Unlock()
		output(s)
	}
	var readers sync.WaitGroup
	for _, r := range []io.Reader{stdout, stderr} {
		readers.Add(1)
		go func(r io.Reader) {
			defer readers.Done()
			pump(r, emit)
		}(r)
	}
	go func() {
		defer close(l.done)
		// The pipes are read to their end before Wait closes them.
		readers.Wait()
		_ = cmd.Wait()
		tree.close()
		l.mu.Lock()
		stopped := l.stopped
		l.mu.Unlock()
		code := -1
		if !stopped && cmd.ProcessState != nil {
			code = cmd.ProcessState.ExitCode()
		}
		exited(code)
	}()
	return l, nil
}

// pump passes on what r gives, as text: a character cut by a read waits for
// the rest of it.
func pump(r io.Reader, emit func(string)) {
	buf := make([]byte, 4096)
	var held []byte
	for {
		n, err := r.Read(buf)
		if n > 0 {
			held = append(held, buf[:n]...)
			cut := len(held)
			// Up to 3 bytes of an unfinished character stay for the next read.
			for i := 1; i <= utf8.UTFMax-1 && i <= len(held); i++ {
				if utf8.RuneStart(held[len(held)-i]) {
					if !utf8.FullRune(held[len(held)-i:]) {
						cut = len(held) - i
					}
					break
				}
			}
			if cut > 0 {
				emit(string(held[:cut]))
			}
			held = append(held[:0], held[cut:]...)
		}
		if err != nil {
			if len(held) > 0 {
				emit(string(held))
			}
			return
		}
	}
}

// Send passes a line to omp's stdin: text and a newline.
func (l *Login) Send(text string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.stopped {
		return fmt.Errorf("the login is over")
	}
	select {
	case <-l.done:
		return fmt.Errorf("the login is over")
	default:
	}
	_, err := io.WriteString(l.stdin, text+"\n")
	return err
}

// Stop ends omp with everything it started, and waits for it to be gone.
func (l *Login) Stop() {
	l.mu.Lock()
	l.stopped = true
	l.mu.Unlock()
	_ = l.stdin.Close()
	l.kill()
	l.tree.close()
	<-l.done
}
