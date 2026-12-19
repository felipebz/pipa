package main

import (
	"context"
	"errors"
	"os"
	"sync"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// ompUpdates runs omp's update checks and installs, one at a time; see
// agent.Updater. omp's own update.auto runs only in its interactive mode.
type ompUpdates struct {
	mu sync.Mutex
	// busy: a pass or an install runs; step and target say what it does.
	busy   bool
	step   string
	target string
	// started: the pass at start ran, or was found not due.
	started bool
}

// OmpUpdateStatus is what the settings' About section and the update notice
// show; the UI gets it again as pipa:omp-update whenever it changes.
type OmpUpdateStatus struct {
	// Disabled: PIPA_OMP points at an omp of its own, which pipa leaves alone.
	Disabled bool `json:"disabled"`
	// Running is the step in progress: "check", "update", "" for none.
	Running string `json:"running"`
	// Target is the version an update in progress installs.
	Target string `json:"target"`
	// Last is the outcome of the last check or install, nil before the first.
	Last *agent.UpdateCheck `json:"last"`
}

// devOmp reports whether PIPA_OMP points at an omp of its own, a
// development build most likely: pipa neither checks nor updates it.
func devOmp() bool {
	return os.Getenv("PIPA_OMP") != ""
}

func (s *OmpService) updater() agent.Updater {
	return agent.Updater{Executable: s.ompExecutable()}
}

// StartOmpUpdates is called once the UI listens to pipa:omp-update. The
// first call starts the pass at start in the background, which runs only
// when the last one is old enough; each returns the status as it is.
func (s *OmpService) StartOmpUpdates() OmpUpdateStatus {
	r := &s.updates
	r.mu.Lock()
	first := !r.started
	r.started = true
	r.mu.Unlock()
	if first {
		last := s.lastUpdate()
		_ = s.updateInBackground(func(u agent.Updater, step agent.UpdateStep) (agent.UpdateCheck, bool) {
			return u.Pass(context.Background(), last, time.Now(), false, step)
		})
	}
	return s.ompUpdateStatus()
}

// OmpUpdateStatus returns the update status as it is now.
func (s *OmpService) OmpUpdateStatus() OmpUpdateStatus {
	return s.ompUpdateStatus()
}

// CheckOmpUpdate runs a pass now, whenever the last one ran, in the background:
// a check and, with update.auto on, the install of what it finds.
func (s *OmpService) CheckOmpUpdate() error {
	return s.updateInBackground(func(u agent.Updater, step agent.UpdateStep) (agent.UpdateCheck, bool) {
		return u.Pass(context.Background(), nil, time.Now(), true, step)
	})
}

// InstallOmpUpdate installs, in the background, the version the last check found.
func (s *OmpService) InstallOmpUpdate() error {
	last := s.lastUpdate()
	if last == nil || last.Result != agent.UpdateAvailable {
		return errors.New("no omp update was found")
	}
	return s.updateInBackground(func(u agent.Updater, step agent.UpdateStep) (agent.UpdateCheck, bool) {
		step("update", last.Version)
		return u.Install(context.Background(), last.Version), true
	})
}

// OmpAutoUpdate reads omp's update.auto in the default profile.
func (s *OmpService) OmpAutoUpdate() (bool, error) {
	return s.updater().AutoUpdate(context.Background())
}

// SetOmpAutoUpdate writes omp's update.auto in the default profile.
func (s *OmpService) SetOmpAutoUpdate(on bool) error {
	return s.updater().SetAutoUpdate(context.Background(), on)
}

// updateInBackground runs work unless something runs already, saves what it
// ran to and tells the UI each step.
func (s *OmpService) updateInBackground(work func(agent.Updater, agent.UpdateStep) (agent.UpdateCheck, bool)) error {
	if devOmp() {
		return errors.New("PIPA_OMP points at an omp pipa does not update")
	}
	r := &s.updates
	r.mu.Lock()
	if r.busy {
		r.mu.Unlock()
		return errors.New("an omp update is running")
	}
	r.busy = true
	r.mu.Unlock()
	go func() {
		step := func(name, version string) {
			r.mu.Lock()
			r.step, r.target = name, version
			r.mu.Unlock()
			s.emitUpdate()
		}
		// Not stopped at exit: an installer cut off halfway could leave omp broken.
		c, ran := work(s.updater(), step)
		if ran {
			s.state.mu.Lock()
			s.state.OmpUpdate = &c
			s.state.save()
			s.state.mu.Unlock()
		}
		r.mu.Lock()
		r.busy, r.step, r.target = false, "", ""
		r.mu.Unlock()
		if ran {
			s.emitUpdate()
		}
	}()
	return nil
}

func (s *OmpService) lastUpdate() *agent.UpdateCheck {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	if s.state.OmpUpdate == nil {
		return nil
	}
	c := *s.state.OmpUpdate
	return &c
}

func (s *OmpService) ompUpdateStatus() OmpUpdateStatus {
	r := &s.updates
	r.mu.Lock()
	st := OmpUpdateStatus{Disabled: devOmp(), Running: r.step, Target: r.target}
	r.mu.Unlock()
	st.Last = s.lastUpdate()
	return st
}

func (s *OmpService) emitUpdate() {
	application.Get().Event.Emit("pipa:omp-update", s.ompUpdateStatus())
}
