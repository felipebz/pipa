package main

import (
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// maxDroppedImage bounds what is read from a dropped file. The UI shrinks
// images before sending them, so this only keeps a stray huge file from
// being loaded whole.
var maxDroppedImage int64 = 64 << 20

// DroppedImage is a file dropped on the window: its bytes when it is an
// image, else why not (Error: "notImage", "tooLarge" or "unreadable"; for
// ReadImage also "network", a path on another machine, which is not read).
type DroppedImage struct {
	Name     string `json:"name"`
	MimeType string `json:"mimeType"`
	Data     string `json:"data"`
	Error    string `json:"error"`
}

// FilesDropped carries the files of one drop, in order.
type FilesDropped struct {
	Files []DroppedImage `json:"files"`
}

// emitDroppedFiles reads the files the OS dropped on the window and hands
// them to the UI. WebKitGTK gives the page only file URIs, without the
// files, so on Linux drops arrive here; WebView2 gives the page the files
// and this is not reached.
func emitDroppedFiles(paths []string) {
	application.Get().Event.Emit("pipa:files-dropped", FilesDropped{Files: readDropped(paths)})
}

func readDropped(paths []string) []DroppedImage {
	out := make([]DroppedImage, 0, len(paths))
	for _, p := range paths {
		d := DroppedImage{Name: filepath.Base(p)}
		st, err := os.Stat(p)
		switch {
		case err != nil || st.IsDir():
			d.Error = "unreadable"
		case st.Size() > maxDroppedImage:
			d.Error = "tooLarge"
		default:
			b, err := os.ReadFile(p)
			if err != nil {
				d.Error = "unreadable"
				break
			}
			// Sniffed, not taken from the name: PNG, JPEG, GIF, WebP and BMP.
			mime := http.DetectContentType(b)
			if !strings.HasPrefix(mime, "image/") {
				d.Error = "notImage"
				break
			}
			d.MimeType = mime
			d.Data = base64.StdEncoding.EncodeToString(b)
		}
		out = append(out, d)
	}
	return out
}
