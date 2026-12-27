//go:build !darwin

package changes

// gitMissing is for macOS, whose git may be there only to offer an install:
// elsewhere, running it tells.
func gitMissing() error { return nil }
