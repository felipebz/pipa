package main

import (
	"context"
	"fmt"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/schedule"
)

// The message a user had the agent schedule in a conversation (agent.ScheduleTool),
// one for each, kept in state.json by session file. This side has the clock and
// the record of what ran; the UI knows if the conversation is in a tab and free,
// wakes it and calls RunSchedule (frontend/src/lib/scheduler.svelte.ts).
//
// A run never goes out twice: the record moves on, on the disk, before the
// message is sent. One cut short in between is lost.

// savedSchedule is a schedule in state.json.
type savedSchedule struct {
	// ID is of this schedule, not of the one that takes its place.
	ID string `json:"id"`
	// Session is the id of the session, whose file may be another one later.
	Session string `json:"session"`
	Prompt  string `json:"prompt"`
	Every   int    `json:"every,omitempty"`
	Daily   string `json:"daily,omitempty"`
	// Next is when it runs next, or was to: late, it runs as soon as it can.
	Next time.Time `json:"next"`
	// Paused is why it does not run, "" when it does: pausedByUser and so on.
	Paused string `json:"paused,omitempty"`
	// Failures counts the runs that failed since one that did not.
	Failures int `json:"failures,omitempty"`
}

const (
	pausedByUser = "user"
	// pausedHeld: another omp has the conversation, and a run would go on in a copy.
	pausedHeld = "held"
	// pausedFailures: maxFailures runs in a row failed.
	pausedFailures = "failures"
	// pausedUnsent: it was to run once, and it is not known to have been sent.
	pausedUnsent = "unsent"

	maxFailures = 3
)

func (s *savedSchedule) rule() schedule.Rule { return schedule.Rule{Every: s.Every, Daily: s.Daily} }

func (s *savedSchedule) valid() bool {
	_, clock := schedule.Clock(s.Daily)
	return (clock || s.Daily == "") && (s.Every == 0 || s.Every >= agent.MinEvery) && s.ID != "" && s.Prompt != ""
}

// ScheduleInfo is a schedule as the UI shows it.
type ScheduleInfo struct {
	ID string `json:"id"`
	// File is the conversation's.
	File   string `json:"file"`
	Prompt string `json:"prompt"`
	Every  int    `json:"every"`
	Daily  string `json:"daily"`
	// Next is in milliseconds, as Date takes it.
	Next   int64  `json:"next"`
	Paused string `json:"paused"`
	// Due: it is to run now, once the conversation is free.
	Due bool `json:"due"`
}

// scheduleClock is what is not saved; the lock is that of persisted.
type scheduleClock struct {
	// now is time.Now but for the tests.
	now func() time.Time
	// forced are the ids of those the user wants run now.
	forced map[string]bool
	// notBefore holds what is due after the computer slept, for the network to come back.
	notBefore time.Time
	// poke has the clock look again at once.
	poke chan struct{}
}

const (
	// clockStep is the longest the clock goes without looking: a timer does not
	// count the time the computer sleeps.
	clockStep = 30 * time.Second
	// wakeDelay is how long what is due waits after that.
	wakeDelay = 20 * time.Second
)

// clockNow is the time on the wall: a monotonic reading would leave out the time asleep.
func (s *OmpService) clockNow() time.Time {
	if s.clock.now != nil {
		return s.clock.now()
	}
	return time.Now().Round(0)
}

// runClock tells the UI of each schedule as its time comes.
func (s *OmpService) runClock(ctx context.Context) {
	last, due := s.clockNow(), ""
	for {
		now := s.clockNow()
		s.state.mu.Lock()
		if now.Sub(last) > 2*clockStep {
			s.clock.notBefore = now.Add(wakeDelay)
		}
		wait, is := s.lookLocked(now)
		s.state.mu.Unlock()
		if is != due {
			due = is
			s.schedulesChanged()
		}
		last = now
		select {
		case <-ctx.Done():
			return
		case <-s.clock.poke:
		case <-time.After(wait):
		}
	}
}

// lookLocked says which schedules are due, and how long until that may change.
func (s *OmpService) lookLocked(now time.Time) (wait time.Duration, due string) {
	wait = clockStep
	var ids []string
	for _, sch := range s.state.Schedules {
		if s.dueLocked(sch, now) {
			ids = append(ids, sch.ID)
			continue
		}
		if sch.Paused != "" {
			continue
		}
		at := sch.Next
		if at.Before(s.clock.notBefore) {
			at = s.clock.notBefore
		}
		wait = min(wait, max(at.Sub(now), 10*time.Millisecond))
	}
	slices.Sort(ids)
	return wait, strings.Join(ids, " ")
}

func (s *OmpService) dueLocked(sch *savedSchedule, now time.Time) bool {
	if s.clock.forced[sch.ID] {
		return true
	}
	return sch.Paused == "" && !now.Before(sch.Next) && !now.Before(s.clock.notBefore)
}

// schedulesChanged has the UI show the schedules as they are, and the clock look at them.
func (s *OmpService) schedulesChanged() {
	eventSink{s: s}.emit("pipa:schedules", s.Schedules())
	select {
	case s.clock.poke <- struct{}{}:
	default:
	}
}

// Schedules lists the schedules of all the conversations.
func (s *OmpService) Schedules() []ScheduleInfo {
	now := s.clockNow()
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	out := make([]ScheduleInfo, 0, len(s.state.Schedules))
	for file, sch := range s.state.Schedules {
		out = append(out, ScheduleInfo{ID: sch.ID, File: file, Prompt: sch.Prompt, Every: sch.Every, Daily: sch.Daily, Next: sch.Next.UnixMilli(), Paused: sch.Paused, Due: s.dueLocked(sch, now)})
	}
	slices.SortFunc(out, func(a, b ScheduleInfo) int { return strings.Compare(a.File, b.File) })
	return out
}

// scheduleLocked finds a schedule by its id; nil when it is gone, or another took its place.
func (p *persisted) scheduleLocked(id string) (file string, sch *savedSchedule) {
	for file, sch := range p.Schedules {
		if sch.ID == id {
			return file, sch
		}
	}
	return "", nil
}

// changeSchedule has change see to a schedule, if it is still there, and saves
// it. change says whether to keep it. What cannot be saved stays changed until
// pipa ends, and is an error.
func (s *OmpService) changeSchedule(id string, change func(sch *savedSchedule, now time.Time) bool) error {
	now := s.clockNow()
	s.state.mu.Lock()
	file, sch := s.state.scheduleLocked(id)
	var err error
	if sch != nil {
		if !change(sch, now) {
			delete(s.state.Schedules, file)
			delete(s.clock.forced, id)
		}
		err = s.state.write()
	}
	s.state.mu.Unlock()
	if sch != nil {
		s.schedulesChanged()
	}
	return err
}

// setSchedule does what a call of the agent's tool asks.
func (s *OmpService) setSchedule(file, session string, r agent.ScheduleRequest) (agent.ScheduleAnswer, error) {
	now := s.clockNow()
	key := sessionKey(file)
	s.state.mu.Lock()
	old := s.state.Schedules[key]
	was := s.state.Schedules
	next := map[string]*savedSchedule{}
	for k, v := range was {
		next[k] = v
	}
	delete(next, key)
	var sch *savedSchedule
	if !r.Cancel {
		sch = &savedSchedule{ID: strconv.FormatInt(now.UnixNano(), 36), Session: session, Prompt: r.Prompt, Every: r.Rule.Every, Daily: r.Rule.Daily, Next: r.First(now)}
		next[key] = sch
	}
	s.state.Schedules = next
	err := s.state.write()
	if err != nil {
		s.state.Schedules = was
	} else if old != nil {
		delete(s.clock.forced, old.ID)
	}
	s.state.mu.Unlock()
	if err != nil {
		return agent.ScheduleAnswer{}, fmt.Errorf("nothing was scheduled or changed: %w", err)
	}
	s.schedulesChanged()
	switch {
	case sch == nil && old == nil:
		return agent.ScheduleAnswer{Text: "There was no schedule in this conversation."}, nil
	case sch == nil:
		return agent.ScheduleAnswer{Text: "The schedule is canceled."}, nil
	}
	text := "Scheduled. Next run: " + sch.Next.Format("Monday, 2006-01-02 15:04 (UTC-07:00)")
	switch {
	case sch.Daily != "":
		text += ", then every day at " + sch.Daily + ", local time."
	case sch.Every > 0:
		text += fmt.Sprintf(", then every %d minutes.", sch.Every)
	default:
		text += ", once."
	}
	if old != nil {
		text += " It took the place of the one before."
	}
	text += " It runs only while pipa is open with this conversation in a tab; if the time passes without that, it runs once when both are back."
	return agent.ScheduleAnswer{Text: text, Next: sch.Next.Format(time.RFC3339)}, nil
}

// RunSchedule sends a schedule that is due to its conversation, which tab has
// open and free, and says whether it did. It does not when the schedule was
// canceled, or the tab fell asleep, meanwhile: still due, it is tried again.
// On an error it may have been sent or not, and is not sent again by itself.
func (s *OmpService) RunSchedule(tab, id string) (bool, error) {
	t, err := s.localTab(tab)
	if err != nil {
		return false, err
	}
	here, _, err := t.SessionNow(context.Background())
	if err != nil {
		// The tab sleeps, restarts or ends: the UI sees to that first.
		return false, nil
	}
	now := s.clockNow()
	s.state.mu.Lock()
	file, sch := s.state.scheduleLocked(id)
	if sch == nil || !s.dueLocked(sch, now) || sessionKey(here) != file && !agent.SameFile(here, file) {
		s.state.mu.Unlock()
		return false, nil
	}
	before, forced := *sch, s.clock.forced[id]
	if sch.rule().Repeats() {
		sch.Next = sch.rule().Next(now)
	} else {
		sch.Paused = pausedUnsent
	}
	delete(s.clock.forced, id)
	if err := s.state.write(); err != nil {
		*sch = before
		if forced {
			s.clock.forced[id] = true
		}
		s.state.mu.Unlock()
		return false, err
	}
	s.state.mu.Unlock()
	s.schedulesChanged()

	if _, err := t.Call(context.Background(), "prompt", map[string]any{"message": agent.ScheduledPrompt(before.Prompt, t.Offers(agent.NotifyTool))}); err != nil {
		return true, err
	}
	if !before.rule().Repeats() {
		// Not saved, it comes back paused.
		_ = s.changeSchedule(id, func(*savedSchedule, time.Time) bool { return false })
	}
	return true, nil
}

// EndSchedule takes in how a run of a schedule ended: "done"; "failed"; "unsent",
// for one that did not get to the conversation, or that omp refused; or "held", for a conversation
// another omp has open. It returns why the schedule is paused now, "" when it is not.
func (s *OmpService) EndSchedule(id, how string) (paused string, err error) {
	if !slices.Contains([]string{"done", "failed", "unsent", "held"}, how) {
		return "", fmt.Errorf("unknown end %q", how)
	}
	_ = s.changeSchedule(id, func(sch *savedSchedule, now time.Time) bool {
		if how == "held" || how == "unsent" {
			// Not at the end of a run: the user may have asked for another meanwhile.
			delete(s.clock.forced, id)
		}
		switch {
		case how == "done":
			sch.Failures = 0
			return true
		case how == "held":
			sch.Paused = pausedHeld
		case !sch.rule().Repeats():
			sch.Paused = pausedUnsent
		default:
			if how == "unsent" && !now.Before(sch.Next) {
				sch.Next = sch.rule().Next(now)
			}
			if sch.Failures++; sch.Failures >= maxFailures && sch.Paused == "" {
				sch.Paused = pausedFailures
			} else {
				return true
			}
		}
		paused = sch.Paused
		return true
	})
	return paused, nil
}

// RunScheduleNow has a schedule run as soon as the conversation is free, paused or not.
func (s *OmpService) RunScheduleNow(id string) error {
	return s.changeSchedule(id, func(*savedSchedule, time.Time) bool {
		if s.clock.forced == nil {
			s.clock.forced = map[string]bool{}
		}
		s.clock.forced[id] = true
		return true
	})
}

// PauseSchedule stops a schedule until ResumeSchedule.
func (s *OmpService) PauseSchedule(id string) error {
	return s.changeSchedule(id, func(sch *savedSchedule, _ time.Time) bool {
		sch.Paused = pausedByUser
		delete(s.clock.forced, id)
		return true
	})
}

// ResumeSchedule has a paused schedule go on. A repetition whose time passed
// meanwhile waits for the next; what was to run once does so now.
func (s *OmpService) ResumeSchedule(id string) error {
	return s.changeSchedule(id, func(sch *savedSchedule, now time.Time) bool {
		sch.Paused, sch.Failures = "", 0
		if sch.rule().Repeats() && !now.Before(sch.Next) {
			sch.Next = sch.rule().Next(now)
		}
		return true
	})
}

// CancelSchedule removes a schedule.
func (s *OmpService) CancelSchedule(id string) error {
	return s.changeSchedule(id, func(*savedSchedule, time.Time) bool { return false })
}

// SessionHeld reports whether an omp has the conversation of file open: none of
// pipa's does while its tab sleeps or did not start.
func (s *OmpService) SessionHeld(file string) (bool, error) {
	if err := agent.CheckTopLevelSession(file); err != nil {
		return false, err
	}
	return agent.SessionHeld(context.Background(), agent.Options{Executable: s.ompExecutable(), ExtraArgs: strings.Fields(os.Getenv("PIPA_OMP_ARGS"))}, file)
}

// moveSchedule has a schedule follow its conversation to another file.
func (s *OmpService) moveSchedule(from, to string) {
	s.state.mu.Lock()
	from, to = sessionKey(from), sessionKey(to)
	sch := s.state.Schedules[from]
	if sch != nil && from != to {
		delete(s.state.Schedules, from)
		// One made there since is newer.
		if s.state.Schedules[to] == nil {
			s.state.Schedules[to] = sch
		}
		s.state.save()
	}
	s.state.mu.Unlock()
	if sch != nil {
		s.schedulesChanged()
	}
}

// FollowSchedule moves the schedule of the conversation of file, which tab id
// opened, to the file the tab has it in, when that is another one: omp took it
// to another folder, or goes on with a newer copy of it. Not for a copy made
// because another omp has the conversation (SessionSplit).
func (s *OmpService) FollowSchedule(id, file string) error {
	tab, err := s.localTab(id)
	if err != nil {
		return err
	}
	s.state.mu.Lock()
	sch := s.state.Schedules[sessionKey(file)]
	session := ""
	if sch != nil {
		session = sch.Session
	}
	s.state.mu.Unlock()
	now, ok := tab.GoesOnFrom(session)
	if !ok {
		return nil
	}
	s.moveSchedule(file, tab.SessionFile())
	return s.changeSchedule(sch.ID, func(sch *savedSchedule, _ time.Time) bool {
		sch.Session = now
		return true
	})
}

// dropSchedule forgets the schedule of a conversation that is deleted.
func (s *OmpService) dropSchedule(file string) {
	s.state.mu.Lock()
	sch := s.state.Schedules[sessionKey(file)]
	s.state.mu.Unlock()
	if sch != nil {
		_ = s.CancelSchedule(sch.ID)
	}
}

// pruneSchedules drops the schedules of conversations deleted outside pipa, and
// what a hand-edited file has that could not run; those of conversations omp
// took to another folder go along. The caller owns p alone.
func (p *persisted) pruneSchedules() bool {
	kept := map[string]*savedSchedule{}
	changed := false
	for file, sch := range p.Schedules {
		if sch == nil || !sch.valid() {
			changed = true
			continue
		}
		if agent.Missing(file) {
			changed = true
			if file = agent.SessionElsewhere(file, sch.Session); file == "" {
				continue
			}
		}
		kept[file] = sch
	}
	p.Schedules = kept
	return changed
}
