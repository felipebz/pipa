package main

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestFitWindow(t *testing.T) {
	big := application.Rect{Width: 2560, Height: 1400}
	small := application.Rect{Width: 1366, Height: 728}
	cases := []struct {
		name   string
		saved  *windowSize
		area   application.Rect
		wW, wH int
	}{
		{"first run, room to spare", nil, big, 1360, 860},
		{"first run, small screen keeps a margin", nil, small, 1229, 655},
		{"first run, screen unknown", nil, application.Rect{}, 1360, 860},
		{"saved size fits", &windowSize{Width: 1000, Height: 700}, small, 1000, 700},
		{"saved size from a bigger screen", &windowSize{Width: 2400, Height: 1300}, small, 1366, 728},
		{"saved size may fill the screen", &windowSize{Width: 1366, Height: 728}, small, 1366, 728},
		{"empty saved size is the default", &windowSize{Maximised: true}, big, 1360, 860},
	}
	for _, c := range cases {
		w, h := fitWindow(c.saved, c.area)
		if w != c.wW || h != c.wH {
			t.Errorf("%s: got %dx%d, want %dx%d", c.name, w, h, c.wW, c.wH)
		}
	}
}
