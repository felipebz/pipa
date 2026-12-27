package main

import (
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// CloseRequested asks the UI whether the window may close.
type CloseRequested struct{}

// closeGate holds the main window open while the UI asks whether to close
// it: the UI knows which conversations are still working, the window does not.
type closeGate struct {
	// quitting lets the window close: the UI confirmed, or nothing was working.
	quitting atomic.Bool
	// asked is when the last request went to the UI, 0 once the UI saw it.
	asked atomic.Int64
}

// unansweredFor is how long the UI may leave a close request unseen. Past
// it the UI is taken for hung, and closing again closes the window, so a
// broken page never keeps the app open.
const unansweredFor = 3 * time.Second

// allow reports whether the window may close now; when not, the caller
// cancels the close and asks the UI.
func (g *closeGate) allow(now time.Time) bool {
	if g.quitting.Load() {
		return true
	}
	if t := g.asked.Load(); t != 0 {
		return now.Sub(time.Unix(0, t)) > unansweredFor
	}
	g.asked.Store(now.UnixNano())
	return false
}

// mayClose reports whether pipa may close now, and asks the UI when it may not.
func (s *OmpService) mayClose() bool {
	if s.closing.allow(time.Now()) {
		return true
	}
	// Quitting is asked on the main thread, which the event may need.
	go application.Get().Event.Emit("pipa:close-requested", CloseRequested{})
	return false
}

// CloseSeen tells that the UI received a close request: it now asks the
// user or quits itself.
func (s *OmpService) CloseSeen() {
	s.closing.asked.Store(0)
}

// Quit closes the app, its conversations with it.
func (s *OmpService) Quit() {
	s.closing.quitting.Store(true)
	s.rememberWindow()
	application.Get().Quit()
}
