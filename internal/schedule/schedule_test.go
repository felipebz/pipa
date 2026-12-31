package schedule

import (
	"testing"
	"time"
	_ "time/tzdata"
)

func in(t *testing.T, zone string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(zone)
	if err != nil {
		t.Fatal(err)
	}
	return loc
}

const layout = "2006-01-02 15:04 -07:00"

// The runs of a day-long schedule from now on, each asked for right after the one before.
func runs(r Rule, now time.Time, n int) []string {
	var out []string
	for range n {
		now = r.Next(now)
		out = append(out, now.Format(layout))
	}
	return out
}

func TestDailyKeepsTheTimeOnTheWall(t *testing.T) {
	for _, c := range []struct {
		name, zone, now, at string
		want                []string
	}{
		{"spring forward, before and after the hour that is skipped", "America/New_York", "2026-03-07 08:00 -05:00", "09:00",
			[]string{"2026-03-07 09:00 -05:00", "2026-03-08 09:00 -04:00", "2026-03-09 09:00 -04:00"}},
		{"fall back", "America/New_York", "2026-10-31 10:00 -04:00", "09:00",
			[]string{"2026-11-01 09:00 -05:00", "2026-11-02 09:00 -05:00"}},
		{"a time that is skipped runs as much later", "America/New_York", "2026-03-07 03:00 -05:00", "02:30",
			[]string{"2026-03-08 03:30 -04:00", "2026-03-09 02:30 -04:00"}},
		{"a time that comes twice runs once", "America/New_York", "2026-10-31 02:00 -04:00", "01:30",
			[]string{"2026-11-01 01:30 -04:00", "2026-11-02 01:30 -05:00"}},
		{"between the two, it waits for the next day", "America/New_York", "2026-11-01 01:10 -05:00", "01:30",
			[]string{"2026-11-02 01:30 -05:00"}},
		{"a day without midnight", "America/Sao_Paulo", "2018-11-03 12:00 -03:00", "00:00",
			[]string{"2018-11-04 01:00 -02:00", "2018-11-05 00:00 -02:00"}},
		{"the end of a month", "UTC", "2026-12-31 23:59 +00:00", "23:59",
			[]string{"2027-01-01 23:59 +00:00"}},
	} {
		now, err := time.Parse(layout, c.now)
		if err != nil {
			t.Fatal(err)
		}
		got := runs(Rule{Daily: c.at}, now.In(in(t, c.zone)), len(c.want))
		for i := range c.want {
			if got[i] != c.want[i] {
				t.Errorf("%s: run %d at %s, want %s", c.name, i+1, got[i], c.want[i])
			}
		}
	}
}

func TestEveryCountsMinutesNotTheClock(t *testing.T) {
	now, _ := time.Parse(layout, "2026-03-08 01:50 -05:00")
	if got := (Rule{Every: 20}).Next(now.In(in(t, "America/New_York"))).Format(layout); got != "2026-03-08 03:10 -04:00" {
		t.Error(got)
	}
}

func TestClock(t *testing.T) {
	for s, want := range map[string]string{"9:05": "09:05", "09:05": "09:05", "23:59": "23:59", "0:00": "00:00", "24:00": "", "9h": "", "9:5": "", "12:60": "", "": ""} {
		if got, ok := Clock(s); got != want || ok != (want != "") {
			t.Errorf("%q: %q, %v", s, got, ok)
		}
	}
}
