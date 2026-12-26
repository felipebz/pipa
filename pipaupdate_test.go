package main

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/agent"
)

func TestPipaUpdate(t *testing.T) {
	was := version
	t.Cleanup(func() { version = was })
	version = "1.2.0"
	tag, status, asked := "v1.2.0", http.StatusOK, 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked++
		w.WriteHeader(status)
		fmt.Fprintf(w, `{"tag_name":%q}`, tag)
	}))
	defer srv.Close()
	url := latestReleaseURL
	t.Cleanup(func() { latestReleaseURL = url })
	latestReleaseURL = srv.URL

	s := &OmpService{state: &persisted{path: filepath.Join(t.TempDir(), "state.json")}}
	now := time.Now()
	check := func(what string, force bool, after time.Duration, wantAsked int, result, notice string) PipaUpdateStatus {
		t.Helper()
		now, asked = now.Add(after), 0
		st := s.checkPipaUpdate(force, now)
		got := ""
		if st.Last != nil {
			got = st.Last.Result
		}
		if asked != wantAsked || got != result || st.Notice != notice {
			t.Errorf("%s: asked %d times, %q, notice %q; want %d, %q, %q", what, asked, got, st.Notice, wantAsked, result, notice)
		}
		return st
	}

	check("the first time", false, 0, 1, agent.UpdateCurrent, "")
	tag = "v1.10.0"
	check("the same day", false, 23*time.Hour, 0, agent.UpdateCurrent, "")
	st := check("a day later", false, time.Hour, 1, agent.UpdateAvailable, "1.10.0")
	if st.URL != "https://github.com/felipebz/pipa/releases/tag/v1.10.0" || st.Last.Version != "1.10.0" {
		t.Errorf("%+v", st)
	}

	// A failure keeps what was found, and is tried again sooner.
	status = http.StatusForbidden
	check("no answer", false, 24*time.Hour, 1, agent.UpdateFailed, "1.10.0")
	check("right after a failure", false, 10*time.Minute, 0, agent.UpdateFailed, "1.10.0")
	check("an hour after a failure", false, time.Hour, 1, agent.UpdateFailed, "1.10.0")
	status = http.StatusOK
	check("asked for", true, 0, 1, agent.UpdateAvailable, "1.10.0")

	// Closed, only a newer version shows; About still links to it.
	s.DismissPipaUpdate("1.10.0")
	if st := check("closed", true, 0, 1, agent.UpdateAvailable, ""); st.URL == "" {
		t.Error("no link to the version found")
	}
	tag = "v1.11.0"
	check("a newer one", true, 0, 1, agent.UpdateAvailable, "1.11.0")

	off, on := false, true
	s.SetPreferences(PreferencesChange{CheckUpdates: &off})
	check("off", false, 48*time.Hour, 0, agent.UpdateAvailable, "")
	check("off, but asked for", true, 0, 1, agent.UpdateAvailable, "")
	s.SetPreferences(PreferencesChange{CheckUpdates: &on})

	// A tag that is no version does not reach the link.
	tag = "v9.9.9/../../evil"
	check("an odd tag", true, 0, 1, agent.UpdateFailed, "1.11.0")

	// Updated since: nothing to tell, before any other check.
	tag = "v1.11.0"
	check("found", true, 0, 1, agent.UpdateAvailable, "1.11.0")
	version = "1.11.0"
	if st := check("updated", false, time.Minute, 0, agent.UpdateCurrent, ""); st.URL != "" {
		t.Errorf("links to itself: %+v", st)
	}
	// A clock that went back does not stop the checks.
	check("the clock back", false, -72*time.Hour, 1, agent.UpdateCurrent, "")
}
