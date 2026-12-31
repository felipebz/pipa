package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	omprpc "github.com/can1357/oh-my-pi/sdk/go/omp-rpc"

	"github.com/felipebz/pipa/internal/schedule"
)

// ScheduleTool is the tool pipa gives the agent to schedule a message of the
// user's in the conversation. Unlike the others the config overlay does not
// allow it: what it schedules runs with nobody looking, so omp asks about it as
// about any tool that does something.
const ScheduleTool = "pipa_schedule"

const (
	// MinEvery is the shortest repetition, in minutes.
	MinEvery = 5
	maxAhead = 366 * 24 * 60
)

// ScheduleRequest is what a call of ScheduleTool asks for, already checked.
type ScheduleRequest struct {
	Cancel bool
	Prompt string
	// InMinutes or At, "09:00", is the first run; without them, as Rule says.
	InMinutes int
	At        string
	Rule      schedule.Rule
}

// First is when the first run is.
func (r ScheduleRequest) First(now time.Time) time.Time {
	switch {
	case r.InMinutes > 0:
		return now.Round(0).Add(time.Duration(r.InMinutes) * time.Minute)
	case r.At != "":
		return schedule.At(r.At, now)
	}
	return r.Rule.Next(now)
}

// ScheduleAnswer is what became of a request: Text for the agent, and for the
// conversation when the next run is, as RFC 3339; "" for none.
type ScheduleAnswer struct {
	Text string
	Next string
}

func (t *Tab) scheduleTool() omprpc.HostTool {
	return ownTool(ScheduleTool, "Schedule a message",
		"Schedules a message in this conversation: at the time, pipa sends `prompt` here and you answer it, whether or not the user is looking. "+
			"Only when the user asked for something later or repeated, never on your own initiative. "+
			"The prompt must stand by itself: what to do, where, and what is worth telling the user. "+
			"The first run is `in_minutes` from now or `at` a local time; `every_minutes` or `daily` repeats it. "+
			"A conversation has one schedule: a call takes the place of the one before, and `cancel` alone removes it.",
		`{"prompt":{"type":"string","description":"The message to send"},`+
			`"in_minutes":{"type":"integer","description":"First run, in minutes from now"},`+
			`"at":{"type":"string","description":"First run, at this local time: HH:MM, 24 hours"},`+
			fmt.Sprintf(`"every_minutes":{"type":"integer","description":"Repeat every so many minutes, %d at least"},`, MinEvery)+
			`"daily":{"type":"boolean","description":"Repeat every day, at the time in at"},`+
			`"cancel":{"type":"boolean","description":"Remove the schedule; goes alone"}}`,
		`[]`,
		func(args json.RawMessage) (omprpc.HostToolResultPayload, error) {
			r, err := readScheduleRequest(args)
			if err != nil {
				return omprpc.HostToolResultPayload{}, fmt.Errorf("nothing was scheduled or changed: %w", err)
			}
			file, id, err := t.SessionNow(t.ctx)
			if err != nil {
				return omprpc.HostToolResultPayload{}, fmt.Errorf("nothing was scheduled or changed: %w", err)
			}
			a, err := t.opts.SetSchedule(file, id, r)
			if err != nil {
				return omprpc.HostToolResultPayload{}, err
			}
			result := omprpc.TextResult(a.Text)
			result.Details, err = json.Marshal(map[string]string{"next": a.Next})
			return result, err
		})
}

func readScheduleRequest(args json.RawMessage) (r ScheduleRequest, err error) {
	// A null is as absent: some models fill in every parameter.
	var a struct {
		Prompt, At *string
		InMinutes  *int `json:"in_minutes"`
		Every      *int `json:"every_minutes"`
		Daily      bool
		Cancel     bool
	}
	if err := json.Unmarshal(args, &a); err != nil {
		return r, err
	}
	when := a.At != nil || a.InMinutes != nil || a.Every != nil || a.Daily
	if a.Cancel {
		if when || a.Prompt != nil && strings.TrimSpace(*a.Prompt) != "" {
			return r, errors.New("cancel goes alone. To replace the schedule, make the call without it")
		}
		return ScheduleRequest{Cancel: true}, nil
	}
	if a.Prompt != nil {
		r.Prompt = strings.TrimSpace(*a.Prompt)
	}
	switch {
	case r.Prompt == "":
		return r, errors.New("prompt is empty")
	case a.InMinutes != nil && a.At != nil:
		return r, errors.New("in_minutes and at are two times for the first run: give one")
	case a.Every != nil && a.Daily:
		return r, errors.New("every_minutes and daily are two repetitions: give one")
	case a.Daily && a.At == nil:
		return r, errors.New("daily needs the time in at")
	case !when:
		return r, errors.New("it needs a time: in_minutes, at or every_minutes")
	case a.InMinutes != nil && (*a.InMinutes < 1 || *a.InMinutes > maxAhead):
		return r, fmt.Errorf("in_minutes goes from 1 to %d", maxAhead)
	case a.Every != nil && (*a.Every < MinEvery || *a.Every > maxAhead):
		return r, fmt.Errorf("every_minutes goes from %d to %d", MinEvery, maxAhead)
	}
	if a.InMinutes != nil {
		r.InMinutes = *a.InMinutes
	}
	if a.Every != nil {
		r.Rule.Every = *a.Every
	}
	if a.At != nil {
		at, ok := schedule.Clock(strings.TrimSpace(*a.At))
		if !ok {
			return r, fmt.Errorf("at is not a time from 00:00 to 23:59: %q", *a.At)
		}
		r.At = at
		if a.Daily {
			r.Rule.Daily = at
		}
	}
	return r, nil
}

// Offers reports whether the omp of the tab took one of pipa's tools.
func (t *Tab) Offers(tool string) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.proc != nil && slices.Contains(t.proc.tools, tool)
}

// SessionNow asks omp what session the tab is on: its file and id. It does not
// wake a tab that sleeps.
func (t *Tab) SessionNow(ctx context.Context) (file, id string, err error) {
	if _, err := t.Call(ctx, "get_state", nil); err != nil {
		return "", "", err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.sessionFile == "" {
		return "", "", errors.New("the conversation is not saved")
	}
	return t.sessionFile, t.sessionID, nil
}

// GoesOnFrom reports whether the tab's conversation is the one of the session
// id: the same, perhaps in another file, or one of the copies omp went on with
// in its place. It returns the id the conversation has now.
func (t *Tab) GoesOnFrom(id string) (now string, ok bool) {
	if t.Host != "" || id == "" {
		return "", false
	}
	t.mu.Lock()
	file, now := t.sessionFile, t.sessionID
	t.mu.Unlock()
	if now == id {
		return now, true
	}
	// Each copy names the one it was made of, which is beside it.
	for range 20 {
		h, ok := readHeader(file)
		if !ok || h.ContinuationOf == "" {
			return "", false
		}
		if h.ContinuationOf == id {
			return now, true
		}
		before := sessionsNamed(filepath.Dir(file), h.ContinuationOf)
		if len(before) == 0 {
			return "", false
		}
		file = before[0]
	}
	return "", false
}

// SessionElsewhere finds the file of the session id among those of the
// profile that file was one of: omp takes a conversation to where it keeps
// those of its new folder. "" when it is not there.
func SessionElsewhere(file, id string) string {
	if !sessionIDRe.MatchString(id) {
		return ""
	}
	root := filepath.Dir(filepath.Dir(file))
	folders, _ := os.ReadDir(root)
	for _, folder := range folders {
		if found := sessionsNamed(filepath.Join(root, folder.Name()), id); len(found) > 0 {
			return found[0]
		}
	}
	return ""
}

// SessionHeld reports whether an omp has the session of file open. One that
// cannot say is an error.
func SessionHeld(ctx context.Context, opts Options, file string) (bool, error) {
	h, ok := readHeader(file)
	if !ok || !sessionIDRe.MatchString(h.ID) {
		return false, fmt.Errorf("not a session file: %s", file)
	}
	if p, ok := ProfileOf(file); ok {
		opts.Profile = p.Name
	}
	out, err := runCLI(ctx, opts.Executable, filepath.Dir(file), configEnv(opts), 15*time.Second, "session", "lease", "--json", "--", h.ID)
	if err != nil {
		return false, err
	}
	var lease struct{ Held, Unknown []string }
	if err := json.Unmarshal(out, &lease); err != nil {
		return false, fmt.Errorf("omp session lease: %w", err)
	}
	if slices.Contains(lease.Unknown, h.ID) {
		return false, errors.New("omp cannot say who has the session open")
	}
	return slices.Contains(lease.Held, h.ID), nil
}
