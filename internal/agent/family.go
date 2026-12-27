package agent

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"time"
)

//go:embed family.ts
var familyExtension string

// familyArgs is the omp that says a folder's family: it loads and starts
// nothing of the user's, neither extensions nor MCP servers.
var familyArgs = []string{"--mode", "rpc", "--no-session", "--no-title", "--no-extensions", "--no-lsp", "--no-skills", "--only-mcp=pipa-none"}

// FamilySessionDirs asks omp where it keeps the conversations of cwd, first,
// and of the same folder in the other checkouts of its repository, those of
// worktrees since removed included (family.ts). opts says how to start omp and
// its profile. An omp that cannot tell is an error.
func FamilySessionDirs(ctx context.Context, opts Options, cwd string) ([]string, error) {
	// Started in an empty folder, omp reads nothing of the project's.
	dir, err := os.MkdirTemp("", "pipa-family-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	ext := filepath.Join(dir, "family.ts")
	if err := os.WriteFile(ext, []byte(familyExtension), 0o600); err != nil {
		return nil, err
	}
	mark := newMark()
	ask, err := json.Marshal(map[string]string{"mark": mark, "cwd": cwd})
	if err != nil {
		return nil, err
	}
	args := append(append(append([]string{}, familyArgs...), "-e", ext), opts.ExtraArgs...)
	out, err := runCLI(ctx, opts.Executable, dir, append(configEnv(opts), "PIPA_FAMILY="+string(ask)), 30*time.Second, args...)
	// It may end badly after it answered, for want of a model.
	_, line, done := strings.Cut(string(out), "\n"+mark+" ")
	if err != nil && !done {
		return nil, err
	}
	line, _, _ = strings.Cut(line, "\n")
	var said struct {
		Dirs  []string `json:"dirs"`
		Error string   `json:"error"`
	}
	if err := json.Unmarshal([]byte(line), &said); err != nil || said.Error != "" || len(said.Dirs) == 0 {
		return nil, errors.New("this omp cannot tell a folder's worktrees: " + said.Error)
	}
	return said.Dirs, nil
}
