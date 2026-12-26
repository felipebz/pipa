package gateway

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/winexec"
)

// server is one of omp's two servers, which may run in several processes, one
// after the other.
type server struct {
	name string
	exe  string
	dir  string
	env  []string
	// args are the command's, but for the address.
	args []string
	// ready tells, from a line of its output, that it is up.
	ready func(line string) bool
	// port is the one it got at its first start, and keeps.
	port int

	mu      sync.Mutex
	proc    *proc
	stopped bool
}

// proc is a process of a server.
type proc struct {
	cmd *exec.Cmd
	// exited closes once it is reaped; err is then how it ended.
	exited chan struct{}
	err    error
	stderr *tail
}

func (s *server) current() *proc {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.proc
}

// start runs the server and waits until it is up. On an error it is not running.
func (s *server) start(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, startTimeout)
	defer cancel()
	cmd, err := winexec.Command(context.Background(), s.exe, append(s.args[:len(s.args):len(s.args)], fmt.Sprintf("--bind=127.0.0.1:%d", s.port))...)
	if err != nil {
		return err
	}
	cmd.Env, cmd.Dir = s.env, s.dir
	up := make(chan int, 1)
	p := &proc{cmd: cmd, exited: make(chan struct{}), stderr: &tail{}}
	cmd.Stdout, cmd.Stderr = &watcher{ready: s.ready, up: up}, p.stderr
	// Bounds Wait when something it started keeps its output open.
	cmd.WaitDelay = time.Second

	s.mu.Lock()
	if s.stopped {
		s.mu.Unlock()
		return errors.New(s.name + " is stopped")
	}
	if err := run(cmd, func() {
		p.err = cmd.Wait()
		close(p.exited)
	}); err != nil {
		s.mu.Unlock()
		return err
	}
	s.proc = p
	s.mu.Unlock()

	select {
	case port := <-up:
		if s.port == 0 {
			s.port = port
		}
		return nil
	case <-p.exited:
		return errors.New(p.how(s.name))
	case <-ctx.Done():
		p.end(gatewayGrace)
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return fmt.Errorf("%s took too long to start", s.name)
		}
		return ctx.Err()
	}
}

// watcher takes a server's output and says its port once it is up. Nothing of
// the output is kept: it names accounts.
type watcher struct {
	ready func(line string) bool
	up    chan<- int
	line  []byte
	port  int
	told  bool
}

func (w *watcher) Write(b []byte) (int, error) {
	n := len(b)
	for !w.told {
		i := bytes.IndexByte(b, '\n')
		if i < 0 {
			w.line = append(w.line, b...)
			break
		}
		line := string(append(w.line, b[:i]...))
		w.line, b = nil, b[i+1:]
		if m := urlRe.FindStringSubmatch(line); m != nil && w.port == 0 {
			w.port, _ = strconv.Atoi(m[1])
		}
		if w.ready(strings.TrimSpace(line)) && w.port != 0 {
			w.told = true
			w.up <- w.port
		}
	}
	return n, nil
}

// stop ends the server for good, by SIGTERM, and by force only after grace.
func (s *server) stop(grace time.Duration) {
	s.mu.Lock()
	s.stopped = true
	p := s.proc
	s.mu.Unlock()
	if p != nil {
		p.end(grace)
	}
}

func (p *proc) end(grace time.Duration) {
	terminate(p.cmd.Process)
	select {
	case <-p.exited:
	case <-time.After(grace):
		_ = p.cmd.Process.Kill()
		<-p.exited
	}
}

// how says how an ended process did, with the last of its errors.
func (p *proc) how(name string) string {
	s := "omp " + name + " ended"
	if p.err != nil {
		s += ": " + p.err.Error()
	}
	if t := p.stderr.String(); t != "" {
		s += "\n" + t
	}
	return s
}

// tail keeps the end of what is written to it.
type tail struct {
	mu  sync.Mutex
	buf []byte
}

func (t *tail) Write(b []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, b...)
	if n := len(t.buf) - 2048; n > 0 {
		t.buf = t.buf[n:]
	}
	return len(b), nil
}

func (t *tail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.TrimSpace(string(t.buf))
}
