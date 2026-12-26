package agent

import (
	"bufio"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
)

// endRuns runs the script's part for left as shell's, and says how it went:
// "clear", or why not.
func endRuns(t *testing.T, sh string, left []Run, anyway bool, env ...string) string {
	t.Helper()
	lines := append([]string{`say() { echo "$1"; }`, remoteMachine}, remoteEnd(left, anyway)...)
	cmd := exec.Command(sh, "-c", strings.Join(append(lines, "echo on"), "; "))
	cmd.Env = append([]string{"PATH=" + os.Getenv("PATH")}, env...)
	out, err := cmd.CombinedOutput()
	said, on := strings.CutSuffix(string(out), "clear\non\n")
	if on != (err == nil) || said != "" && on {
		t.Errorf("%s, %v", out, err)
	}
	if on {
		return "clear"
	}
	return strings.TrimSpace(said)
}

func machine(t *testing.T) string {
	t.Helper()
	out, err := exec.Command("sh", "-c", remoteMachine+`; echo "$here"`).Output()
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimSpace(string(out))
}

// fakeRun starts a tree as omp has: "omp --mode rpc-ui" with children, all
// said by their PIDs on stdout under the names of the script's echoes.
func fakeRun(t *testing.T, id, body string) map[string]int {
	t.Helper()
	dir := t.TempDir()
	// bash gives a process any name.
	omp := script(t, filepath.Join(dir, "tree"), body)
	cmd := exec.Command("bash", omp, "--mode", "rpc-ui")
	cmd.Env = []string{runEnv + "=" + id, "PATH=" + os.Getenv("PATH"), "DIR=" + dir}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	out, err := cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	pids := map[string]int{"omp": cmd.Process.Pid}
	in := bufio.NewScanner(out)
	for in.Scan() && in.Text() != "ready" {
		name, pid, _ := strings.Cut(in.Text(), " ")
		pids[name], _ = strconv.Atoi(pid)
	}
	go func() { _ = cmd.Wait() }()
	t.Cleanup(func() {
		for _, pid := range pids {
			_ = syscall.Kill(pid, syscall.SIGKILL)
		}
	})
	return pids
}

func running(pids map[string]int) []string {
	var names []string
	for name, pid := range pids {
		b, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid))
		if err == nil && !strings.Contains(string(b), ") Z ") {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names
}

// The shells of the hosts, and the awk each brings.
func eachSh(t *testing.T, test func(t *testing.T, sh, path string)) {
	for _, name := range []string{"dash", "bash", "busybox"} {
		t.Run(name, func(t *testing.T) {
			tools := os.Getenv("PATH")
			path, err := exec.LookPath(name)
			if err != nil {
				t.Skip("no " + name)
			}
			if name == "busybox" {
				// Its own tools too, not only its shell.
				dir := t.TempDir()
				for _, tool := range []string{"sh", "awk", "grep", "sed", "tr", "cat", "readlink", "uname", "sort", "env", "sleep", "rm"} {
					if err := os.Symlink(path, filepath.Join(dir, tool)); err != nil {
						t.Fatal(err)
					}
				}
				tools = dir + ":" + tools
				path = filepath.Join(dir, "sh")
			}
			test(t, path, tools)
		})
	}
}

const wait = `exec 1>&-; while :; do sleep 0.05; done`

func TestEndingTheRunBefore(t *testing.T) {
	here := machine(t)
	eachSh(t, func(t *testing.T, sh, path string) {
		run, other := newRun(), newRun()
		run.Machine = here
		mine := fakeRun(t, run.ID, `
			sleep 300 >&- & echo child $!
			env -i /usr/bin/sleep 301 >&- & echo clean $!
			setsid sh -c 'echo $$ > $DIR/away; exec sleep 302' >&- &
			(trap '' TERM; exec sleep 303) >&- & echo stubborn $!
			(exec -a "omp __omp_worker_shell_process" sleep 304) >&- & echo helper $!
			(exec -a "omp __omp_worker_auto_update" sleep 305) >&- & echo updater $!
			setsid setsid bash -c 'echo $BASHPID > $DIR/daemon; sleep 306 & echo $! > $DIR/unit; exec -a "omp __omp_worker_daemon" sleep 307' >&- &
			until [ -s $DIR/away ] && [ -s $DIR/daemon ] && [ -s $DIR/unit ]; do sleep 0.02; done
			for n in away daemon unit; do echo $n $(cat $DIR/$n); done
			sleep 0.2; echo ready; `+wait)
		others := fakeRun(t, other.ID, `sleep 300 >&- & echo child $!; echo ready; `+wait)
		before := running(mine)
		if len(before) != 9 {
			t.Fatalf("started %v", before)
		}
		// It left the omp there, which is not its child any more.
		folder := t.TempDir()
		given := filepath.Join(folder, "pipa-"+run.ID+"-abc")
		kept := filepath.Join(folder, "pipa-"+other.ID+"-abc")
		_, _ = os.Mkdir(given, 0o700), os.Mkdir(kept, 0o700)

		if got := endRuns(t, sh, []Run{run}, false, "TMPDIR="+folder, "PATH="+path); got != "clear" {
			t.Fatal(got)
		}
		if got := running(mine); !slices.Equal(got, []string{"daemon", "unit", "updater"}) {
			t.Errorf("left of it: %v", got)
		}
		if got := running(others); len(got) != 2 {
			t.Errorf("left of the other: %v", got)
		}
		if _, err := os.Stat(given); err == nil {
			t.Error("its files are left")
		}
		if _, err := os.Stat(kept); err != nil {
			t.Error("another's files are gone")
		}
	})
}

// omp ended by itself: what it was running is nobody's child.
func TestEndingWhatIsLeftOfARun(t *testing.T) {
	here := machine(t)
	eachSh(t, func(t *testing.T, sh, path string) {
		run := newRun()
		run.Machine = here
		pids := fakeRun(t, run.ID, `sh -c 'sleep 300 & echo grandchild $!; echo child $$; exec 1>&-; wait' & sleep 0.2; echo ready; `+wait)
		_ = syscall.Kill(pids["omp"], syscall.SIGKILL)
		if got := endRuns(t, sh, []Run{run}, false, "PATH="+path); got != "clear" {
			t.Fatal(got)
		}
		if got := running(pids); len(got) != 0 {
			t.Errorf("left: %v", got)
		}
	})
}

// The run ended with all it had started: no process has its variable, and
// every other omp here is somebody else's.
func TestEndingARunOfWhichNothingIsLeft(t *testing.T) {
	here := machine(t)
	eachSh(t, func(t *testing.T, sh, path string) {
		run, other := newRun(), newRun()
		run.Machine = here
		others := fakeRun(t, other.ID, `sleep 300 >&- & echo child $!; echo ready; `+wait)
		if got := endRuns(t, sh, []Run{run}, false, "PATH="+path); got != "clear" {
			t.Fatal(got)
		}
		if got := running(others); !slices.Equal(got, []string{"child", "omp"}) {
			t.Errorf("left of the other: %v", got)
		}
	})
}

// A terminal somebody opened in a tmux that omp started, and what runs there,
// another omp maybe.
func TestATerminalOfTheRunStays(t *testing.T) {
	run := newRun()
	run.Machine = machine(t)
	pids := fakeRun(t, run.ID, `
		setsid setsid python3 -c '
import os, pty, sys, time
open(os.environ["DIR"] + "/server", "w").write(str(os.getpid()))
pid, fd = pty.fork()
if pid == 0: os.execvp("sleep", ["omp", "300"])
open(os.environ["DIR"] + "/pane", "w").write(str(pid))
time.sleep(300)' >/dev/null 2>&1 &
		until [ -s $DIR/pane ]; do sleep 0.02; done
		for n in server pane; do echo $n $(cat $DIR/$n); done
		sleep 300 >&- & echo child $!
		sleep 0.2; echo ready; `+wait)
	if got := running(pids); len(got) != 4 {
		t.Skipf("no terminal here: %v", got)
	}
	if got := endRuns(t, "sh", []Run{run}, false); got != "clear" {
		t.Fatal(got)
	}
	if got := running(pids); !slices.Equal(got, []string{"pane", "server"}) {
		t.Errorf("left: %v", got)
	}
}

func TestNotSureOfTheRunBefore(t *testing.T) {
	here := machine(t)
	boot, rest, _ := strings.Cut(here, "/")
	name := here[strings.LastIndex(here[:strings.LastIndex(here, "/")], "/")+1:]
	for _, c := range []struct{ what, machine, want string }{
		{"this start of the machine", here, "clear"},
		{"never heard of", "", "clear"},
		{"started again", "0-" + boot + "/" + rest, "clear"},
		{"another space of PIDs", boot + "/pid:[1]/" + name, "clear"},
		{"another machine", boot + "/pid:[1]/elsewhere/0123", HostOther + " " + name},
		{"the same name on another machine", boot + "/pid:[1]/" + strings.Split(name, "/")[0] + "/0123", HostOther + " " + name},
	} {
		run := newRun()
		run.Machine = c.machine
		if got := endRuns(t, "sh", []Run{run}, false); got != c.want {
			t.Errorf("%s: %q", c.what, got)
		}
		if got := endRuns(t, "sh", []Run{run}, true); got != "clear" {
			t.Errorf("%s, all the same: %q", c.what, got)
		}
		run.Gone = true
		if got := endRuns(t, "sh", []Run{run}, false); got != "clear" {
			t.Errorf("%s, known to have ended: %q", c.what, got)
		}
	}

	// One that cannot be ended.
	run := newRun()
	run.Machine = here
	pids := fakeRun(t, run.ID, `sleep 300 >&- & echo child $!; echo ready; `+wait)
	script := strings.Join(append([]string{`say() { echo "$1"; }`, `kill() { :; }`, remoteMachine}, remoteEnd([]Run{run}, false)...), "; ")
	// Without waiting for what will not come.
	out, _ := exec.Command("sh", "-c", strings.ReplaceAll(script, "sleep 0.1", ":")).Output()
	if got := string(out); !regexp.MustCompile(`^alive .*\w+ \(\d+\)`).MatchString(got) || !strings.Contains(got, fmt.Sprintf("(%d)", pids["omp"])) {
		t.Errorf("nothing ends: %q", got)
	}
}

// A PID that is another process's by the time it would be ended.
func TestAReusedPIDStays(t *testing.T) {
	cmd := exec.Command("sleep", "300")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _ = cmd.Wait() })
	lines := remoteEnd(nil, false)
	lines = append(lines[:len(lines)-2], fmt.Sprintf(`echo "%d 1 sleep" | stop KILL`, cmd.Process.Pid), fmt.Sprintf(`echo "left: $(echo "%d 1 sleep" | still)"`, cmd.Process.Pid), `)`)
	out, err := exec.Command("sh", "-c", strings.Join(lines, "; ")).CombinedOutput()
	if err != nil || string(out) != "left: \n" {
		t.Errorf("%q, %v", out, err)
	}
	if got := running(map[string]int{"it": cmd.Process.Pid}); len(got) != 1 {
		t.Error("ended another process")
	}
}
