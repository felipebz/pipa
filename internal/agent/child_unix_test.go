//go:build unix

package agent

import (
	"bytes"
	"errors"
	"io"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
)

// runChild runs a script as a child and reads its output to the end in the
// background, as the SDK does. first waits for the output's first line.
func runChild(t *testing.T, script string) (c *child, first func() string, all chan []byte) {
	t.Helper()
	c, err := startChild(exec.Command("sh", "-c", script), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close(); _ = c.wait() })
	line, all := make(chan string, 1), make(chan []byte, 1)
	go func() {
		var out bytes.Buffer
		buf, told := make([]byte, 4096), false
		for {
			n, err := c.out.Read(buf)
			out.Write(buf[:n])
			if !told {
				if l, _, ok := strings.Cut(out.String(), "\n"); ok {
					told = true
					line <- l
				}
			}
			if err != nil {
				all <- out.Bytes()
				return
			}
		}
	}()
	return c, func() string {
		t.Helper()
		select {
		case l := <-line:
			return l
		case <-time.After(5 * time.Second):
			t.Fatal("the child wrote nothing")
			return ""
		}
	}, all
}

func alive(t *testing.T, pid string) bool {
	t.Helper()
	n, err := strconv.Atoi(pid)
	if err != nil {
		t.Fatal(err)
	}
	return !errors.Is(syscall.Kill(n, 0), syscall.ESRCH)
}

func closeIn(t *testing.T, c *child, most time.Duration) {
	t.Helper()
	start := time.Now()
	_ = c.Close()
	if err := c.wait(); err != nil {
		t.Fatal(err)
	}
	if d := time.Since(start); d > most {
		t.Errorf("took %v to end", d)
	}
}

func TestChildEndsWithWhatItStarted(t *testing.T) {
	c, first, _ := runChild(t, `sleep 60 & echo $!; wait`)
	pid := first()
	closeIn(t, c, stopGrace)
	if alive(t, pid) {
		t.Error("the command it started is still running")
	}
}

func TestChildThatIgnoresSIGTERMIsKilled(t *testing.T) {
	c, first, _ := runChild(t, `trap "" TERM; sh -c 'trap "" TERM; echo $$; while :; do sleep 1; done' & while :; do sleep 1; done`)
	pid := first()
	closeIn(t, c, 3*stopGrace)
	if alive(t, pid) {
		t.Error("the command it started is still running")
	}
}

// A command that left the group keeps the child's stdout open: that holds nothing up.
func TestChildEndsWithItsOutputStillOpen(t *testing.T) {
	if _, err := exec.LookPath("setsid"); err != nil {
		t.Skip("no setsid")
	}
	c, first, all := runChild(t, `setsid sh -c 'echo $$; exec sleep 20' & sleep 20`)
	pid := first()
	closeIn(t, c, 3*stopGrace)
	select {
	case <-all:
	case <-time.After(stopGrace):
		t.Error("its output has no end")
	}
	if n, err := strconv.Atoi(pid); err == nil {
		_ = syscall.Kill(n, syscall.SIGKILL)
	}
}

// All that a child wrote arrives when it ends on its own, more than a pipe holds.
func TestChildOutputArrivesWholeAfterItsEnd(t *testing.T) {
	const lines = 60_000
	_, _, all := runChild(t, `i=0; while [ $i -lt 60 ]; do i=$((i+1)); yes "a line of the output" | head -n 1000; done; printf last`)
	select {
	case out := <-all:
		if n := bytes.Count(out, []byte("a line of the output\n")); n != lines || !bytes.HasSuffix(out, []byte("\nlast")) {
			t.Errorf("%d lines of %d, ending in %.40q", n, lines, out[max(0, len(out)-40):])
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no end")
	}
}

func TestChildThatDoesNotRun(t *testing.T) {
	if _, err := startChild(exec.Command("/nonexistent/omp"), nil); err == nil {
		t.Fatal("it ran")
	}
	c, first, _ := runChild(t, `echo up; exec 1>&-; cat >/dev/null`)
	first()
	if _, err := io.WriteString(c, "still taken\n"); err != nil {
		t.Error(err)
	}
	closeIn(t, c, stopGrace)
}
