package main

import (
	"testing"
	"time"
)

func TestCloseGate(t *testing.T) {
	var g closeGate
	now := time.Now()
	if g.allow(now) {
		t.Fatal("first close went through without asking the UI")
	}
	if g.allow(now.Add(time.Second)) {
		t.Fatal("a second close while the UI still answers went through")
	}
	// The UI saw the request and asked the user, who closes again later: ask again.
	g.asked.Store(0)
	if g.allow(now.Add(time.Minute)) {
		t.Fatal("close after the UI answered went through without asking")
	}
	// The UI never saw that request: it hangs, and closing again closes.
	if !g.allow(now.Add(time.Minute + unansweredFor + time.Second)) {
		t.Fatal("a hung UI kept the window open")
	}
	var quit closeGate
	quit.quitting.Store(true)
	if !quit.allow(now) {
		t.Fatal("Quit did not let the window close")
	}
}
