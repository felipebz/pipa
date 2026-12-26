package main

import (
	"bytes"
	"errors"
	"fmt"
	"net/url"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"github.com/felipebz/pipa/internal/sysenv"
)

// EditorChoice is the editor files open in: "auto" (the first preset found
// in PATH), a preset's id, or "custom" with Command.
type EditorChoice struct {
	Preset  string `json:"preset"`
	Command string `json:"command,omitempty"`
}

// EditorOption is a preset for the settings: whether its command is in PATH.
type EditorOption struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Available bool   `json:"available"`
}

type editorPreset struct {
	id, name string
	// commands are tried in order; the first one in PATH runs.
	commands []string
	// at is the arguments that open file at a line and column.
	at func(file string, line, col int) []string
}

func fileLineCol(file string, line, col int) string {
	return file + ":" + strconv.Itoa(line) + ":" + strconv.Itoa(col)
}

// editorPresets are tried in this order by "auto".
var editorPresets = []editorPreset{
	{"vscode", "VS Code", []string{"code"}, func(f string, l, c int) []string { return []string{"-g", fileLineCol(f, l, c)} }},
	{"cursor", "Cursor", []string{"cursor"}, func(f string, l, c int) []string { return []string{"-g", fileLineCol(f, l, c)} }},
	{"zed", "Zed", []string{"zed"}, func(f string, l, c int) []string { return []string{fileLineCol(f, l, c)} }},
	{"sublime", "Sublime Text", []string{"subl"}, func(f string, l, c int) []string { return []string{fileLineCol(f, l, c)} }},
	{"jetbrains", "JetBrains", []string{"idea", "goland", "webstorm", "pycharm", "phpstorm", "rider", "clion", "rubymine", "rustrover"},
		func(f string, l, c int) []string {
			return []string{"--line", strconv.Itoa(l), "--column", strconv.Itoa(c), f}
		}},
}

// editors lists the presets, marking those whose command lookPath finds.
func editors(lookPath func(string) (string, error)) []EditorOption {
	out := make([]EditorOption, len(editorPresets))
	for i, p := range editorPresets {
		_, err := p.find(lookPath)
		out[i] = EditorOption{ID: p.id, Name: p.name, Available: err == nil}
	}
	return out
}

func (p editorPreset) find(lookPath func(string) (string, error)) (string, error) {
	for _, c := range p.commands {
		if exe, err := lookPath(c); err == nil {
			return exe, nil
		}
	}
	return "", fmt.Errorf("%s: %s not found in PATH", p.name, strings.Join(p.commands, ", "))
}

// args opens file at line and col, or without a line (0) the file alone: one
// already open then keeps its cursor where it is.
func (p editorPreset) args(file string, line, col int) []string {
	if line < 1 {
		return []string{file}
	}
	return p.at(file, line, max(col, 1))
}

// errNoEditor: no editor is chosen and none is found; the file opens as a link does.
var errNoEditor = errors.New("no editor")

// editorCommand is the program and arguments that open file at line and col (0
// for none) with the chosen editor. file is never the program: it only fills
// arguments. A custom command, which may name both, gets 1 for none.
func editorCommand(choice EditorChoice, lookPath func(string) (string, error), file string, line, col int) (string, []string, error) {
	switch choice.Preset {
	case "custom":
		words, err := splitCommand(choice.Command)
		if err != nil {
			return "", nil, err
		}
		if len(words) == 0 {
			return "", nil, errors.New("the custom editor command is empty")
		}
		if strings.Contains(words[0], "{") {
			return "", nil, errors.New("the custom editor command must start with a program, not a placeholder")
		}
		exe, err := lookPath(words[0])
		if err != nil {
			return "", nil, err
		}
		r := strings.NewReplacer("{file}", file, "{line}", strconv.Itoa(max(line, 1)), "{col}", strconv.Itoa(max(col, 1)))
		args := make([]string, 0, len(words))
		hasFile := false
		for _, w := range words[1:] {
			hasFile = hasFile || strings.Contains(w, "{file}")
			args = append(args, r.Replace(w))
		}
		if !hasFile {
			args = append(args, file)
		}
		return exe, args, nil
	case "", "auto":
		for _, p := range editorPresets {
			if exe, err := p.find(lookPath); err == nil {
				return exe, p.args(file, line, col), nil
			}
		}
		return "", nil, errNoEditor
	}
	for _, p := range editorPresets {
		if p.id == choice.Preset {
			exe, err := p.find(lookPath)
			if err != nil {
				return "", nil, err
			}
			return exe, p.args(file, line, col), nil
		}
	}
	return "", nil, fmt.Errorf("unknown editor %q", choice.Preset)
}

// splitCommand splits a command into words at spaces, keeping what is in
// double or single quotes together. No shell sees it.
func splitCommand(s string) ([]string, error) {
	var words []string
	var cur strings.Builder
	in, quote := false, rune(0)
	for _, r := range s {
		switch {
		case quote != 0:
			if r == quote {
				quote = 0
			} else {
				cur.WriteRune(r)
			}
		case r == '"' || r == '\'':
			quote, in = r, true
		case r == ' ' || r == '\t':
			if in {
				words = append(words, cur.String())
				cur.Reset()
				in = false
			}
		default:
			cur.WriteRune(r)
			in = true
		}
	}
	if quote != 0 {
		return nil, errors.New("the custom editor command has an unclosed quote")
	}
	if in {
		words = append(words, cur.String())
	}
	return words, nil
}

// regularFile resolves a path as a link does and requires a regular file.
func regularFile(base, target string) (string, os.FileInfo, error) {
	path, info, err := statLink(base, target)
	if err == nil && !info.Mode().IsRegular() {
		err = fmt.Errorf("not a file: %s", path)
	}
	return path, info, err
}

// OpenInEditor opens a file tab id names at a line and column (1-based; 0 for
// none) in the editor chosen in the settings, run without a shell from base,
// the tab's folder. Without an editor, the file opens as a link to it does.
func (s *OmpService) OpenInEditor(id, base, target string, line, col int) error {
	if _, err := s.localTab(id); err != nil {
		return err
	}
	path, info, err := regularFile(base, target)
	if err != nil {
		return err
	}
	return s.edit(base, path, info, line, col)
}

// edit opens the file at path as OpenInEditor says.
func (s *OmpService) edit(base, path string, info os.FileInfo, line, col int) error {
	exe, args, err := editorCommand(s.Preferences().Editor, sysenv.LookPath, path, line, col)
	if errors.Is(err, errNoEditor) {
		return openPath(path, info)
	}
	if err != nil {
		return err
	}
	cmd, err := editorProcess(exe, args)
	if err != nil {
		return err
	}
	if st, err := os.Stat(base); err == nil && st.IsDir() {
		cmd.Dir = base
	}
	return runEditor(cmd)
}

// runEditor starts the editor and waits briefly: most return at once after
// handing the file to a running window, and an error then shows. One still
// running after that is fine (a JetBrains launcher that started the IDE).
func runEditor(cmd *exec.Cmd) error {
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		if err != nil {
			if msg := strings.TrimSpace(stderr.String()); msg != "" {
				return fmt.Errorf("%w: %s", err, firstLine(msg))
			}
			return err
		}
		return nil
	case <-time.After(3 * time.Second):
		return nil
	}
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return strings.TrimSpace(s[:i])
	}
	return s
}

// Editors lists the editor presets and whether each is in PATH.
func (s *OmpService) Editors() []EditorOption {
	return editors(sysenv.LookPath)
}

// networkPath tells whether a link target leads to another machine: a UNC
// path (\\host\share, //host/share, \\?\UNC\, \\.\) or a file:// URL with a
// host. Merely looking one up makes Windows connect to the host over SMB and
// send it the user's NTLM hash, so text in a reply must not cause it.
func networkPath(target, resolved string) bool {
	t := strings.TrimSpace(target)
	if strings.HasPrefix(strings.ToLower(t), "file:") {
		if u, err := url.Parse(t); err != nil || (u.Host != "" && !strings.EqualFold(u.Host, "localhost")) {
			return true
		}
	}
	// resolveLink undoes URL escapes: %5C%5Chost is \\host there.
	unescaped, _ := url.PathUnescape(t)
	for _, p := range []string{t, unescaped, resolved} {
		if strings.HasPrefix(p, `\\`) || strings.HasPrefix(p, "//") || strings.HasPrefix(p, `\/`) || strings.HasPrefix(p, `/\`) {
			return true
		}
	}
	return false
}

// maxExisting caps one ExistingFiles call: a reply's code spans and a
// command's output are checked a screenful at a time.
const maxExisting = 500

// FoundFile is where a path that a reply names leads.
type FoundFile struct {
	// Base is the folder it was found from, "" for one that needs none (absolute, file:).
	Base string `json:"base"`
	// Path is the whole of it, to show.
	Path string `json:"path"`
	Dir  bool   `json:"dir"`
}

// ExistingFiles tells which targets a reply of tab id names are files or
// folders, resolved as links are against the first of bases that has them:
// what is worth making a link to open, and what it opens. It runs with no
// click, so network paths and folders are left out without touching them; a
// click still opens one (OpenInEditor).
func (s *OmpService) ExistingFiles(id string, bases, targets []string) (map[string]FoundFile, error) {
	if _, err := s.localTab(id); err != nil {
		return nil, err
	}
	return existingFiles(bases, targets), nil
}

func existingFiles(bases, targets []string) map[string]FoundFile {
	out := map[string]FoundFile{}
	find := func(t, base, path string) bool {
		if networkPath(t, path) {
			return false
		}
		info, err := statFile(path)
		if err != nil || !info.Mode().IsRegular() && !info.IsDir() {
			return false
		}
		out[t] = FoundFile{Base: base, Path: path, Dir: info.IsDir()}
		return true
	}
	for i, t := range targets {
		if i == maxExisting {
			break
		}
		if path, err := resolveLink("", t); err == nil {
			find(t, "", path)
			continue
		}
		for _, base := range bases {
			if networkPath(base, base) {
				continue
			}
			if path, err := resolveLink(base, t); err == nil && find(t, base, path) {
				break
			}
		}
	}
	return out
}

// statFile is os.Stat; tests watch what ExistingFiles looks up.
var statFile = os.Stat
