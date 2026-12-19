package retry

import (
	"context"
	"time"
)

// Backoff is how long to wait before retrying after the given attempt (0-based).
func Backoff(attempt int) time.Duration {
	d := 200 * time.Millisecond << attempt
	if d > 30*time.Second {
		return 30 * time.Second
	}
	return d
}

// Do calls fn until it succeeds, ctx ends or the attempts run out.
func Do(ctx context.Context, attempts int, fn func() error) error {
	var err error
	for i := range attempts {
		if err = fn(); err == nil {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(Backoff(i)):
		}
	}
	return err
}
