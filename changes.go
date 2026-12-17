package main

import (
	"context"
	"errors"
	"path/filepath"

	"github.com/felipebz/pipa/internal/changes"
	"github.com/felipebz/pipa/internal/trash"
	"github.com/wailsapp/wails/v3/pkg/application"
)

// ChangeList is what changed in the git repository a tab's folder is in.
type ChangeList struct {
	// Repo is false when the folder is not in a git repository; the UI then
	// works from the agent's own edits.
	Repo bool `json:"repo"`
	// Root is the repository's top folder; Prefix is the tab's folder inside
	// it, with forward slashes ("" at the top).
	Root   string         `json:"root"`
	Prefix string         `json:"prefix"`
	Files  []changes.File `json:"files"`
}

// Changes lists the files of the tab's repository that differ from HEAD.
func (s *OmpService) Changes(id string) (ChangeList, error) {
	t, err := s.tab(id)
	if err != nil {
		return ChangeList{}, err
	}
	ctx := context.Background()
	r, err := changes.Open(ctx, t.Cwd)
	if errors.Is(err, changes.ErrNotRepo) {
		return ChangeList{Files: []changes.File{}}, nil
	}
	if err != nil {
		return ChangeList{}, err
	}
	files, err := r.Files(ctx)
	if err != nil {
		return ChangeList{}, err
	}
	if files == nil {
		files = []changes.File{}
	}
	list := ChangeList{Repo: true, Root: r.Root, Files: files}
	if cwd, err := filepath.EvalSymlinks(t.Cwd); err == nil {
		if rel, err := filepath.Rel(r.Root, cwd); err == nil && rel != "." {
			list.Prefix = filepath.ToSlash(rel)
		}
	}
	return list, nil
}

// FileDiff is one changed file's diff against HEAD; path is relative to the
// repository root.
func (s *OmpService) FileDiff(id, path string) (changes.Diff, error) {
	r, err := s.repo(id)
	if err != nil {
		return changes.Diff{}, err
	}
	return r.Diff(context.Background(), path)
}

// CopyPatch puts a patch of the given files' changes against HEAD, binary
// ones included, on the clipboard, for `git apply`; paths are relative to
// the repository root. The clipboard is set natively: the page may only
// write to it within a click, which reading the patch outlasts.
func (s *OmpService) CopyPatch(id string, paths []string) error {
	r, err := s.repo(id)
	if err != nil {
		return err
	}
	patch, err := r.Patch(context.Background(), paths)
	if err != nil {
		return err
	}
	if !application.Get().Clipboard.SetText(patch) {
		return errors.New("the clipboard refused the patch")
	}
	return nil
}

// RevertFile undoes a file's changes: back to HEAD, or to the trash for a
// file HEAD does not have.
func (s *OmpService) RevertFile(id, path string) error {
	r, err := s.repo(id)
	if err != nil {
		return err
	}
	return r.Revert(context.Background(), path, trash.Move)
}

func (s *OmpService) repo(id string) (*changes.Repo, error) {
	t, err := s.tab(id)
	if err != nil {
		return nil, err
	}
	return changes.Open(context.Background(), t.Cwd)
}
