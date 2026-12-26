package main

import (
	"bytes"
	_ "embed"
	"image"
	"image/draw"
	"image/png"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/w32"
)

// badgeSheet has the counts 1 to 9 and "9+" side by side, each badgeSize wide
// (build/windows/badges.svg).
//
//go:embed build/windows/badges.png
var badgeSheet []byte

const badgeSize, mostCounted = 32, 9

// taskbarList is the taskbar's COM object, for the UI thread alone.
var taskbarList = sync.OnceValues(w32.NewTaskbarList3)

// setTaskbarBadge shows a count over the window's taskbar icon; 0 removes it.
// Wails' dock service does it only for the window it saw take the focus, which
// on Windows it may miss, and its number does not fit from a 150% scale on.
func setTaskbarBadge(win *application.WebviewWindow, count int) error {
	var icon w32.HICON
	if count > 0 {
		b, err := badgePNG(count)
		if err != nil {
			return err
		}
		if icon, err = w32.CreateSmallHIconFromImage(b); err != nil {
			return err
		}
		// The taskbar keeps a copy.
		defer w32.DestroyIcon(icon)
	}
	return application.InvokeSyncWithError(func() error {
		hwnd := win.NativeWindow()
		if hwnd == nil {
			return nil
		}
		list, err := taskbarList()
		if err != nil {
			return err
		}
		return list.SetOverlayIcon(w32.HWND(uintptr(hwnd)), icon, nil)
	})
}

// badgePNG is the image of a count, "9+" past 9.
func badgePNG(count int) ([]byte, error) {
	sheet, err := png.Decode(bytes.NewReader(badgeSheet))
	if err != nil {
		return nil, err
	}
	img := image.NewNRGBA(image.Rect(0, 0, badgeSize, badgeSize))
	draw.Draw(img, img.Bounds(), sheet, image.Pt(min(count-1, mostCounted)*badgeSize, 0), draw.Src)
	var b bytes.Buffer
	err = png.Encode(&b, img)
	return b.Bytes(), err
}
