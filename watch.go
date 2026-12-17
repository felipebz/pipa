package main

import (
	"context"
	"os"
	"path/filepath"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// SessionsChanged tells the UI the list of saved conversations changed.
type SessionsChanged struct{}

// cacheDir is where pipa keeps what it can rebuild.
func cacheDir() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "pipa")
}

// sessionsCache is where the list of conversations is kept between runs, so
// the first list reads only the sessions that changed since.
func sessionsCache() string {
	return filepath.Join(cacheDir(), "sessions.json")
}

// saveEvery spaces the writes of the sessions cache while a conversation
// keeps changing it.
const saveEvery = 30 * time.Second

func (s *OmpService) watchSessions(ctx context.Context) {
	timing := agent.WatchTiming{Quiet: 300 * time.Millisecond, MaxWait: 2 * time.Second, Sweep: 5 * time.Minute}
	var saved time.Time
	agent.WatchSessions(ctx, s.sessions, timing, func() {
		if app := application.Get(); app != nil {
			app.Event.Emit("pipa:sessions", SessionsChanged{})
		}
		if time.Since(saved) > saveEvery {
			saved = time.Now()
			_ = s.sessions.Save(sessionsCache())
		}
	})
}
