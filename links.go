package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unicode/utf8"
)

// OpenPath opens a local file a link in a reply of tab id points to: target
// is the link as written, a path relative to base (the conversation's
// folder), an absolute path or a file:// URL. Documents open in their default
// app, folders in the file manager; anything else, which could run code, is
// only shown in its folder.
func (s *OmpService) OpenPath(id, base, target string) error {
	if _, err := s.localTab(id); err != nil {
		return err
	}
	path, info, err := statLink(base, target)
	if err != nil {
		return err
	}
	return openPath(path, info)
}

// OpenLink opens the file a link in a reply points to, id and target as in
// OpenPath, at the line and column the link names (1-based; 0 for none): in
// the editor when inEditor says so, else as OpenPath does.
func (s *OmpService) OpenLink(id, base, target string, line, col int) error {
	if _, err := s.localTab(id); err != nil {
		return err
	}
	path, info, err := statLink(base, target)
	if err != nil {
		return err
	}
	if inEditor(path, info, line) {
		return s.edit(base, path, info, line, col)
	}
	return openPath(path, info)
}

// inEditor tells whether a link opens this file in the editor: text, when the
// link names a line or the file is not one of the documents, as code is.
func inEditor(path string, info os.FileInfo, line int) bool {
	return info.Mode().IsRegular() && (line > 0 || !isDocument(path)) && isTextFile(path)
}

// statLink is what a link leads to, which must be there.
func statLink(base, target string) (string, os.FileInfo, error) {
	path, err := resolveLink(base, target)
	if err != nil {
		return "", nil, err
	}
	info, err := os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return "", nil, fmt.Errorf("not found: %s", path)
	}
	return path, info, err
}

// openPath opens what is at path as OpenPath says.
func openPath(path string, info os.FileInfo) error {
	switch {
	case info.IsDir():
		return showInFolder(path, false)
	case isDocument(path):
		return openFile(path)
	default:
		return showInFolder(path, true)
	}
}

// isTextFile tells whether a regular file holds text, by how it starts.
func isTextFile(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	head := make([]byte, sniffBytes)
	n, err := io.ReadFull(f, head)
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		return false
	}
	return isText(head[:n])
}

// ReadText reads a text file the UI shows whole for tab id, as the plan an
// approval asks about: target is an absolute path or a file:// URL. A network
// path is refused without being touched, and so are a binary file, one larger
// than omp reads and one that is not UTF-8: the error is what readOne says
// ("network", "unreadable"), "binary" or "encoding".
func (s *OmpService) ReadText(id, target string) (string, error) {
	if _, err := s.localTab(id); err != nil {
		return "", err
	}
	path, err := resolveLink("", target)
	if networkPath(target, path) {
		return "", errors.New("network")
	}
	if err != nil || !filepath.IsAbs(path) {
		return "", errors.New("unreadable")
	}
	f := readOne(path)
	switch {
	case f.Error != "":
		return "", errors.New(f.Error)
	case f.Kind != "text":
		return "", errors.New("binary")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New("unreadable")
	}
	b = bytes.TrimPrefix(b, []byte("\ufeff"))
	// UTF-16 and the old one-byte encodings: the UI would get other characters.
	if !utf8.Valid(b) {
		return "", errors.New("encoding")
	}
	return string(b), nil
}

// ReadImage reads an image a reply shows inline (<img src="...">): id and
// target as in OpenPath. The result is a DroppedFile, with Error set when the
// file is missing, too large, not an image or on the network. SVG is taken by
// its extension, as content sniffing reads it as XML.
func (s *OmpService) ReadImage(id, base, target string) (DroppedFile, error) {
	if _, err := s.localTab(id); err != nil {
		return DroppedFile{}, err
	}
	return readImage(base, target), nil
}

func readImage(base, target string) DroppedFile {
	path, err := resolveLink(base, target)
	if err != nil {
		return DroppedFile{Name: target, Error: "unreadable"}
	}
	// A reply shows its images with no click: a network path is never read.
	if networkPath(target, path) {
		return DroppedFile{Name: target, Error: "network"}
	}
	img := readOne(path)
	if img.Kind == "image" || (img.Error != "" && img.Error != "binary") {
		return img
	}
	img = DroppedFile{Name: img.Name, Size: img.Size, Error: "notImage"}
	if !strings.EqualFold(filepath.Ext(path), ".svg") {
		return img
	}
	// readOne took only regular files; an SVG is bounded as any image.
	if img.Size > maxDroppedImage {
		img.Error = "tooLarge"
		return img
	}
	f, err := os.Open(path)
	if err != nil {
		return img
	}
	defer f.Close()
	b, err := readAtMost(f, maxDroppedImage)
	if errors.Is(err, errTooLarge) {
		img.Error = "tooLarge"
	} else if err == nil {
		img.Error, img.Kind, img.MimeType, img.Data = "", "image", "image/svg+xml", base64.StdEncoding.EncodeToString(b)
	}
	return img
}

// resolveLink turns a link target into an absolute file path. A query or
// fragment is dropped: they mean nothing to a file.
func resolveLink(base, target string) (string, error) {
	target = strings.TrimSpace(target)
	if strings.HasPrefix(strings.ToLower(target), "file:") {
		u, err := url.Parse(target)
		if err != nil {
			return "", err
		}
		p := u.Path
		// file:///C:/x has the path /C:/x; file://server/share/x is a UNC path.
		if runtime.GOOS == "windows" {
			if u.Host != "" && u.Host != "localhost" {
				p = `\\` + u.Host + p
			} else if len(p) > 2 && p[0] == '/' && p[2] == ':' {
				p = p[1:]
			}
		}
		return filepath.Clean(filepath.FromSlash(p)), nil
	}
	if i := strings.IndexAny(target, "?#"); i >= 0 {
		target = target[:i]
	}
	if p, err := url.PathUnescape(target); err == nil {
		target = p
	}
	if target == "" {
		return "", errors.New("empty link")
	}
	target = filepath.FromSlash(target)
	if filepath.IsAbs(target) {
		return filepath.Clean(target), nil
	}
	if !filepath.IsAbs(base) {
		return "", fmt.Errorf("no folder to resolve %s against", target)
	}
	return filepath.Join(base, target), nil
}

// isDocument tells whether a link opens this file in its default app.
func isDocument(path string) bool {
	return documents[strings.ToLower(filepath.Ext(path))]
}

// documents are the file types a link opens in their default app.
var documents = map[string]bool{
	".html": true, ".htm": true, ".pdf": true, ".txt": true, ".md": true, ".csv": true, ".json": true,
	".xml": true, ".log": true, ".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".webp": true,
	".svg": true, ".docx": true, ".xlsx": true, ".pptx": true,
	".mp3": true, ".wav": true, ".m4a": true, ".aac": true, ".flac": true, ".ogg": true, ".oga": true, ".opus": true,
	".mp4": true, ".m4v": true, ".mov": true, ".webm": true, ".mkv": true,
}
