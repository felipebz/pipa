// Package schedule says when what is scheduled runs: once, every some minutes
// or every day at a time of the clock on the wall.
package schedule

import (
	"fmt"
	"regexp"
	"strconv"
	"time"
)

// Rule is how it repeats; the zero Rule does not.
type Rule struct {
	// Every is in minutes, 0 for none.
	Every int
	// Daily is a time of day, "09:00", "" for none.
	Daily string
}

func (r Rule) Repeats() bool { return r.Every > 0 || r.Daily != "" }

// Next is the first run after now, by r alone; those missed are not made up for.
func (r Rule) Next(now time.Time) time.Time {
	if r.Daily != "" {
		return At(r.Daily, now)
	}
	return now.Round(0).Add(time.Duration(r.Every) * time.Minute)
}

var clockRe = regexp.MustCompile(`^([01]?[0-9]|2[0-3]):([0-5][0-9])$`)

// Clock reads a time of day, "9:00" or "09:00", as the latter.
func Clock(s string) (string, bool) {
	m := clockRe.FindStringSubmatch(s)
	if m == nil {
		return "", false
	}
	h, _ := strconv.Atoi(m[1])
	return fmt.Sprintf("%02d:%s", h, m[2]), true
}

// At is the first time after now that the clock says clock, in now's zone. One
// that daylight saving skips is as much later as it skips; of one it repeats,
// the first counts, so that a day has one.
func At(clock string, now time.Time) time.Time {
	at, err := time.Parse("15:04", clock)
	if err != nil {
		return time.Time{}
	}
	y, m, d := now.Date()
	for day := d; ; day++ {
		if t := onDay(y, m, day, at.Hour(), at.Minute(), now.Location()); t.After(now) {
			return t
		}
	}
}

func onDay(y int, m time.Month, d, hour, minute int, loc *time.Location) time.Time {
	t := time.Date(y, m, d, hour, minute, 0, 0, loc)
	// The same time in the offset of the day before: around a change, time.Date picks either.
	_, before := t.Add(-24 * time.Hour).Zone()
	old := time.Date(y, m, d, hour, minute, 0, 0, time.UTC).Add(-time.Duration(before) * time.Second).In(loc)
	if says(t, hour, minute) && !says(old, hour, minute) {
		return t
	}
	return old
}

func says(t time.Time, hour, minute int) bool { return t.Hour() == hour && t.Minute() == minute }
