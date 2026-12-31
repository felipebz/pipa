package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/agent"
	"github.com/felipebz/pipa/internal/schedule"
)

// scheduling is a service with the tab "tab" on file, a clock the test moves,
// and the prompts its omp gets.
type scheduling struct {
	*OmpService
	t             *testing.T
	file, prompts string
	at            time.Time
}

func newScheduling(t *testing.T) *scheduling {
	dir := t.TempDir()
	c := &scheduling{t: t, prompts: filepath.Join(dir, "prompts"), at: time.Date(2026, 5, 4, 8, 0, 0, 0, time.UTC)}
	t.Setenv("PIPA_FAKE_PROMPTS", c.prompts)
	c.file = session(t, dir, "a.jsonl")
	c.OmpService = &OmpService{state: &persisted{path: filepath.Join(dir, "state.json")}, tabs: map[string]*agent.Tab{}}
	c.clock.now = func() time.Time { return c.at }
	startIn(t, c.OmpService, dir, c.file)
	return c
}

func (c *scheduling) set(r agent.ScheduleRequest) ScheduleInfo {
	c.t.Helper()
	if r.Prompt == "" {
		r.Prompt = "Look"
	}
	if _, err := c.setSchedule(c.file, "s1", r); err != nil {
		c.t.Fatal(err)
	}
	return c.one()
}

func (c *scheduling) one() ScheduleInfo {
	c.t.Helper()
	list := c.Schedules()
	if len(list) != 1 {
		c.t.Fatalf("%d schedules", len(list))
	}
	return list[0]
}

// run asks for a run of id, as the UI does for one it saw due.
func (c *scheduling) run(id string) (bool, error) { return c.RunSchedule("tab", id) }

func (c *scheduling) sent() int {
	b, _ := os.ReadFile(c.prompts)
	return strings.Count(string(b), "\n")
}

// restart is what the next pipa reads of the state.
func (c *scheduling) restart() {
	c.t.Helper()
	b, err := os.ReadFile(c.state.path)
	if err != nil {
		c.t.Fatal(err)
	}
	next := &persisted{path: c.state.path}
	if err := json.Unmarshal(b, next); err != nil {
		c.t.Fatal(err)
	}
	next.pruneSchedules()
	c.state, c.clock.forced = next, nil
}

func when(i ScheduleInfo) string { return time.UnixMilli(i.Next).UTC().Format("02 15:04") }

func TestAScheduleRunsOnceAtItsTime(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{InMinutes: 30})
	if when(s) != "04 08:30" || s.Due {
		t.Fatalf("%+v", s)
	}
	if ran, err := c.run(s.ID); ran || err != nil {
		t.Fatalf("ahead of time: %v, %v", ran, err)
	}
	c.at = c.at.Add(30 * time.Minute)
	if !c.one().Due {
		t.Fatal("not due")
	}
	if ran, err := c.run(s.ID); !ran || err != nil {
		t.Fatalf("%v, %v", ran, err)
	}
	if ran, _ := c.run(s.ID); ran || c.sent() != 1 || len(c.Schedules()) != 0 {
		t.Errorf("again: %v, sent %d, left %v", ran, c.sent(), c.Schedules())
	}
	b, _ := os.ReadFile(c.prompts)
	text, _ := strconv.Unquote(strings.TrimSpace(string(b)))
	// The omp of the test took no tool of pipa's.
	if agent.TypedPrompt(text) != "Look" || strings.Contains(text, agent.NotifyTool) {
		t.Errorf("sent %q", text)
	}
}

func TestLateItRunsOnceAndGoesOnFromThere(t *testing.T) {
	for _, c2 := range []struct {
		rule schedule.Rule
		next string
	}{{schedule.Rule{Every: 10}, "06 21:20"}, {schedule.Rule{Daily: "09:00"}, "07 09:00"}} {
		c := newScheduling(t)
		r := agent.ScheduleRequest{Rule: c2.rule}
		if c2.rule.Daily != "" {
			r.At = c2.rule.Daily
		}
		s := c.set(r)
		c.at = time.Date(2026, 5, 6, 21, 10, 0, 0, time.UTC)
		c.restart()
		if ran, err := c.run(s.ID); !ran || err != nil {
			t.Fatalf("%v, %v", ran, err)
		}
		if ran, _ := c.run(s.ID); ran || c.sent() != 1 || when(c.one()) != c2.next {
			t.Errorf("%+v: again %v, sent %d, next %s", c2.rule, ran, c.sent(), when(c.one()))
		}
	}
}

// pipa ends between writing that a run goes out and the omp having it.
func TestARunCutShortDoesNotGoOutAgain(t *testing.T) {
	for _, r := range []agent.ScheduleRequest{{InMinutes: 5, Prompt: "die now"}, {Rule: schedule.Rule{Every: 5}, Prompt: "die now"}} {
		c := newScheduling(t)
		s := c.set(r)
		c.at = c.at.Add(5 * time.Minute)
		if ran, err := c.run(s.ID); !ran || err == nil {
			t.Fatalf("%v, %v", ran, err)
		}
		_ = os.Remove(c.prompts)
		c.restart()
		if got := c.one(); got.Due {
			t.Errorf("%+v is to go out again: %+v", r, got)
		}
		c.tabs["tab"].Close()
		startIn(t, c.OmpService, filepath.Dir(c.file), c.file)
		if ran, _ := c.run(s.ID); ran || c.sent() != 0 {
			t.Errorf("%+v went out again", r)
		}
	}
}

func TestNothingGoesOutThatCouldNotBeRecorded(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{InMinutes: 5})
	c.at = c.at.Add(5 * time.Minute)
	c.state.path = filepath.Join(c.file, "state.json")
	if ran, err := c.run(s.ID); ran || err == nil || c.sent() != 0 {
		t.Fatalf("%v, %v, sent %d", ran, err, c.sent())
	}
	if !c.one().Due {
		t.Error("it is lost, though it did not go out")
	}
}

func TestThreeFailuresInARowPauseARepetition(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{Rule: schedule.Rule{Every: 5}})
	fail := func(how string) string {
		t.Helper()
		c.at = c.at.Add(5 * time.Minute)
		if how != "unsent" {
			if ran, err := c.run(s.ID); !ran || err != nil {
				t.Fatalf("%v, %v", ran, err)
			}
		}
		paused, err := c.EndSchedule(s.ID, how)
		if err != nil {
			t.Fatal(err)
		}
		if c.one().Due {
			t.Fatal("tried again at once")
		}
		return paused
	}
	for i, how := range []string{"failed", "unsent", "done", "failed", "unsent"} {
		if got := fail(how); got != "" {
			t.Fatalf("%d: %s", i, got)
		}
	}
	if got := fail("failed"); got != pausedFailures {
		t.Fatalf("third: %q", got)
	}
	c.at = c.at.Add(time.Hour)
	if c.one().Due {
		t.Error("paused, it is due")
	}
	_ = c.ResumeSchedule(s.ID)
	if got := c.one(); got.Paused != "" || got.Due || time.UnixMilli(got.Next).Sub(c.at) != 5*time.Minute {
		t.Errorf("resumed: %+v", got)
	}
	if got := fail("failed"); got != "" {
		t.Errorf("the count went on: %q", got)
	}
}

func TestOneThatDidNotGoOutWaitsForTheUser(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{InMinutes: 5, Prompt: "refuse this"})
	c.at = c.at.Add(5 * time.Minute)
	if _, err := c.run(s.ID); err == nil {
		t.Fatal("no error")
	}
	if paused, _ := c.EndSchedule(s.ID, "failed"); paused != pausedUnsent || c.one().Due {
		t.Fatalf("%q, %+v", paused, c.one())
	}
	_ = c.ResumeSchedule(s.ID)
	if !c.one().Due {
		t.Error("resumed, it does not run")
	}
}

func TestHeldPausedRunNowAndCanceled(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{At: "09:00", Rule: schedule.Rule{Daily: "09:00"}})
	_ = c.PauseSchedule(s.ID)
	c.at = c.at.Add(2 * time.Hour)
	if c.one().Due {
		t.Fatal("paused, it is due")
	}
	_ = c.RunScheduleNow(s.ID)
	if ran, err := c.run(s.ID); !ran || err != nil || c.one().Paused != pausedByUser || c.one().Due {
		t.Fatalf("now: %v, %v, %+v", ran, err, c.one())
	}
	_ = c.ResumeSchedule(s.ID)
	if got := c.one(); got.Due || when(got) != "05 09:00" {
		t.Errorf("resumed: %+v", got)
	}
	// Run now, a daily one keeps its time.
	_ = c.RunScheduleNow(s.ID)
	if ran, _ := c.run(s.ID); !ran || when(c.one()) != "05 09:00" {
		t.Errorf("after a run now: %s", when(c.one()))
	}
	if paused, _ := c.EndSchedule(s.ID, "held"); paused != pausedHeld {
		t.Errorf("held: %q", paused)
	}
	_ = c.CancelSchedule(s.ID)
	_ = c.RunScheduleNow(s.ID)
	if len(c.Schedules()) != 0 {
		t.Error("canceled, it is there")
	}
}

func TestAConversationHasOneSchedule(t *testing.T) {
	c := newScheduling(t)
	first := c.set(agent.ScheduleRequest{InMinutes: 5})
	c.at = c.at.Add(time.Minute)
	a, err := c.setSchedule(c.file, "s1", agent.ScheduleRequest{Prompt: "Other", At: "09:15", Rule: schedule.Rule{Daily: "09:15"}})
	if err != nil || a.Next != "2026-05-04T09:15:00Z" || !strings.Contains(a.Text, "Monday, 2026-05-04 09:15 (UTC+00:00), then every day at 09:15") || !strings.Contains(a.Text, "took the place") {
		t.Fatalf("%+v, %v", a, err)
	}
	// The end of a run of the one before is not of this one.
	if _, err := c.EndSchedule(first.ID, "held"); err != nil || c.one().Paused != "" || c.one().Prompt != "Other" {
		t.Errorf("%+v, %v", c.one(), err)
	}
	for _, want := range []string{"canceled", "no schedule"} {
		if a, err := c.setSchedule(c.file, "s1", agent.ScheduleRequest{Cancel: true}); err != nil || !strings.Contains(a.Text, want) || a.Next != "" {
			t.Errorf("%+v, %v", a, err)
		}
	}
}

func TestAScheduleFollowsItsConversationNotItsCopies(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{InMinutes: 5})
	c.at = c.at.Add(5 * time.Minute)
	to := t.TempDir()
	tab := c.tabs["tab"]
	if _, _, err := tab.SessionNow(context.Background()); err != nil {
		t.Fatal(err)
	}
	if _, err := tab.Call(context.Background(), "prompt", map[string]any{"message": "/move " + to}); err != nil {
		t.Fatal(err)
	}
	moved := filepath.Join(to, "a.jsonl")
	for end := time.Now().Add(10 * time.Second); c.one().File != moved; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(end) {
			t.Fatalf("stayed with %s", c.one().File)
		}
	}
	// A tab on another conversation does not run it: a fork, or a new one in its place.
	tab.Close()
	fork := session(t, t.TempDir(), "fork.jsonl")
	startIn(t, c.OmpService, to, fork)
	if ran, err := c.run(s.ID); ran || err != nil {
		t.Fatalf("ran in another conversation: %v", err)
	}
	// omp goes on with the conversation in a copy of a copy: the schedule goes along, and again after that.
	dir := t.TempDir()
	for id, of := range map[string]string{"two": "s0", "three": "two", "four": "three"} {
		if err := os.WriteFile(filepath.Join(dir, "x_"+id+".jsonl"), []byte(`{"type":"session","id":"`+id+`","continuationOf":"`+of+`"}`+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	three := filepath.Join(dir, "x_three.jsonl")
	follow := func(to, from string) {
		t.Helper()
		c.tabs["tab"].Close()
		next := startIn(t, c.OmpService, dir, to)
		if _, _, err := next.SessionNow(context.Background()); err != nil {
			t.Fatal(err)
		}
		if err := c.FollowSchedule("tab", from); err != nil {
			t.Fatal(err)
		}
	}
	// The omp of the test has one id, s1, for every session: the schedule is of another.
	c.state.Schedules[moved].Session = "gone"
	if follow(three, moved); c.one().File != moved {
		t.Fatal("it went with a conversation that is not its own")
	}
	c.state.Schedules[moved].Session = "s0"
	if follow(three, moved); c.one().File != three || c.state.Schedules[three].Session != "s1" {
		t.Fatalf("it is with %s, of %s", c.one().File, c.state.Schedules[three].Session)
	}
	// Where there is a newer one, that one stays.
	other := filepath.Join(dir, "x_four.jsonl")
	c.state.Schedules[other] = &savedSchedule{ID: "newer", Session: "s1", Prompt: "Newer"}
	if follow(other, three); c.one().Prompt != "Newer" {
		t.Errorf("%+v", c.one())
	}
}

// The other omp ended: asking about it says nothing of the schedule, which the original keeps.
func TestAskingWhoHasAConversationMovesNothing(t *testing.T) {
	c := newScheduling(t)
	c.set(agent.ScheduleRequest{InMinutes: 5})
	c.tabs["tab"].Close()
	copied := filepath.Join(t.TempDir(), "x_two.jsonl")
	_ = os.WriteFile(copied, []byte(`{"type":"session","id":"two","continuationOf":"s1"}`+"\n"), 0o644)
	startIn(t, c.OmpService, t.TempDir(), copied)
	if _, err := c.SessionSplit("tab", c.file); err != nil {
		t.Fatal(err)
	}
	if got := c.one().File; got != c.file {
		t.Errorf("it went to %s", got)
	}
}

// The tab fell asleep as its time came: nothing is lost, and nothing counts as a failure.
func TestATabWithoutItsOmpIsTriedAgain(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{InMinutes: 5})
	c.at = c.at.Add(5 * time.Minute)
	c.tabs["tab"].Close()
	if ran, err := c.run(s.ID); ran || err != nil || !c.one().Due {
		t.Fatalf("%v, %v, %+v", ran, err, c.one())
	}
	startIn(t, c.OmpService, filepath.Dir(c.file), c.file)
	if ran, err := c.run(s.ID); !ran || err != nil {
		t.Errorf("%v, %v", ran, err)
	}
}

func TestARunAskedForDuringAnotherFollowsIt(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{Rule: schedule.Rule{Every: 60}})
	c.at = c.at.Add(time.Hour)
	if ran, _ := c.run(s.ID); !ran {
		t.Fatal("did not run")
	}
	_ = c.RunScheduleNow(s.ID)
	if _, err := c.EndSchedule(s.ID, "done"); err != nil || !c.one().Due {
		t.Errorf("%+v, %v", c.one(), err)
	}
}

func TestWhatIsNotSavedIsSaid(t *testing.T) {
	c := newScheduling(t)
	s := c.set(agent.ScheduleRequest{InMinutes: 5})
	c.state.path = filepath.Join(c.file, "state.json")
	if err := c.CancelSchedule(s.ID); err == nil || len(c.Schedules()) != 0 {
		t.Errorf("%v, %v", err, c.Schedules())
	}
}

func TestSchedulesOfGoneConversationsGo(t *testing.T) {
	c := newScheduling(t)
	c.set(agent.ScheduleRequest{InMinutes: 5})
	for _, broken := range []string{`{"id":"x","prompt":"P","daily":"9h"}`, `{"id":"x","prompt":"P","every":1}`, `{"id":"x"}`, `null`} {
		var s *savedSchedule
		_ = json.Unmarshal([]byte(broken), &s)
		c.state.Schedules[session(t, t.TempDir(), "b.jsonl")] = s
	}
	c.state.save()
	c.restart()
	if got := c.one().File; got != c.file {
		t.Errorf("left: %s", got)
	}
	c.tabs["tab"].Close()
	// omp took it to another folder while pipa was closed.
	root := t.TempDir()
	from, to := filepath.Join(root, "-a", "x_s1.jsonl"), filepath.Join(root, "-b", "x_s1.jsonl")
	for _, f := range []string{from, to} {
		if err := os.MkdirAll(filepath.Dir(f), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	_ = os.WriteFile(to, []byte("{}\n"), 0o644)
	c.moveSchedule(c.file, from)
	if c.restart(); c.one().File != to {
		t.Errorf("it is with %s", c.one().File)
	}
	_ = os.Remove(to)
	c.restart()
	if got := c.Schedules(); len(got) != 0 {
		t.Errorf("left: %+v", got)
	}
}

// The computer sleeps through the time: it is due a while after, for the network to be back.
func TestTheClockSeesTheTimeAsleep(t *testing.T) {
	c := newScheduling(t)
	c.set(agent.ScheduleRequest{InMinutes: 5})
	now := c.at
	look := func(at time.Time) (time.Duration, string) {
		c.state.mu.Lock()
		defer c.state.mu.Unlock()
		return c.lookLocked(at)
	}
	if wait, due := look(now); wait != clockStep || due != "" {
		t.Errorf("%v, %q", wait, due)
	}
	if wait, _ := look(now.Add(5*time.Minute - 7*time.Second)); wait != 7*time.Second {
		t.Errorf("close to it: %v", wait)
	}
	woke := now.Add(8 * time.Hour)
	c.clock.notBefore = woke.Add(wakeDelay)
	if wait, due := look(woke); wait != wakeDelay || due != "" {
		t.Errorf("as it wakes: %v, %q", wait, due)
	}
	if _, due := look(woke.Add(wakeDelay)); due == "" {
		t.Error("not due after it")
	}
}
