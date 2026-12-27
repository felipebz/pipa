package agent

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestCheckFolder(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "file")
	if err := os.WriteFile(file, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := CheckFolder(dir); err != nil || Missing(dir) {
		t.Errorf("a folder: %v, missing %t", err, Missing(dir))
	}
	for _, gone := range []string{filepath.Join(dir, "no"), file, filepath.Join(file, "sub")} {
		if err := CheckFolder(gone); !isGone(err) {
			t.Errorf("%s: %v", gone, err)
		}
	}
	if runtime.GOOS == "windows" || os.Getuid() == 0 {
		return
	}
	// One that is there and cannot be looked at is not gone.
	shut := filepath.Join(dir, "shut")
	if err := os.MkdirAll(filepath.Join(shut, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(shut, 0); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(shut, 0o755)
	for _, d := range []string{shut, filepath.Join(shut, "sub")} {
		var f *FolderError
		if err := CheckFolder(d); !errors.As(err, &f) || f.Kind != FolderClosed || !strings.Contains(f.Detail, "permission denied") || Missing(d) {
			t.Errorf("%s: %v, missing %t", d, err, Missing(d))
		}
	}
}

func TestAShareNotMounted(t *testing.T) {
	const fstab = `# a comment /mnt/no
UUID=1 / ext4 defaults 0 1
/dev/sdb1 none swap sw 0 0
nas:/work /mnt/nas nfs noauto 0 0
//box/s /mnt/my\040share cifs noauto 0 0
`
	for _, c := range []struct{ name, mounts, want string }{
		{"/mnt/nas/proj", "x / ext4 rw 0 0\n", "/mnt/nas"},
		{"/mnt/nas/proj", "nas:/work /mnt/nas nfs rw 0 0\n", ""},
		{"/mnt/my share/proj", "", "/mnt/my share"},
		{"/mnt/nasty/proj", "", ""},
		{"/home/me/proj", "", ""},
	} {
		if got := unmounted(c.name, fstab, c.mounts); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}

// lostFolder is a tab on a saved session whose folder can be deleted: what the fake keeps is in dir.
func lostFolder(t *testing.T, plan string, opts Options, env ...string) (tab *Tab, sink *testSink, dir, folder, session string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir, folder = t.TempDir(), filepath.Join(realDir(t), "wt")
	if err := os.Mkdir(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	session = filepath.Join(dir, "a.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	opts.ID, opts.Executable = "tab-1", exe
	opts.Cwd = folder
	opts.Env = append([]string{"PIPA_FAKE_OMP=" + plan, "PIPA_FAKE_OMP_DIR=" + dir, "PIPA_FAKE_SESSION=" + session}, env...)
	sink = newTestSink()
	if tab, err = Start(context.Background(), opts, sink); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	return tab, sink, dir, folder, session
}

// A tab whose folder is gone stops at once, for that and not for omp, when omp
// has to start again: after a crash, or for another approval mode. It starts
// again once the folder is back.
func TestATabWhoseFolderIsGoneStops(t *testing.T) {
	fastRestarts(t, time.Millisecond)
	for name, end := range map[string]func(*testing.T, *Tab){
		"a crash": crash,
		"another mode": func(t *testing.T, tab *Tab) {
			if err := tab.SetApprovalMode("write"); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			tab, sink, dir, folder, session := lostFolder(t, "ok", Options{})
			if err := os.Remove(folder); err != nil {
				t.Skip("the folder of a running process cannot be removed here:", err)
			}
			end(t, tab)
			if e := sink.next(t, "closed"); e.reason != "folder(gone): "+folder {
				t.Errorf("stopped for %q", e.reason)
			}
			if err := tab.Restart(); !isGone(err) {
				t.Errorf("restart: %v", err)
			}
			sink.none(t)
			if n := launches(t, dir); n != 1 {
				t.Errorf("omp started %d times", n)
			}
			if err := os.Mkdir(folder, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := tab.Restart(); err != nil {
				t.Fatal(err)
			}
			sink.next(t, "restarting")
			sink.next(t, "restarted")
			if got := prompts(dir, 2); slices.ContainsFunc(got, func(p string) bool { return p != "" }) || tab.SessionFile() != session {
				t.Errorf("in the same folder omp was told %q, on %s", got, tab.SessionFile())
			}
		})
	}
}

// Continued in another folder, omp starts there on the session and takes its
// file along before plan mode is on again or anyone else reaches it.
func TestAStoppedTabContinuesInAnotherFolder(t *testing.T) {
	fastRestarts(t, time.Millisecond, time.Millisecond)
	for name, c := range map[string]struct{ refusal, lost string }{
		"moved":   {},
		"refused": {"Cannot move session: it is taken.", "Cannot move session: it is taken."},
	} {
		t.Run(name, func(t *testing.T) {
			tab, sink, dir, folder, session := lostFolder(t, "ok", Options{ApprovalMode: "write"}, "PIPA_FAKE_NO_MOVE="+c.refusal)
			prompt(t, tab, "/plan on")
			if err := os.Remove(folder); err != nil {
				t.Skip("the folder of a running process cannot be removed here:", err)
			}
			crash(t, tab)
			sink.next(t, "closed")
			if err := tab.ContinueIn(folder); !isGone(err) || tab.Cwd() != folder {
				t.Errorf("in a folder that is gone: %v", err)
			}
			to := realDir(t)
			if err := tab.ContinueIn(to); err != nil {
				t.Fatal(err)
			}
			want := session
			if c.lost == "" {
				want = filepath.Join(to, "a.jsonl")
			}
			var got event
			var told []string
			for got.kind != "restarted" {
				select {
				case got = <-sink.events:
					told = append(told, got.kind+" "+got.state)
				case <-time.After(10 * time.Second):
					t.Fatal("not restarted")
				}
			}
			if got.moveLost != c.lost || got.planLost != "" || got.newSession {
				t.Errorf("restarted: %+v", got)
			}
			if !slices.Contains(told, "moved "+to) || slices.Contains(told, "session-moved "+session+" > "+want) != (c.lost == "") {
				t.Errorf("told %q", told)
			}
			if startedIn(dir, "2") != to || tab.SessionFile() != want || tab.Cwd() != to {
				t.Errorf("in %s, on %s", startedIn(dir, "2"), tab.SessionFile())
			}
			if args := launchedProfile(t, dir, 2); !strings.Contains(args, `"--resume" `+strconv.Quote(session)) || !strings.Contains(args, `"--approval-mode" "write"`) {
				t.Errorf("started with %s", args)
			}
			if got := prompts(dir, 2); !slices.Equal(got, []string{"/move " + to, "/plan on"}) {
				t.Errorf("omp was told %q", got)
			}
			// omp's word for it is not of the conversation.
			prompt(t, tab, "ping me")
			if _, err := tab.Call(context.Background(), "ping", nil); err != nil {
				t.Fatal(err)
			}
			for {
				f := <-sink.frames
				if strings.Contains(f, "Moved to") || strings.Contains(f, "Cannot move") {
					t.Errorf("relayed %s", f)
				}
				if strings.Contains(f, "pong") {
					break
				}
			}
			// Later starts are as any other.
			crash(t, tab)
			sink.next(t, "restarting")
			sink.next(t, "restarted")
			if got := prompts(dir, 3); slices.Contains(got, "/move "+to) {
				t.Errorf("moved again: %q", got)
			}
		})
	}
}

func TestStartRelocates(t *testing.T) {
	opts, dir := fakeOptions(t)
	session := filepath.Join(dir, "a.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	opts.Cwd, opts.Resume, opts.Relocate = realDir(t), session, true
	sink := newTestSink()
	tab, err := Start(context.Background(), opts, sink)
	if err != nil {
		t.Fatal(err)
	}
	defer tab.Close()
	moved := filepath.Join(opts.Cwd, "a.jsonl")
	if e := sink.next(t, "session-moved"); e.state != session+" > "+moved || tab.SessionFile() != moved || tab.MoveLost != "" {
		t.Errorf("told %q, on %s, %q", e.state, tab.SessionFile(), tab.MoveLost)
	}
	opts.Cwd = filepath.Join(opts.Cwd, "no")
	if _, err := Start(context.Background(), opts, sink); !isGone(err) || launches(t, dir) != 1 {
		t.Errorf("in a folder that is gone: %v, %d started", err, launches(t, dir))
	}
}
