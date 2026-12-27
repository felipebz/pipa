package main

import (
	"context"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// SearchBatch carries results of search ID; the last batch has Done set.
type SearchBatch struct {
	ID      int                  `json:"id"`
	Results []agent.SearchResult `json:"results"`
	Done    bool                 `json:"done"`
	// Elapsed is the time the search took so far, ms.
	Elapsed int64 `json:"elapsed"`
}

// SearchScope picks the conversations searched, as the list's filters do.
type SearchScope struct {
	// Folder, when set, keeps the conversations of that folder, and Bucket
	// those omp keeps in that sessions folder.
	Folder string `json:"folder"`
	Bucket string `json:"bucket"`
	// Family are the sessions folders of its other checkouts (SessionFamily),
	// whose conversations are kept too.
	Family []string `json:"family"`
	// Profile keeps one profile's conversations ("" is the default one).
	Profile    string `json:"profile"`
	AnyProfile bool   `json:"anyProfile"`
}

// Search limits: the matches shown per conversation and the conversations
// shown.
const (
	searchPerSession  = 3
	searchMaxSessions = 60
)

// searchRun is the search in progress of each owner (the sidebar, the
// folder screen): a new one cancels the owner's last, not another's.
type searchRun struct {
	mu     sync.Mutex
	cancel map[string]context.CancelFunc
}

func (r *searchRun) start(owner string) context.Context {
	r.mu.Lock()
	defer r.mu.Unlock()
	if c := r.cancel[owner]; c != nil {
		c()
	}
	if r.cancel == nil {
		r.cancel = map[string]context.CancelFunc{}
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.cancel[owner] = cancel
	return ctx
}

func (r *searchRun) stop(owner string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if c := r.cancel[owner]; c != nil {
		c()
		delete(r.cancel, owner)
	}
}

// SearchSessions looks for query in the messages of the saved conversations
// in scope, newest first, and sends the results as pipa:search events
// tagged with id. It cancels owner's search before it.
func (s *OmpService) SearchSessions(id int, owner, query string, scope SearchScope) {
	ctx := s.search.start(owner)
	go func() {
		start := time.Now()
		emit := func(b SearchBatch) {
			b.ID, b.Elapsed = id, time.Since(start).Milliseconds()
			if app := application.Get(); app != nil && ctx.Err() == nil {
				app.Event.Emit("pipa:search", b)
			}
		}
		var list []agent.SessionSummary
		for _, x := range s.sessions.List(0) {
			if scope.covers(x) {
				list = append(list, x)
			}
		}
		opt := agent.SearchOptions{PerSession: searchPerSession, MaxSessions: searchMaxSessions, Workers: min(runtime.NumCPU(), 8)}
		_ = agent.Search(ctx, list, query, opt, func(r agent.SearchResult) {
			emit(SearchBatch{Results: []agent.SearchResult{r}})
		})
		emit(SearchBatch{Done: true})
	}()
}

// CancelSearch stops owner's search in progress.
func (s *OmpService) CancelSearch(owner string) {
	s.search.stop(owner)
}

func (sc SearchScope) covers(x agent.SessionSummary) bool {
	if !sc.AnyProfile && x.Profile != sc.Profile {
		return false
	}
	if sc.Folder == "" {
		return true
	}
	dir := filepath.Dir(x.File)
	return samePath(x.Cwd, sc.Folder) || samePath(dir, sc.Bucket) || slices.ContainsFunc(sc.Family, func(d string) bool { return samePath(dir, d) })
}

// samePath compares paths as the UI does (paths.ts): on Windows without case
// and with either slash.
func samePath(a, b string) bool {
	if a == "" || b == "" {
		return false
	}
	a, b = filepath.Clean(a), filepath.Clean(b)
	if runtime.GOOS == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}
