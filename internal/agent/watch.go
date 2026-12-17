package agent

import (
	"context"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
)

// WatchTiming sets how WatchSessions batches changes.
type WatchTiming struct {
	// Quiet is how long the folders stay unchanged before a refresh.
	Quiet time.Duration
	// MaxWait bounds the wait while changes keep coming (a session being
	// written): a refresh happens at most that long after the first change.
	MaxWait time.Duration
	// Sweep refreshes on its own every so often, for changes the watcher
	// missed.
	Sweep time.Duration
}

// WatchSessions refreshes idx when the session folders change and calls
// onChange after each refresh that changed the list, the first one
// included. It watches each profile's sessions folder and its project
// folders, and returns when ctx ends. Without a file watcher it still
// refreshes every Sweep.
func WatchSessions(ctx context.Context, idx *SessionIndex, timing WatchTiming, onChange func()) {
	w, err := fsnotify.NewWatcher()
	var events chan fsnotify.Event
	var errs chan error
	if err == nil {
		defer w.Close()
		events, errs = w.Events, w.Errors
	}
	watched := map[string]bool{}
	// watch follows the folders the last refresh listed, as projects and
	// profiles come and go, and reports whether it added one.
	watch := func() bool {
		if w == nil {
			return false
		}
		added := false
		dirs := map[string]bool{}
		for _, d := range idx.Dirs() {
			dirs[d] = true
			if !watched[d] && w.Add(d) == nil {
				watched[d] = true
				added = true
			}
		}
		for d := range watched {
			if !dirs[d] {
				_ = w.Remove(d)
				delete(watched, d)
			}
		}
		return added
	}
	refresh := func() {
		changed := idx.Refresh()
		// A file written in a new folder before its watch was added has no
		// event: a second refresh reads it.
		if watch() && idx.Refresh() {
			changed = true
		}
		if changed {
			onChange()
		}
	}
	refresh()

	d := newDebouncer(timing.Quiet, timing.MaxWait)
	defer d.timer.Stop()
	sweep := time.NewTicker(timing.Sweep)
	defer sweep.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case ev, ok := <-events:
			if !ok {
				events = nil
				continue
			}
			if relevant(ev) {
				d.poke(time.Now())
			}
		case _, ok := <-errs:
			if !ok {
				errs = nil
				continue
			}
			// Typically an overflow: events were lost.
			d.poke(time.Now())
		case <-d.timer.C:
			d.fired()
			refresh()
		case <-sweep.C:
			refresh()
		}
	}
}

// relevant reports whether an event may change the list: a session file, or
// a folder created, removed or renamed (a project, an artifacts folder).
func relevant(ev fsnotify.Event) bool {
	if ev.Op == fsnotify.Chmod {
		return false
	}
	return strings.HasSuffix(ev.Name, ".jsonl") || ev.Has(fsnotify.Create) || ev.Has(fsnotify.Remove) || ev.Has(fsnotify.Rename)
}

// debouncer fires quiet after the last poke, or maxWait after the first one
// when pokes keep coming.
type debouncer struct {
	quiet, maxWait time.Duration
	timer          *time.Timer
	first          time.Time
	pending        bool
}

func newDebouncer(quiet, maxWait time.Duration) *debouncer {
	t := time.NewTimer(time.Hour)
	t.Stop()
	return &debouncer{quiet: quiet, maxWait: maxWait, timer: t}
}

func (d *debouncer) poke(now time.Time) {
	if !d.pending {
		d.pending = true
		d.first = now
	}
	wait := min(d.quiet, max(d.first.Add(d.maxWait).Sub(now), 0))
	d.timer.Reset(wait)
}

// fired is called when the timer fires: the next poke starts a new wait.
func (d *debouncer) fired() {
	d.pending = false
}
