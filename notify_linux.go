//go:build linux

package main

import (
	"log"
	"slices"
	"strings"
	"sync"

	"github.com/godbus/dbus/v5"
	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	notifyName  = "org.freedesktop.Notifications"
	notifyPath  = "/org/freedesktop/Notifications"
	launcherURI = "application://" + desktopID + ".desktop"
)

// linuxNotifier talks to the desktop over D-Bus: org.freedesktop.Notifications
// for notifications, and the Unity LauncherEntry signal, which the KDE and
// Dock-style task managers read, for the taskbar request and count. Wails'
// notification service sends neither the desktop-entry hint nor reads the
// activation token, so a click could not raise the window on Wayland.
type linuxNotifier struct {
	win      *application.WebviewWindow
	activate func(tab string)
	conn     *dbus.Conn

	mu     sync.Mutex
	ids    map[string]uint32 // tab → its notification
	tabs   map[uint32]string // notification → tab
	tokens map[uint32]string // activation tokens of clicked notifications
	urgent bool
	count  int
}

func newNotifier(_ *application.App, win *application.WebviewWindow, activate func(string)) notifier {
	n := &linuxNotifier{win: win, activate: activate, ids: map[string]uint32{}, tabs: map[uint32]string{}, tokens: map[uint32]string{}}
	conn, err := dbus.ConnectSessionBus()
	if err != nil {
		log.Printf("notifications off: %v", err)
		return n
	}
	n.conn = conn
	for _, member := range []string{"ActionInvoked", "ActivationToken", "NotificationClosed"} {
		if err := conn.AddMatchSignal(dbus.WithMatchInterface(notifyName), dbus.WithMatchMember(member)); err != nil {
			log.Printf("notification clicks off: %v", err)
		}
	}
	signals := make(chan *dbus.Signal, 16)
	conn.Signal(signals)
	go n.listen(signals)
	return n
}

func (n *linuxNotifier) notify(tab, title, body string) error {
	if n.conn == nil {
		return nil
	}
	server := n.conn.Object(notifyName, notifyPath)
	// Asked each time: another server may have taken over since.
	var caps []string
	_ = server.Call(notifyName+".GetCapabilities", 0).Store(&caps)
	n.mu.Lock()
	replaces := n.ids[tab]
	n.mu.Unlock()
	hints := map[string]dbus.Variant{
		// The server takes the app's name and icon from the .desktop file.
		"desktop-entry": dbus.MakeVariant(desktopID),
	}
	// "default" is the click on the notification itself; servers show no button for it.
	actions := []string{"default", ""}
	var id uint32
	err := server.
		Call(notifyName+".Notify", 0, "pipa", replaces, "pipa", title, plainBody(body, caps), actions, hints, int32(-1)).
		Store(&id)
	if err != nil {
		return err
	}
	n.mu.Lock()
	delete(n.tabs, replaces)
	n.ids[tab] = id
	n.tabs[id] = tab
	n.mu.Unlock()
	return nil
}

var markup = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

// plainBody is a notification's body for a server with caps to show as it is:
// one that takes markup would make bold, links and images of the agent's text.
func plainBody(body string, caps []string) string {
	if slices.Contains(caps, "body-markup") {
		return markup.Replace(body)
	}
	return body
}

func (n *linuxNotifier) withdraw(tab string) {
	n.mu.Lock()
	id, ok := n.ids[tab]
	n.mu.Unlock()
	if !ok || n.conn == nil {
		return
	}
	n.conn.Object(notifyName, notifyPath).Call(notifyName+".CloseNotification", 0, id)
}

func (n *linuxNotifier) attention(on bool) {
	n.mu.Lock()
	changed := n.urgent != on
	n.urgent = on
	n.mu.Unlock()
	if changed {
		n.launcher()
	}
}

func (n *linuxNotifier) badge(count int) {
	n.mu.Lock()
	changed := n.count != count
	n.count = count
	n.mu.Unlock()
	if changed {
		n.launcher()
	}
}

// launcher sends the taskbar entry's state.
func (n *linuxNotifier) launcher() {
	if n.conn == nil {
		return
	}
	n.mu.Lock()
	props := map[string]dbus.Variant{
		"urgent":        dbus.MakeVariant(n.urgent),
		"count":         dbus.MakeVariant(int64(n.count)),
		"count-visible": dbus.MakeVariant(n.count > 0),
	}
	n.mu.Unlock()
	if err := n.conn.Emit("/io/github/felipebz/pipa", "com.canonical.Unity.LauncherEntry.Update", launcherURI, props); err != nil {
		log.Printf("taskbar entry: %v", err)
	}
}

func (n *linuxNotifier) listen(signals <-chan *dbus.Signal) {
	for s := range signals {
		if len(s.Body) < 2 {
			continue
		}
		id, ok := s.Body[0].(uint32)
		if !ok {
			continue
		}
		switch s.Name {
		case notifyName + ".ActivationToken":
			// Sent before ActionInvoked: the token lets a Wayland compositor raise the window.
			if token, ok := s.Body[1].(string); ok {
				n.mu.Lock()
				if _, ours := n.tabs[id]; ours {
					n.tokens[id] = token
				}
				n.mu.Unlock()
			}
		case notifyName + ".ActionInvoked":
			n.mu.Lock()
			tab, ours := n.tabs[id]
			token := n.tokens[id]
			n.forget(id)
			n.mu.Unlock()
			if ours {
				n.raise(token)
				n.activate(tab)
			}
		case notifyName + ".NotificationClosed":
			n.mu.Lock()
			n.forget(id)
			n.mu.Unlock()
		}
	}
}

// forget drops a notification that is gone; the caller holds mu.
func (n *linuxNotifier) forget(id uint32) {
	if tab, ok := n.tabs[id]; ok && n.ids[tab] == id {
		delete(n.ids, tab)
	}
	delete(n.tabs, id)
	delete(n.tokens, id)
}

// raise brings the window to the front. On Wayland the compositor only
// lets a window take the focus with an activation token: the one the
// notification server handed over for the click, or the one of a later launch.
func (n *linuxNotifier) raise(token string) {
	application.InvokeSync(func() {
		if token != "" {
			setActivationToken(n.win.NativeWindow(), token)
		}
	})
	if n.win.IsMinimised() {
		n.win.Restore()
	}
	n.win.Focus()
}
