package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/felipebz/pipa/internal/agent"
)

// pipa's own updates: it only tells that a new version is out, as how to
// install one depends on where this one came from (a package manager, the
// AppImage, the Windows setup).

const (
	// pipaCheckInterval is the least time between two checks pipa makes on
	// its own, pipaRetryInterval after one that failed.
	pipaCheckInterval = 24 * time.Hour
	pipaRetryInterval = time.Hour
	pipaCheckTimeout  = 20 * time.Second
	pipaReleases      = "https://github.com/felipebz/pipa/releases"
)

// latestReleaseURL answers with the last release published: no draft, no prerelease.
var latestReleaseURL = "https://api.github.com/repos/felipebz/pipa/releases/latest"

// pipaUpdate is what is kept of the checks.
type pipaUpdate struct {
	Last agent.UpdateCheck `json:"last"`
	// Latest is the newest version a check found: a later one that failed does not forget it.
	Latest string `json:"latest,omitempty"`
	// Dismissed is the version whose notice was closed: only a newer one shows again.
	Dismissed string `json:"dismissed,omitempty"`
}

// PipaUpdateStatus is what Settings > About and the notice show.
type PipaUpdateStatus struct {
	// Disabled: a development build, which does not check.
	Disabled bool `json:"disabled"`
	// Last is the outcome of the last check, nil before the first.
	Last *agent.UpdateCheck `json:"last"`
	// Notice is the new version to tell about, "" for none.
	Notice string `json:"notice"`
	// URL is the page of the newest version found, "" when this is it.
	URL string `json:"url"`
}

// CheckPipaUpdate looks for a new version of pipa: when one is due and the
// preference is on, or now with force. It returns the status after it.
func (s *OmpService) CheckPipaUpdate(force bool) PipaUpdateStatus {
	if !production {
		return PipaUpdateStatus{Disabled: true}
	}
	return s.checkPipaUpdate(force, time.Now())
}

func (s *OmpService) checkPipaUpdate(force bool, now time.Time) PipaUpdateStatus {
	// One at a time: the next finds the check just made.
	s.pipaCheck.Lock()
	defer s.pipaCheck.Unlock()
	s.state.mu.Lock()
	wanted := force || s.state.preferences().CheckUpdates && s.state.PipaUpdate.due(now)
	s.state.mu.Unlock()
	if !wanted {
		return s.pipaUpdateStatus()
	}
	latest, err := latestRelease(context.Background())
	c := agent.UpdateCheck{At: now.UnixMilli(), Result: agent.UpdateCurrent}
	switch {
	case err != nil:
		c.Result, c.Message = agent.UpdateFailed, err.Error()
	case agent.CompareVersions(latest, version) > 0:
		c.Result, c.Version = agent.UpdateAvailable, latest
	}
	s.state.mu.Lock()
	if s.state.PipaUpdate == nil {
		s.state.PipaUpdate = &pipaUpdate{}
	}
	s.state.PipaUpdate.Last = c
	if err == nil {
		s.state.PipaUpdate.Latest = latest
	}
	s.state.save()
	s.state.mu.Unlock()
	return s.pipaUpdateStatus()
}

// DismissPipaUpdate closes the notice of a version for good.
func (s *OmpService) DismissPipaUpdate(version string) {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	if s.state.PipaUpdate == nil {
		return
	}
	s.state.PipaUpdate.Dismissed = version
	s.state.save()
}

// due reports whether pipa may check again on its own.
func (u *pipaUpdate) due(now time.Time) bool {
	if u == nil {
		return true
	}
	wait := pipaCheckInterval
	if u.Last.Result == agent.UpdateFailed {
		wait = pipaRetryInterval
	}
	since := now.Sub(time.UnixMilli(u.Last.At))
	// A last check in the future is a clock that went back: it does not hold the next.
	return since < 0 || since >= wait
}

func (s *OmpService) pipaUpdateStatus() PipaUpdateStatus {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	u := s.state.PipaUpdate
	if u == nil {
		return PipaUpdateStatus{}
	}
	last := u.Last
	st := PipaUpdateStatus{Last: &last}
	if u.Latest == "" || agent.CompareVersions(u.Latest, version) <= 0 {
		// The version a check found is the one that runs now.
		if last.Result == agent.UpdateAvailable {
			last.Result, last.Version = agent.UpdateCurrent, ""
		}
		return st
	}
	st.URL = pipaReleases + "/tag/v" + u.Latest
	if u.Latest != u.Dismissed && s.state.preferences().CheckUpdates {
		st.Notice = u.Latest
	}
	return st
}

var releaseTag = regexp.MustCompile(`^v\d+\.\d+\.\d+$`)

// latestRelease asks GitHub for the version of pipa's last release.
func latestRelease(ctx context.Context) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, pipaCheckTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, latestReleaseURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "pipa/"+version)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("GitHub: %s", res.Status)
	}
	var release struct {
		Tag string `json:"tag_name"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&release); err != nil {
		return "", fmt.Errorf("GitHub: %w", err)
	}
	if !releaseTag.MatchString(release.Tag) {
		return "", fmt.Errorf("GitHub: unknown release %q", release.Tag)
	}
	return strings.TrimPrefix(release.Tag, "v"), nil
}
