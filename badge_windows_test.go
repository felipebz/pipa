package main

import (
	"bytes"
	"image/png"
	"testing"
)

func TestBadgePNG(t *testing.T) {
	seen := map[string]int{}
	for n := 1; n <= 10; n++ {
		b, err := badgePNG(n)
		if err != nil {
			t.Fatal(err)
		}
		img, err := png.Decode(bytes.NewReader(b))
		if err != nil {
			t.Fatal(err)
		}
		if _, _, _, a := img.At(badgeSize/2, 1).RGBA(); a == 0 || img.Bounds().Dx() != badgeSize {
			t.Errorf("%d: no badge", n)
		}
		if m, ok := seen[string(b)]; ok {
			t.Errorf("%d and %d look the same", m, n)
		}
		seen[string(b)] = n
	}
	if b, err := badgePNG(42); err != nil || seen[string(b)] != 10 {
		t.Errorf("42 is not 9+: %v", err)
	}
}
