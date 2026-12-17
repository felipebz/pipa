package agent

import (
	"context"
	"fmt"
	"testing"
	"time"
)

func TestDebouncerWaitsForQuiet(t *testing.T) {
	d := newDebouncer(80*time.Millisecond, time.Second)
	start := time.Now()
	for range 4 {
		d.poke(time.Now())
		time.Sleep(30 * time.Millisecond)
	}
	<-d.timer.C
	d.fired()
	// The last poke came at about 90ms; quiet ends 80ms after it.
	if took := time.Since(start); took < 150*time.Millisecond {
		t.Errorf("fired after %v, before the folders were quiet", took)
	}
	select {
	case <-d.timer.C:
		t.Error("fired twice")
	case <-time.After(150 * time.Millisecond):
	}
}

func TestDebouncerBoundsTheWait(t *testing.T) {
	d := newDebouncer(80*time.Millisecond, 200*time.Millisecond)
	start := time.Now()
	stop := time.After(time.Second)
	fired := time.Duration(0)
loop:
	for {
		select {
		case <-d.timer.C:
			fired = time.Since(start)
			break loop
		case <-stop:
			break loop
		case <-time.After(20 * time.Millisecond):
			d.poke(time.Now())
		}
	}
	if fired == 0 || fired > 600*time.Millisecond {
		t.Fatalf("changes every 20ms: fired after %v, want about 200ms", fired)
	}
}

func TestWatchSessionsBatchesChanges(t *testing.T) {
	fakeHome(t)
	dir := AgentDir("")
	writeSession(t, dir, "-p", "first.jsonl", "first", "/p", "hi", time.Now())
	x := NewSessionIndex()
	changes := make(chan int, 10)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		WatchSessions(ctx, x, WatchTiming{Quiet: 150 * time.Millisecond, MaxWait: 2 * time.Second, Sweep: time.Hour}, func() { changes <- len(x.List(0)) })
	}()
	defer func() {
		cancel()
		<-done
	}()
	wait := func(what string) int {
		t.Helper()
		select {
		case n := <-changes:
			return n
		case <-time.After(5 * time.Second):
			t.Fatalf("%s: no change reported", what)
			return 0
		}
	}
	if n := wait("start"); n != 1 {
		t.Fatalf("start: %d sessions", n)
	}
	// Five sessions written at once, one of them in a new project folder:
	// one refresh.
	for i := range 4 {
		writeSession(t, dir, "-p", fmt.Sprintf("s%d.jsonl", i), fmt.Sprint(i), "/p", "hi", time.Now())
	}
	writeSession(t, dir, "-q", "q.jsonl", "q", "/q", "hi", time.Now())
	if n := wait("burst"); n != 6 {
		t.Fatalf("after the burst: %d sessions, want 6", n)
	}
	select {
	case n := <-changes:
		t.Fatalf("a second refresh for the same burst (%d sessions)", n)
	case <-time.After(500 * time.Millisecond):
	}
	// The new project folder is watched too.
	writeSession(t, dir, "-q", "q2.jsonl", "q2", "/q", "hi", time.Now())
	if n := wait("new folder"); n != 7 {
		t.Fatalf("after a session in the new folder: %d sessions, want 7", n)
	}
}
