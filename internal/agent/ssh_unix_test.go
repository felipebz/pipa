//go:build unix

package agent

import (
	"bytes"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

func script(t *testing.T, path, body string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte("#!/bin/sh\n"+body+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

// fakeSSH is an ssh to a machine that is this one: it gives the command to
// the user's shell there as sshd does, with a home and an environment of
// their own. Only that shell's rc file, which prints too, has omp in the
// PATH: the fake one.
func fakeSSH(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(home, "opt"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(exe, filepath.Join(home, "opt", "omp")); err != nil {
		t.Fatal(err)
	}
	shell := script(t, filepath.Join(home, "shell"), `echo '{"type":"ready"} says the rc file'; PATH=$PATH:$HOME/opt; export PATH
while [ $# -gt 1 ]; do shift; done; exec /bin/sh -c "$1"`)
	return script(t, filepath.Join(home, "ssh"), `for c; do :; done
printf 'printed before'
exec env -i HOME='`+home+`' SHELL='`+shell+`' PATH=/usr/bin:/bin /bin/sh -c "$c"`)
}

// The command goes through whatever shell the user has there, whose files
// print, start late and hold the PATH.
func TestRemoteCommandInEachShell(t *testing.T) {
	rc := map[string][]string{
		"sh":   {".profile"},
		"dash": {".profile"},
		"bash": {".bash_profile", ".bashrc"},
		"zsh":  {".zshrc"},
		"fish": {".config/fish/config.fish"},
		"tcsh": {".tcshrc"},
	}
	for name, files := range rc {
		t.Run(name, func(t *testing.T) {
			shell, err := exec.LookPath(name)
			if err != nil {
				t.Skip("no " + name)
			}
			home := t.TempDir()
			script(t, filepath.Join(home, "op t", "omp"), `printf '%s\n' "$PWD" "$KEY" "$OMP_PROFILE" "$@"; echo problem >&2; cat`)
			for _, f := range files {
				p := filepath.Join(home, f)
				_ = os.MkdirAll(filepath.Dir(p), 0o755)
				text := "echo hello\nexport PATH=\"$PATH:$HOME/op t\"\nexport KEY='it''s \\\\ a $key'\n"
				switch name {
				case "fish":
					text = "echo hello\nset -gx PATH $PATH \"$HOME/op t\"\nset -gx KEY 'its \\\\ a $key'\n"
				case "tcsh":
					text = "echo hello\nsetenv PATH \"${PATH}:${HOME}/op t\"\nsetenv KEY 'its \\ a $key'\n"
				default:
					text = strings.ReplaceAll(text, `\\`, `\`)
				}
				if err := os.WriteFile(p, []byte(text), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			const dir = `it's "a" $HOME \' \\ b;&`
			if err := os.MkdirAll(filepath.Join(home, "src", dir), 0o755); err != nil {
				t.Fatal(err)
			}
			args := []string{"--resume", `/x/a 'b' "c" $d \e` + "`f`" + `!`, ""}
			run := func(where string) (*greeting, string, string) {
				t.Helper()
				g := &greeting{mark: newMark()}
				cmd := exec.Command(shell, "-c", remoteCommand(g.mark, where, []string{"OMP_PROFILE=p q'"}, args))
				cmd.Env = []string{"HOME=" + home, "PATH=/usr/bin:/bin", "SHELL=" + shell}
				cmd.Stdin = strings.NewReader("the input\n")
				stderr := &stderrTail{mark: g.mark}
				cmd.Stderr = stderr
				out, _ := cmd.Output()
				g.src = bytes.NewReader(out)
				var rest bytes.Buffer
				_, _ = rest.ReadFrom(g)
				return g, rest.String(), stderr.lastLines(9)
			}
			g, out, errs := run("~/src/" + dir)
			where := filepath.Join(home, "src", dir)
			if said, got := g.status(); said != "ok" || got != where {
				t.Fatalf("said %q in %q: %s", said, got, errs)
			}
			if want := strings.Join(append([]string{where, `its \ a $key`, "p q'"}, args...), "\n") + "\nthe input\n"; out != want {
				t.Errorf("omp got\n%s\nwant\n%s", out, want)
			}
			if errs != "problem" {
				t.Errorf("errors: %q", errs)
			}
			if g, _, errs := run(where + "/none"); g.said != HostNoFolder || errs == "" {
				t.Errorf("a missing folder: %q, %q", g.said, errs)
			}
			if err := os.Remove(filepath.Join(home, "op t", "omp")); err != nil {
				t.Fatal(err)
			}
			if g, _, _ := run("~"); g.said != HostNoOmp {
				t.Errorf("no omp: %q", g.said)
			}
		})
	}
}

// omp's output may come in any pieces, and the line that starts it too.
func TestGreetingInPieces(t *testing.T) {
	const out = "motd M ok\nM\n\nM ok /srv/a b\n{\"type\":\"ready\"}\nM ok x\n"
	for size := 1; size <= len(out); size++ {
		g := &greeting{mark: "M", src: &pieces{out, size}}
		var rest bytes.Buffer
		if _, err := rest.ReadFrom(g); err != nil {
			t.Fatal(err)
		}
		if said, dir := g.status(); said != "ok" || dir != "/srv/a b" || rest.String() != "{\"type\":\"ready\"}\nM ok x\n" {
			t.Fatalf("by %d: %q %q %q", size, said, dir, rest.String())
		}
	}
}

type pieces struct {
	s string
	n int
}

func (p *pieces) Read(b []byte) (int, error) {
	n := copy(b[:min(p.n, len(b))], p.s)
	p.s = p.s[n:]
	if n == 0 {
		return 0, io.EOF
	}
	return n, nil
}

func hostKind(err error) string {
	var h *HostError
	if errors.As(err, &h) {
		return h.Kind
	}
	return ""
}

func TestHostStartErrors(t *testing.T) {
	const changed = "@@@@\n@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @\nHost key verification failed."
	for _, c := range []struct{ kind, body string }{
		{HostUnreachable, `echo 'ssh: connect to host box port 22: Connection refused' >&2; exit 255`},
		{HostUnreachable, `echo 'ssh: Could not resolve hostname box: Name or service not known' >&2; exit 255`},
		{HostAuth, `echo 'me@box: Permission denied (publickey,password).' >&2; exit 255`},
		{HostUnknown, `echo 'Host key verification failed.' >&2; exit 255`},
		{HostChanged, `echo '` + changed + `' >&2; exit 255`},
		{HostFailed, `echo 'Bad owner or permissions on config' >&2; exit 255`},
		{HostFailed, `echo 'This account is currently not available.'; exit 1`},
	} {
		ssh := script(t, filepath.Join(t.TempDir(), "ssh"), c.body)
		_, err := Start(context.Background(), Options{Host: "box", Cwd: "/srv", Executable: ssh}, newTestSink())
		if hostKind(err) != c.kind {
			t.Errorf("%s: %v", c.kind, err)
		}
		if strings.Contains(c.body, "not available") && !strings.Contains(err.Error(), "not available") {
			t.Errorf("what the host said is left out: %v", err)
		}
	}
	ssh := fakeSSH(t)
	if _, err := Start(context.Background(), Options{Host: "box", Cwd: "/srv/none/here", Executable: ssh}, newTestSink()); hostKind(err) != HostNoFolder {
		t.Errorf("no folder: %v", err)
	}
	// The omp there has nothing to start with.
	script(t, filepath.Join(filepath.Dir(ssh), "bin", "omp"), `echo 'a warning' >&2; echo 'Error: No default model selected.' >&2; exit 1`)
	noModel := script(t, filepath.Join(t.TempDir(), "ssh"), `for c; do :; done; exec env -i HOME=/ PATH='`+filepath.Join(filepath.Dir(ssh), "bin")+`:/usr/bin:/bin' /bin/sh -c "$c"`)
	if _, err := Start(context.Background(), Options{Host: "box", Cwd: "/", Executable: noModel}, newTestSink()); hostKind(err) != HostNoModel {
		t.Errorf("no model: %v", err)
	}
}

func TestHostStartGivenUp(t *testing.T) {
	pid := filepath.Join(t.TempDir(), "pid")
	ssh := script(t, filepath.Join(t.TempDir(), "ssh"), `echo $$ > '`+pid+`'; exec sleep 60`)
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(300*time.Millisecond, cancel)
	start := time.Now()
	_, err := Start(ctx, Options{Host: "box", Cwd: "/srv", Executable: ssh}, newTestSink())
	if hostKind(err) != HostCancelled || time.Since(start) > hostGrace {
		t.Errorf("%v after %v", err, time.Since(start))
	}
	if b, _ := os.ReadFile(pid); alive(t, strings.TrimSpace(string(b))) {
		t.Error("ssh is still running")
	}
}

// ssh's own end, 255, says nothing of omp: nothing starts it again, not even
// the user, until pipa can end the one that may be left.
func TestHostTabStaysStopped(t *testing.T) {
	fastRestarts(t, 0, 0, 0)
	for _, c := range []struct {
		kind string
		end  func(t *testing.T, tab *Tab)
	}{
		{HostEnded, crash},
		{HostLost, func(t *testing.T, tab *Tab) {
			p, err := tab.current()
			if err != nil {
				t.Fatal(err)
			}
			_ = p.child.cmd.Process.Kill()
		}},
	} {
		tab, sink, dir := startOnHost(t, Options{Cwd: "/"})
		c.end(t, tab)
		if e := sink.next(t, "closed"); !strings.HasPrefix(e.reason, "host("+c.kind+"): ") {
			t.Errorf("%s: %+v", c.kind, e)
		}
		if err := tab.Restart(); err == nil {
			t.Errorf("%s: started again", c.kind)
		}
		sink.none(t)
		if n, _ := filepath.Glob(filepath.Join(dir, "launch-*")); len(n) != 1 {
			t.Errorf("%s: omp ran %d times", c.kind, len(n))
		}
	}
}

// A new approval mode is asked for, and omp is known to have ended.
func TestHostTabStartsAgainWithAnotherMode(t *testing.T) {
	const session = "/nowhere/here/a.jsonl"
	tab, sink, dir := startOnHost(t, Options{Cwd: "/", Resume: session})
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	if err := tab.SetApprovalMode("yolo"); err != nil {
		t.Fatal(err)
	}
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	if b, _ := os.ReadFile(filepath.Join(dir, "profile-2")); !strings.Contains(string(b), `"--approval-mode" "yolo"`) {
		t.Errorf("omp's arguments: %s", b)
	}
}

func TestClosingAHostTabEndsWhatRunsFirst(t *testing.T) {
	tab, _, dir := startOnHost(t, Options{Cwd: "/"})
	start := time.Now()
	tab.Close()
	if d := time.Since(start); d > hostAbort {
		t.Errorf("took %v", d)
	}
	if _, err := os.Stat(filepath.Join(dir, "abort-1")); err != nil {
		t.Error("nothing was ended before omp")
	}
	if b, _ := os.ReadFile(filepath.Join(dir, "launch-1")); alive(t, string(b)) {
		t.Error("omp is still running")
	}
}

// What pipa's own environment holds stays here.
func TestTheEnvironmentStaysHere(t *testing.T) {
	t.Setenv("PIPA_SECRET", "s3cr3t")
	args := sshArgs("box", remoteCommand("M", "/srv", []string{"OMP_PROFILE="}, []string{"--mode", "rpc-ui"}))
	if s := strings.Join(args, " "); strings.Contains(s, "PIPA_SECRET") || strings.Contains(s, "SendEnv") {
		t.Error(s)
	}
	if i := slices.Index(args, "--"); i < 0 || args[i+1] != "box" || len(args) != i+3 {
		t.Errorf("the host's place: %q", args)
	}
}
