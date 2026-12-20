package agent

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeLogin is `omp login` as far as the tests need: a list on stdout (with
// a color and a link, the second half after a pause, as omp writes in pieces),
// a prompt, one line read from stdin, and a message on stderr. It exits 0
// when the line is "1", else 1, and leaves the profile it ran under in dir.
func fakeLogin(dir string) int {
	_ = os.WriteFile(filepath.Join(dir, "login-profile"), []byte(os.Getenv("OMP_PROFILE")), 0o644)
	fmt.Print("Select a provider:\n  \x1b[32m1\x1b[0m) Fake AI ")
	time.Sleep(50 * time.Millisecond)
	fmt.Print("https://example.test/login\n  2) Other\nNumber: ")
	line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
	line = strings.TrimSpace(line)
	if line != "1" {
		fmt.Fprintf(os.Stderr, "no such provider: %q\n", line)
		return 1
	}
	fmt.Fprintln(os.Stderr, "logged in")
	return 0
}

// loginRun collects a login's output and its exit.
type loginRun struct {
	mu   sync.Mutex
	text strings.Builder
	exit chan int
}

func startLogin(t *testing.T, profile string) (*Login, *loginRun, string) {
	t.Helper()
	opts, dir := fakeOptions(t)
	opts.Profile = profile
	run := &loginRun{exit: make(chan int, 1)}
	l, err := StartLogin(opts, func(s string) {
		run.mu.Lock()
		run.text.WriteString(s)
		run.mu.Unlock()
	}, func(code int) { run.exit <- code })
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(l.Stop)
	return l, run, dir
}

func (r *loginRun) waitFor(t *testing.T, want string) {
	t.Helper()
	for i := 0; i < 200; i++ {
		r.mu.Lock()
		got := r.text.String()
		r.mu.Unlock()
		if strings.Contains(got, want) {
			return
		}
		time.Sleep(25 * time.Millisecond)
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	t.Fatalf("output %q never held %q", r.text.String(), want)
}

func (r *loginRun) code(t *testing.T) int {
	t.Helper()
	select {
	case c := <-r.exit:
		return c
	case <-time.After(10 * time.Second):
		t.Fatal("the login did not end")
		return 0
	}
}

func TestLoginShowsWhatOmpPrintsAndPassesOnTheLine(t *testing.T) {
	l, run, dir := startLogin(t, "work")
	run.waitFor(t, "Number: ")
	// The list comes whole, in pieces as omp wrote it, escape codes and link untouched.
	run.mu.Lock()
	got := run.text.String()
	run.mu.Unlock()
	if !strings.Contains(got, "\x1b[32m1\x1b[0m) Fake AI https://example.test/login\n") {
		t.Errorf("output %q", got)
	}
	if err := l.Send("1"); err != nil {
		t.Fatal(err)
	}
	if c := run.code(t); c != 0 {
		t.Fatalf("exit %d", c)
	}
	run.mu.Lock()
	got = run.text.String()
	run.mu.Unlock()
	if !strings.HasSuffix(got, "logged in\n") {
		t.Errorf("the end of the output is lost: %q", got)
	}
	if p, _ := os.ReadFile(filepath.Join(dir, "login-profile")); string(p) != "work" {
		t.Errorf("profile %q", p)
	}
	if err := l.Send("again"); err == nil {
		t.Error("sent to a login that ended")
	}
}

func TestLoginFailureHasItsExitStatus(t *testing.T) {
	l, run, _ := startLogin(t, "")
	run.waitFor(t, "Number: ")
	if err := l.Send("9"); err != nil {
		t.Fatal(err)
	}
	if c := run.code(t); c != 1 {
		t.Fatalf("exit %d", c)
	}
	run.waitFor(t, `no such provider: "9"`)
}

func TestStoppingALoginEndsOmp(t *testing.T) {
	l, run, _ := startLogin(t, "")
	run.waitFor(t, "Number: ")
	l.Stop()
	if c := run.code(t); c != -1 {
		t.Errorf("exit %d, want -1 for one pipa ended", c)
	}
}
