package retry

import (
	"testing"
	"time"
)

func TestBackoffStaysUnderTheCap(t *testing.T) {
	for attempt := range 12 {
		if d := Backoff(attempt); d < 0 || d > 30*time.Second {
			t.Fatalf("attempt %d: %v", attempt, d)
		}
	}
}
