package main

import (
	"fmt"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// The UI decides when a tab needs you (frontend/src/lib/attention.ts); this
// side shows it outside the window: a system notification, the taskbar entry
// and the window title.

// NotifySettings chooses what notifies while the window is in the background.
// The sidebar marks and the title count always show.
type NotifySettings struct {
	Enabled bool `json:"enabled"`
	Done    bool `json:"done"`
	Waiting bool `json:"waiting"`
	Error   bool `json:"error"`
}

var defaultNotifySettings = NotifySettings{Enabled: true, Done: true, Waiting: true, Error: true}

// TabActivated asks the UI to show a tab: its notification was clicked.
type TabActivated struct {
	Tab string `json:"tab"`
}

// FocusChanged reports that the window gained or lost focus.
type FocusChanged struct {
	Focused bool `json:"focused"`
}

// notifier is the platform side of attention.
type notifier interface {
	// notify shows a notification for a tab, in place of the tab's previous one.
	notify(tab, title, body string) error
	// withdraw removes the tab's notification if it still shows.
	withdraw(tab string)
	// attention makes the taskbar entry ask for attention, or stop asking.
	attention(on bool)
	// badge shows n on the taskbar entry where the desktop supports it; 0 hides it.
	badge(n int)
}

// attach wires attention to the window: focus changes go to the UI and end
// the taskbar request; a clicked notification brings the window up and asks
// the UI to show its tab.
func (s *OmpService) attach(app *application.App, win *application.WebviewWindow) {
	s.win = win
	s.notes = newNotifier(app, win, func(tab string) {
		app.Event.Emit("pipa:activate-tab", TabActivated{Tab: tab})
	})
	focus := func(focused bool) {
		if focused {
			s.notes.attention(false)
		}
		app.Event.Emit("pipa:focus", FocusChanged{Focused: focused})
	}
	win.OnWindowEvent(events.Common.WindowFocus, func(*application.WindowEvent) { focus(true) })
	win.OnWindowEvent(events.Common.WindowLostFocus, func(*application.WindowEvent) { focus(false) })
}

// WindowFocused reports whether the window has the keyboard focus.
func (s *OmpService) WindowFocused() bool {
	return s.win != nil && s.win.IsFocused()
}

func (s *OmpService) NotifySettings() NotifySettings {
	return s.state.notifySettings()
}

func (s *OmpService) SetNotifySettings(n NotifySettings) {
	s.state.setNotifySettings(n)
}

// Notify shows a system notification for a tab; clicking it shows the tab.
func (s *OmpService) Notify(tab, title, body string) error {
	if s.notes == nil {
		return nil
	}
	return s.notes.notify(tab, title, body)
}

// Withdraw removes a tab's notification: you looked at the tab.
func (s *OmpService) Withdraw(tab string) {
	if s.notes != nil {
		s.notes.withdraw(tab)
	}
}

// RequestAttention makes the taskbar entry ask for attention until the window
// gets the focus.
func (s *OmpService) RequestAttention() {
	if s.notes != nil && !s.WindowFocused() {
		s.notes.attention(true)
	}
}

// SetPending shows how many tabs need you: "(2) pipa" in the title, and a
// count on the taskbar entry where the desktop shows one.
func (s *OmpService) SetPending(n int) {
	if s.win == nil {
		return
	}
	title := "pipa"
	if n > 0 {
		title = fmt.Sprintf("(%d) pipa", n)
	}
	s.win.SetTitle(title)
	s.notes.badge(n)
}

func (p *persisted) notifySettings() NotifySettings {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.Notify == nil {
		return defaultNotifySettings
	}
	return *p.Notify
}

func (p *persisted) setNotifySettings(n NotifySettings) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.Notify = &n
	p.save()
}
