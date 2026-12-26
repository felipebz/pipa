package main

import (
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// The window's size the first time, when the screen has room for it.
const defaultWidth, defaultHeight = 1360, 860

// windowSize is the window's size kept between runs. Its position is not:
// Wayland does not let an app place its window, so it opens centred.
type windowSize struct {
	Width     int  `json:"width"`
	Height    int  `json:"height"`
	Maximised bool `json:"maximised,omitempty"`
}

// fitWindow is the size to open the window with in a screen's work area:
// the saved size, else the default, never larger than the work area. The
// default also leaves a margin around it, so a first window never fills a
// small screen. An unknown work area (zero) limits nothing.
func fitWindow(saved *windowSize, area application.Rect) (int, int) {
	w, h := defaultWidth, defaultHeight
	maxW, maxH := area.Width, area.Height
	if saved != nil && saved.Width > 0 && saved.Height > 0 {
		w, h = saved.Width, saved.Height
	} else {
		maxW, maxH = maxW*9/10, maxH*9/10
	}
	if maxW > 0 {
		w = min(w, maxW)
	}
	if maxH > 0 {
		h = min(h, maxH)
	}
	return w, h
}

// screenArea is the primary screen's work area, zero when it is not known.
// On Linux Wails reads the screens as the app starts, beside showWindow, so
// they may take a moment; the window does not wait long for them.
func screenArea(app *application.App) application.Rect {
	for range 100 {
		if sc := app.Screen.GetPrimary(); sc != nil {
			return sc.WorkArea
		}
		time.Sleep(5 * time.Millisecond)
	}
	return application.Rect{}
}

// showWindow sizes the hidden window to the screen and the last run, then
// shows it. It runs once the app has started.
func (s *OmpService) showWindow(app *application.App, win *application.WebviewWindow) {
	saved := s.state.window()
	area := screenArea(app)
	w, h := fitWindow(saved, area)
	win.SetSize(w, h)
	win.Center()
	if saved != nil && saved.Maximised {
		win.Maximise()
	}
	win.Show()
	close(s.launches.shown)
}

// rememberWindow keeps the window's size for the next run. A maximised
// window keeps the size it had before, to go back to when unmaximised.
func (s *OmpService) rememberWindow() {
	if s.win == nil {
		return
	}
	next := windowSize{Maximised: s.win.IsMaximised()}
	if prev := s.state.window(); prev != nil {
		next.Width, next.Height = prev.Width, prev.Height
	}
	if !next.Maximised {
		next.Width, next.Height = s.win.Size()
	}
	s.state.setWindow(next)
}

func (p *persisted) window() *windowSize {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Window == nil {
		return nil
	}
	w := *p.Window
	return &w
}

func (p *persisted) setWindow(w windowSize) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.Window = &w
	p.save()
}
