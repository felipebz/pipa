//go:build !windows

package sysenv

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// shellScript is a shell that is `body` before it runs its -c command as sh would.
func shellScript(t *testing.T, body string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), "fakesh")
	// "$@" is -l -i -c <command>
	if err := os.WriteFile(p, []byte("#!/bin/sh\n"+body+"\nshift 3\nexec /bin/sh -c \"$1\"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestLoginPathIgnoresWhatTheRcFilesPrint(t *testing.T) {
	sh := shellScript(t, `echo "Welcome back"; echo "PATH=/not/this"; printf '%s' '$'; export PATH="/home/u/.local/bin:/usr/bin"`)
	got, err := loginPath(sh, []string{"PATH=/usr/bin"}, 5*time.Second)
	if err != nil || got != "/home/u/.local/bin:/usr/bin" {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestLoginPathGivesUpWhenTheShellTakesTooLong(t *testing.T) {
	// The sleep is a child that keeps the output open after the shell is killed.
	sh := shellScript(t, `sleep 30`)
	start := time.Now()
	if got, err := loginPath(sh, []string{"PATH=/usr/bin:/bin"}, 300*time.Millisecond); err == nil {
		t.Fatalf("got %q, want an error", got)
	}
	if d := time.Since(start); d > 3*time.Second {
		t.Fatalf("took %s", d)
	}
}

func TestLoginPathFailsWithoutAPath(t *testing.T) {
	if _, err := loginPath(shellScript(t, `exit 3`), []string{"PATH=/usr/bin:/bin"}, 5*time.Second); err == nil {
		t.Fatal("want an error from a shell that prints nothing")
	}
	if _, err := loginPath("/no/such/shell", nil, 5*time.Second); err == nil {
		t.Fatal("want an error from a missing shell")
	}
}

func TestBetween(t *testing.T) {
	for _, c := range []struct {
		in, want string
		ok       bool
	}{
		{"junk@@/a:/b\n@@more", "/a:/b", true},
		{"@@/a@@", "/a", true},
		{"no marks", "", false},
		{"@@/a only one", "", false},
		{"@@\n@@", "", false},
	} {
		if got, ok := between(c.in, "@@"); got != c.want || ok != c.ok {
			t.Errorf("between(%q) = %q, %v; want %q, %v", c.in, got, ok, c.want, c.ok)
		}
	}
}

func TestUnionPutsTheShellsEntriesFirstWithoutRepeats(t *testing.T) {
	got := union("/home/u/.local/bin:/usr/bin::/usr/bin", "/usr/bin:/bin:/home/u/.local/bin:/snap/bin")
	if want := "/home/u/.local/bin:/usr/bin:/bin:/snap/bin"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestEnvironUsesTheShellsPathOnceItIsRead(t *testing.T) {
	t.Setenv("APPIMAGE", "")
	t.Setenv("PATH", "/usr/bin:/bin")
	defer func(a bool, r chan struct{}, p string) { started.Store(a); resolved = r; loginPATH = p }(started.Load(), resolved, loginPATH)
	resolved = make(chan struct{})
	started.Store(true)
	done := make(chan []string)
	go func() { done <- Environ() }()
	select {
	case <-done:
		t.Fatal("Environ did not wait for the shell")
	case <-time.After(50 * time.Millisecond):
	}
	loginPATH = "/home/u/.local/bin:/usr/bin"
	close(resolved)
	var path string
	for _, kv := range <-done {
		if v, ok := cutPrefix(kv, "PATH="); ok {
			path = v
		}
	}
	if want := "/home/u/.local/bin:/usr/bin:/bin"; path != want {
		t.Fatalf("PATH %q, want %q", path, want)
	}
}

func TestEnvironFromAnAppImageHasNoneOfItsEntriesInThePath(t *testing.T) {
	const dir = "/tmp/.mount_pipaAb12"
	t.Setenv("APPIMAGE", "/x.AppImage")
	t.Setenv("APPDIR", dir)
	t.Setenv("PATH", dir+"/usr/bin:/usr/bin")
	defer func(a bool, r chan struct{}, p string) { started.Store(a); resolved = r; loginPATH = p }(started.Load(), resolved, loginPATH)
	resolved = make(chan struct{})
	close(resolved)
	started.Store(true)
	loginPATH = dir + "/usr/bin:/home/u/.local/bin:/usr/bin"
	for _, kv := range Environ() {
		if v, ok := cutPrefix(kv, "PATH="); ok && v != "/home/u/.local/bin:/usr/bin" {
			t.Fatalf("PATH %q", v)
		}
	}
}

func cutPrefix(s, p string) (string, bool) {
	if len(s) >= len(p) && s[:len(p)] == p {
		return s[len(p):], true
	}
	return "", false
}

func TestLookPathFindsWhatOnlyTheShellsPathHas(t *testing.T) {
	t.Setenv("APPIMAGE", "")
	shellDir, sysDir := t.TempDir(), t.TempDir()
	for _, f := range []string{filepath.Join(shellDir, "uv-only-in-shell"), filepath.Join(sysDir, "on-both-paths")} {
		if err := os.WriteFile(f, []byte("#!/bin/sh\n"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", sysDir)
	defer func(a bool, r chan struct{}, p string) { started.Store(a); resolved = r; loginPATH = p }(started.Load(), resolved, loginPATH)
	resolved = make(chan struct{})
	started.Store(true)
	type result struct {
		p   string
		err error
	}
	done := make(chan result)
	go func() { p, err := LookPath("uv-only-in-shell"); done <- result{p, err} }()
	select {
	case <-done:
		t.Fatal("LookPath did not wait for the shell")
	case <-time.After(50 * time.Millisecond):
	}
	loginPATH = shellDir
	close(resolved)
	if r := <-done; r.err != nil || r.p != filepath.Join(shellDir, "uv-only-in-shell") {
		t.Fatalf("got %q, %v", r.p, r.err)
	}
	if p, err := LookPath("on-both-paths"); err != nil || p != filepath.Join(sysDir, "on-both-paths") {
		t.Fatalf("the system's PATH is still searched: %q, %v", p, err)
	}
	if _, err := LookPath("nowhere-at-all"); err == nil {
		t.Fatal("found a program that is in no PATH")
	}
}
