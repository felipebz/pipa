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

	"github.com/felipebz/pipa/internal/askpass"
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
exec env -i ${GOCOVERDIR:+GOCOVERDIR="$GOCOVERDIR"} HOME='`+home+`' SHELL='`+shell+`' PATH=/usr/bin:/bin /bin/sh -c "$c"`)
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
			const dir = `it's "a" $HOME \' \\ b;& !omp!! !$`
			if err := os.MkdirAll(filepath.Join(home, "src", dir), 0o755); err != nil {
				t.Fatal(err)
			}
			args := []string{"--resume", `/x/a 'b' "c" $d \e` + "`f`" + `!`, ""}
			run := func(where string) (*greeting, string, string) {
				t.Helper()
				g := &greeting{mark: newMark()}
				cmd := exec.Command(shell, "-c", remoteCommand(g.mark, where, []string{"OMP_PROFILE=p q'"}, args, hostStart{}, false))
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
			// With files to take first.
			script(t, filepath.Join(home, "op t", "omp"), `case "$1" in models) echo '{"provider":"a"}'; echo '{"provider": "b"}';; config) printf '{\n"value": ["c"]\n}\n';; *) printf '%s\n' "$@"; for a; do :; done; cat "$a" "${a%/*}/lend.ts" "${a%/*}/gateway.json"; umask; cat;; esac`)
			g = &greeting{mark: newMark(), lend: &Gateway{Port: 9, Token: "T", Providers: []string{"a"}}, tunnel: newTunnel(9)}
			g.tunnel.look([]byte("Allocated port 12 for remote forward to 127.0.0.1:9"))
			cmd := exec.Command(shell, "-c", remoteCommand(g.mark, "~", nil, []string{"x"}, hostStart{}, true))
			cmd.Env = []string{"HOME=" + home, "PATH=/usr/bin:/bin", "SHELL=" + shell, "TMPDIR=" + home}
			in, _ := cmd.StdinPipe()
			lent, _ := cmd.StdoutPipe()
			g.in, g.src = in, lent
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			var got bytes.Buffer
			done := make(chan struct{})
			go func() { _, _ = got.ReadFrom(g); close(done) }()
			for said := ""; said != "ok"; said, _ = g.status() {
				select {
				case <-done:
					t.Fatalf("it ended: %+v", g.failure())
				case <-time.After(time.Millisecond):
				}
			}
			_, _ = io.WriteString(in, "the input\n")
			_ = in.Close()
			<-done
			_ = cmd.Wait()
			folder, _, _ := strings.Cut(strings.TrimPrefix(got.String(), "x\n-e\n"), "/lend.ts")
			if want := "x\n-e\n" + folder + "/lend.ts\n--config\n" + folder + "/config.yml\n" + `{"disabledProviders":["c","b"],"enabledModels":[]}` + lendExtension + `{"port":12,"providers":["a"],"token":"T"}` + "0022\nthe input\n"; got.String() != want {
				t.Errorf("omp got\n%s\nwant\n%s", got.String(), want)
			}
			if _, err := os.Stat(folder); err == nil || folder == "" {
				t.Errorf("%q is left", folder)
			}
			// With the conversations to list first, and the rest of the script after.
			script(t, filepath.Join(home, "op t", "omp"), `if [ -n "$PIPA_LIST" ]; then for a; do :; done; cp "$a" "$HOME/listed.ts"; m=${PIPA_LIST#*'"mark":"'}; printf '\n%s list {"sessions":[{"id":"one","file":"/s/one.jsonl","title":"One"}]}\n' "${m%%'"'*}"; exit; fi
printf '%s\n' "$PWD" "$@"; cat`)
			g = &greeting{mark: newMark()}
			var asked HostSessions
			g.choosing = &choosing{ctx: context.Background(), gone: make(chan struct{}), pick: func(_ context.Context, l HostSessions) (string, error) {
				asked = l
				return strings.Join(remoteOmp(nil, args, hostStart{}, false), "; "), nil
			}}
			cmd = exec.Command(shell, "-c", remoteScript(append(remoteHead(g.mark, "~/src/"+dir), remoteList(g.mark, nil)...)))
			cmd.Env = []string{"HOME=" + home, "PATH=/usr/bin:/bin", "SHELL=" + shell, "TMPDIR=" + home}
			stderr := &stderrTail{mark: g.mark}
			cmd.Stderr = stderr
			in, _ = cmd.StdinPipe()
			told, _ := cmd.StdoutPipe()
			g.in, g.src = in, told
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			got.Reset()
			done = make(chan struct{})
			go func() { _, _ = got.ReadFrom(g); close(done) }()
			for said := ""; said != "ok"; said, _ = g.status() {
				select {
				case <-done:
					_ = in.Close()
					_ = cmd.Wait()
					t.Fatalf("it ended: %+v, %s", g.failure(), stderr.lastLines(9))
				case <-time.After(time.Millisecond):
				}
			}
			_, _ = io.WriteString(in, "the input\n")
			_ = in.Close()
			<-done
			_ = cmd.Wait()
			if len(asked.Sessions) != 1 || asked.Sessions[0].Title != "One" || asked.Error != "" || asked.Dir != where {
				t.Errorf("listed %+v", asked)
			}
			if ext, _ := os.ReadFile(filepath.Join(home, "listed.ts")); string(ext) != listExtension {
				t.Errorf("the extension arrived as %s", ext)
			}
			if want := strings.Join(append([]string{where}, args...), "\n") + "\nthe input\n"; got.String() != want {
				t.Errorf("omp got\n%s\nwant\n%s", got.String(), want)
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
	const out = "motd M ok\nM\n\nM clear\n\nM ok box/1 /srv/a b\n{\"type\":\"ready\"}\nM ok x\n"
	for size := 1; size <= len(out); size++ {
		g := &greeting{mark: "M", src: &pieces{out, size}}
		var rest bytes.Buffer
		if _, err := rest.ReadFrom(g); err != nil {
			t.Fatal(err)
		}
		if said, dir := g.status(); said != "ok" || dir != "/srv/a b" || g.machine != "box/1" || !g.cleared || rest.String() != "{\"type\":\"ready\"}\nM ok x\n" {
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
	// Given up once ssh runs: a new script's first run may be slow (macOS looks at it first).
	go func() {
		for b, _ := os.ReadFile(pid); len(b) == 0; b, _ = os.ReadFile(pid) {
			time.Sleep(20 * time.Millisecond)
		}
		cancel()
	}()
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
			p, err := tab.live()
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

func TestReconnectingKeepsPlanMode(t *testing.T) {
	tab, sink, dir := startOnHost(t, Options{Cwd: "/"})
	prompt(t, tab, "/plan split the parser")
	crash(t, tab)
	sink.next(t, "closed")
	// Connecting may fail first.
	ssh := tab.opts.Executable
	tab.opts.Executable = script(t, filepath.Join(t.TempDir(), "ssh"), "exit 255")
	if err := tab.Reconnect(context.Background(), Reconnection{}); err == nil {
		t.Fatal("connected")
	}
	tab.opts.Executable = ssh
	if err := tab.Reconnect(context.Background(), Reconnection{}); err != nil {
		t.Fatal(err)
	}
	if e := sink.next(t, "restarted"); e.planLost != "" || !strings.Contains(e.state, `"planModeEnabled":true`) {
		t.Errorf("%+v", e)
	}
	if got := prompts(dir, 2); !slices.Equal(got, []string{"/plan on"}) {
		t.Errorf("sent %q", got)
	}

	// Another approval mode opens the session another way.
	if err := tab.SetApprovalMode("yolo"); err != nil {
		t.Fatal(err)
	}
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); e.planLost != "" || !strings.Contains(e.state, `"planModeEnabled":true`) {
		t.Errorf("another mode: %+v", e)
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

// The mode of the omp there is the one its config has as it starts.
func TestHostTabKnowsTheApprovalModeThere(t *testing.T) {
	tab, sink, dir := startOnHost(t, Options{Cwd: "/"})
	mode := func(want string) {
		t.Helper()
		if got, err := tab.ProfileApprovalMode(context.Background()); err != nil || got != want {
			t.Errorf("mode %q, %v; want %q", got, err, want)
		}
	}
	mode("yolo")
	if err := os.WriteFile(filepath.Join(dir, "config-.yml"), []byte("write"), 0o644); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)
	sink.next(t, "closed")
	if err := tab.Reconnect(context.Background(), Reconnection{}); err != nil {
		t.Fatal(err)
	}
	mode("write")

	// An omp without the setting starts all the same.
	tab, _, _ = startOnHost(t, Options{Cwd: "/"}, "PIPA_FAKE_OLD_OMP=1")
	if got, err := tab.ProfileApprovalMode(context.Background()); err == nil {
		t.Errorf("mode %q", got)
	}
}

// Connected again, omp is in the folder it took the conversation to there. The
// approval mode read in the one before is not that folder's.
func TestReconnectingGoesWhereTheConversationMoved(t *testing.T) {
	to := realDir(t)
	tab, sink, dir := startOnHost(t, Options{Cwd: "/"}, "PIPA_FAKE_SESSION=/nowhere/here/a.jsonl", "PIPA_FAKE_MESSAGES=2")
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	prompt(t, tab, "/move "+to)
	if e := sink.next(t, "moved"); e.state != to {
		t.Fatalf("moved to %q", e.state)
	}
	sink.next(t, "session-moved")
	if got, err := tab.ProfileApprovalMode(context.Background()); err == nil {
		t.Errorf("mode %q, read in another folder", got)
	}
	crash(t, tab)
	sink.next(t, "closed")
	if err := tab.Reconnect(context.Background(), Reconnection{}); err != nil {
		t.Fatal(err)
	}
	if got := startedIn(dir, "2"); got != to || tab.Cwd() != to {
		t.Errorf("connected again in %q, the tab in %q; want %q", got, tab.Cwd(), to)
	}
	if got := launchedProfile(t, dir, 2); !strings.Contains(got, filepath.Join(to, "a.jsonl")) {
		t.Errorf("the new process: %s", got)
	}
	if got, err := tab.ProfileApprovalMode(context.Background()); err != nil || got != "yolo" {
		t.Errorf("mode %q, %v", got, err)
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
	args := sshArgs("box", remoteCommand("M", "/srv", []string{"OMP_PROFILE="}, []string{"--mode", "rpc-ui"}, hostStart{}, false), false, nil)
	if s := strings.Join(args, " "); strings.Contains(s, "PIPA_SECRET") || strings.Contains(s, "SendEnv") {
		t.Error(s)
	}
	if i := slices.Index(args, "--"); i < 0 || args[i+1] != "box" || len(args) != i+3 {
		t.Errorf("the host's place: %q", args)
	}
}

// asking is fakeSSH behind the questions of a login.
func asking(t *testing.T) string {
	t.Helper()
	return script(t, filepath.Join(t.TempDir(), "ssh"), `case "$*" in *BatchMode*) echo 'Permission denied (password).' >&2; exit 255;; esac
[ "$SSH_ASKPASS_REQUIRE" = force ] || exit 255
[ "$("$SSH_ASKPASS" "The authenticity of host 'box' can't be established.
Are you sure you want to continue connecting (yes/no/[fingerprint])? ")" = yes ] || { echo 'Host key verification failed.' >&2; exit 255; }
for i in 1 2 3; do
  if [ "$("$SSH_ASKPASS" "me@box's password: ")" = 'p4ss "word"' ]; then unset SSH_ASKPASS; exec '`+fakeSSH(t)+`' "$@"; fi
done
echo 'me@box: Permission denied (password).' >&2; exit 255`)
}

func TestSSHQuestions(t *testing.T) {
	ssh, rec, dir := asking(t), t.TempDir(), t.TempDir()
	start := func(answers ...string) ([]SSHQuestion, error) {
		var asked []SSHQuestion
		tab, err := Start(context.Background(), Options{ID: "tab-1", Host: "box", Cwd: "/", Executable: ssh, RecordDir: rec, Env: []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir},
			Ask: func(_ context.Context, q SSHQuestion) (string, bool) {
				asked = append(asked, q)
				a := answers[min(len(asked), len(answers))-1]
				return a, a != ""
			}}, newTestSink())
		if err == nil {
			tab.Close()
		}
		return asked, err
	}
	asked, err := start("yes", "wrong", `p4ss "word"`)
	if err != nil {
		t.Fatal(err)
	}
	if len(asked) != 3 || asked[0].Kind != AskKey || asked[1].Kind != AskPassword || asked[1].Again || !asked[2].Again {
		t.Errorf("asked %+v", asked)
	}
	if asked, err := start("yes", "wrong"); hostKind(err) != HostAuth || len(asked) != 4 {
		t.Errorf("%d questions: %v", len(asked), err)
	}
	// Left without an answer, the connection is given up: nothing else is asked.
	if asked, err := start("yes", ""); hostKind(err) != HostCancelled || len(asked) != 2 {
		t.Errorf("%d questions: %v", len(asked), err)
	}
	files, _ := filepath.Glob(filepath.Join(rec, "*"))
	launched, _ := filepath.Glob(filepath.Join(dir, "*"))
	if len(files) == 0 || len(launched) == 0 {
		t.Fatal("nothing was recorded")
	}
	for _, f := range append(files, launched...) {
		if b, _ := os.ReadFile(f); strings.Contains(string(b), "p4ss") {
			t.Errorf("%s has the password: %s", f, b)
		}
	}
}

// The user may take longer to answer than omp has to start.
func TestAnsweringTakesNoStartTime(t *testing.T) {
	old := startTimeout
	startTimeout = 1500 * time.Millisecond
	t.Cleanup(func() { startTimeout = old })
	answers := func(_ context.Context, q SSHQuestion) (string, bool) {
		if q.Kind == AskKey {
			time.Sleep(2 * startTimeout)
			return "yes", true
		}
		return `p4ss "word"`, true
	}
	tab, err := Start(context.Background(), Options{Host: "box", Cwd: "/", Executable: asking(t), Env: []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + t.TempDir()}, Ask: answers}, newTestSink())
	if err != nil {
		t.Fatal(err)
	}
	tab.Close()
	stuck := script(t, filepath.Join(t.TempDir(), "ssh"), `exec sleep 60`)
	if _, err := Start(context.Background(), Options{Host: "box", Cwd: "/", Executable: stuck, Ask: answers}, newTestSink()); hostKind(err) != HostTimeout {
		t.Errorf("stuck: %v", err)
	}
}

func TestAskKind(t *testing.T) {
	for want, q := range map[string]askpass.Question{
		AskPassphrase: {Prompt: "Enter passphrase for key '/home/me/.ssh/id': "},
		AskPassword:   {Prompt: "(me@box) Password: "},
		AskSecret:     {Prompt: "(me@box) Verification code: "},
		AskConfirm:    {Prompt: "Allow use of key id?", Hint: "confirm"},
		AskNotice:     {Prompt: "Confirm user presence for key ED25519-SK", Hint: "none"},
	} {
		if got := askKind(q); got != want {
			t.Errorf("%q: %s, want %s", q.Prompt, got, want)
		}
	}
}
