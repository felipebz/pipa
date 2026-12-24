package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// maxDroppedImage bounds what is read from a dropped image. The UI shrinks
// images before sending them, so this only keeps a stray huge file from
// being loaded whole.
var maxDroppedImage int64 = 64 << 20

// maxTextFile is the largest text file attached: omp reads an @ mention up
// to this size and skips a larger one.
var maxTextFile int64 = 5 << 20

// sniffBytes is how much of a file tells text from binary.
const sniffBytes = 8 << 10

// DroppedFile is a file dropped, pasted or picked to attach: an image with
// its bytes; a text file by its absolute path (omp reads it); or, for a
// binary file or a text file larger than omp reads, only its path (the
// agent opens it with its tools); else why not. Kind: "image", "text" or
// "path". Error: "tooLarge" (an image), "unreadable" or "network" (a path
// on another machine, which is not touched); ReadImage also says "notImage".
type DroppedFile struct {
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	MimeType string `json:"mimeType"`
	Data     string `json:"data"`
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	Error    string `json:"error"`
}

// FilesDropped carries the files of one drop, in order.
type FilesDropped struct {
	Files []DroppedFile `json:"files"`
}

// emitDroppedFiles reads the files the OS dropped on the window and hands
// them to the UI. WebKitGTK gives the page only file URIs, without the
// files, so on Linux drops arrive here; WebView2 gives the page the files
// and this is not reached.
func emitDroppedFiles(paths []string) {
	application.Get().Event.Emit("pipa:files-dropped", FilesDropped{Files: readDropped(paths)})
}

// PickFiles asks for files to attach and reads them as a drop would; none
// when the dialog is cancelled.
func (s *OmpService) PickFiles() ([]DroppedFile, error) {
	paths, err := application.Get().Dialog.OpenFile().CanChooseFiles(true).CanChooseDirectories(false).PromptForMultipleSelection()
	if err != nil || len(paths) == 0 {
		return []DroppedFile{}, err
	}
	return readDropped(paths), nil
}

// ReadFiles reads files pasted from a file manager, as a drop would:
// targets are file:// URIs or absolute paths.
func (s *OmpService) ReadFiles(targets []string) []DroppedFile {
	out := make([]DroppedFile, 0, len(targets))
	for _, t := range targets {
		p, err := resolveLink("", t)
		switch {
		case networkPath(t, p):
			out = append(out, DroppedFile{Name: filepath.Base(p), Error: "network"})
		case err != nil || !filepath.IsAbs(p):
			out = append(out, DroppedFile{Name: t, Error: "unreadable"})
		default:
			out = append(out, readOne(p))
		}
	}
	return out
}

// readDropped tells what each file is: an image, read whole; a text file,
// by its path; or why it cannot be attached. A network path is refused
// without being touched: a share that does not answer would hang the read.
func readDropped(paths []string) []DroppedFile {
	out := make([]DroppedFile, 0, len(paths))
	for _, p := range paths {
		out = append(out, readOne(p))
	}
	return out
}

func readOne(p string) DroppedFile {
	d := DroppedFile{Name: filepath.Base(p)}
	if networkPath(p, p) {
		d.Error = "network"
		return d
	}
	// Only a regular file: a device (/dev/zero behind a link) never ends, and
	// opening a FIFO waits for a writer.
	st, err := os.Stat(p)
	if err != nil || !st.Mode().IsRegular() {
		d.Error = "unreadable"
		return d
	}
	d.Size = st.Size()
	f, err := os.Open(p)
	if err != nil {
		d.Error = "unreadable"
		return d
	}
	defer f.Close()
	head := make([]byte, sniffBytes)
	n, err := io.ReadFull(f, head)
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		d.Error = "unreadable"
		return d
	}
	head = head[:n]
	// Sniffed, not taken from the name: PNG, JPEG, GIF, WebP and BMP.
	mime := http.DetectContentType(head)
	switch {
	case strings.HasPrefix(mime, "image/"):
		d.Kind = "image"
		if d.Size > maxDroppedImage {
			d.Error = "tooLarge"
			return d
		}
		rest, err := readAtMost(f, maxDroppedImage-int64(len(head)))
		if errors.Is(err, errTooLarge) {
			d.Error = "tooLarge"
			return d
		} else if err != nil {
			d.Error = "unreadable"
			return d
		}
		d.MimeType, d.Data = mime, base64.StdEncoding.EncodeToString(append(head, rest...))
	case isText(head) && d.Size <= maxTextFile:
		d.Kind = "text"
		d.Path = absPath(p)
	default:
		d.Kind = "path"
		d.Path = absPath(p)
	}
	return d
}

// isText tells whether a file that starts with head holds text.
func isText(head []byte) bool {
	mime := http.DetectContentType(head)
	return strings.HasPrefix(mime, "text/") && (strings.Contains(mime, "utf-16") || !bytes.Contains(head, []byte{0}))
}

// errTooLarge: a file grew past its limit while it was read.
var errTooLarge = errors.New("tooLarge")

// readAtMost reads r to its end, failing with errTooLarge past limit bytes.
func readAtMost(r io.Reader, limit int64) ([]byte, error) {
	b, err := io.ReadAll(io.LimitReader(r, limit+1))
	if err == nil && int64(len(b)) > limit {
		return nil, errTooLarge
	}
	return b, err
}

func absPath(p string) string {
	if abs, err := filepath.Abs(p); err == nil {
		return abs
	}
	return p
}
