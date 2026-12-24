package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/felipebz/pipa/internal/sysenv"
	"github.com/felipebz/pipa/internal/winexec"
)

// omp has no RPC command for its updates, and its update.auto runs only as
// its interactive mode starts, which rpc-ui never goes through: pipa runs
// `omp update --check` and `omp update` itself. Their output is text for a
// person, with the same exit status whether a check found a version or not,
// and whether an install happened or omp left the install to whatever
// manages it. So the outcome comes from versions, not from wording: an
// install is what `omp --version` reports after it, and a check is the
// versions its output names.

// Outcomes of an update check, or of the install after it.
const (
	UpdateCurrent   = "current"
	UpdateAvailable = "available"
	UpdateInstalled = "updated"
	UpdateFailed    = "failed"
)

// UpdateInterval is the least time between two checks pipa starts on its
// own, as long as omp's own auto-update waits between two attempts.
const UpdateInterval = 6 * time.Hour

const (
	versionTimeout = 30 * time.Second
	checkTimeout   = 2 * time.Minute
	// installTimeout is omp's own deadline for a background install.
	installTimeout = 30 * time.Minute
)

// UpdateCheck is the outcome of an update check or install.
type UpdateCheck struct {
	// At is when it started, in Unix milliseconds.
	At     int64  `json:"at"`
	Result string `json:"result"`
	// Version is the version a check found (available) or an install put
	// in place (updated).
	Version string `json:"version,omitempty"`
	// Message is omp's last line of output, or why omp could not run, for a
	// failure.
	Message string `json:"message,omitempty"`
}

// UpdateStep tells what an update pass does as it starts it: "check", then
// "update" with the version it installs.
type UpdateStep func(step, version string)

// Updater runs omp's update commands for the omp tabs start, in the default
// profile.
type Updater struct {
	Executable string
	// Env is added to omp's environment.
	Env []string
}

// OmpVersion is the version an omp executable reports (omp/X.Y.Z), run
// with env added to its environment.
func OmpVersion(ctx context.Context, exe string, env ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, versionTimeout)
	defer cancel()
	cmd, err := winexec.Command(ctx, exe, "--version")
	if err != nil {
		return "", err
	}
	if len(env) > 0 {
		cmd.Env = append(sysenv.Environ(), env...)
	}
	HideConsole(cmd)
	out, err := cmd.Output()
	if err != nil {
		return "", err
	}
	return strings.TrimPrefix(strings.TrimSpace(string(out)), "omp/"), nil
}

// Pass is pipa's update pass: nothing when the last one (nil for none) ran
// less than UpdateInterval before now, unless force; else a check and, with
// update.auto on, the install of what it found. ran says whether it ran.
func (u Updater) Pass(ctx context.Context, last *UpdateCheck, now time.Time, force bool, step UpdateStep) (c UpdateCheck, ran bool) {
	if !force && last != nil {
		since := now.Sub(time.UnixMilli(last.At))
		// A last check in the future is a clock that went back: it does not hold the next.
		if since >= 0 && since < UpdateInterval {
			return UpdateCheck{}, false
		}
	}
	// An omp that cannot say only checks.
	auto, _ := u.AutoUpdate(ctx)
	step("check", "")
	c = u.Check(ctx)
	if c.Result != UpdateAvailable || !auto {
		return c, true
	}
	step("update", c.Version)
	return u.Install(ctx, c.Version), true
}

// AutoUpdate reads update.auto: whether omp installs its updates on its own.
func (u Updater) AutoUpdate(ctx context.Context) (bool, error) {
	out, err := u.cli(ctx, "config", "get", "update.auto", "--json")
	if err != nil {
		return false, err
	}
	var r struct {
		Value bool `json:"value"`
	}
	if err := json.Unmarshal(out, &r); err != nil {
		return false, fmt.Errorf("omp config get: %w", err)
	}
	return r.Value, nil
}

// SetAutoUpdate writes update.auto to the default profile's config.
func (u Updater) SetAutoUpdate(ctx context.Context, on bool) error {
	_, err := u.cli(ctx, "config", "set", "update.auto", strconv.FormatBool(on))
	return err
}

// Check runs `omp update --check`. A check names the version it runs; one
// that does not name it did not check, as for an install another app keeps
// up to date.
func (u Updater) Check(ctx context.Context) UpdateCheck {
	c := UpdateCheck{At: time.Now().UnixMilli()}
	current, err := u.version(ctx)
	if err != nil {
		return c.failed(err.Error())
	}
	out, err := u.update(ctx, checkTimeout, "--check")
	if err != nil {
		return c.failed(failureLine(out, err))
	}
	found := versionRe.FindAllString(stripANSI(out), -1)
	newest, named := "", false
	for _, v := range found {
		named = named || v == current
		if compareVersions(v, current) > 0 && (newest == "" || compareVersions(v, newest) > 0) {
			newest = v
		}
	}
	switch {
	case !named:
		return c.failed(failureLine(out, nil))
	case newest != "":
		c.Result, c.Version = UpdateAvailable, newest
	default:
		c.Result = UpdateCurrent
	}
	return c
}

// Install runs `omp update` for target, the version a check found. It
// installed when omp reports a new version after it; an omp already at
// target (another update put it there) is current.
func (u Updater) Install(ctx context.Context, target string) UpdateCheck {
	c := UpdateCheck{At: time.Now().UnixMilli()}
	before, err := u.version(ctx)
	if err != nil {
		return c.failed(err.Error())
	}
	if target != "" && compareVersions(before, target) >= 0 {
		c.Result = UpdateCurrent
		return c
	}
	out, err := u.update(ctx, installTimeout)
	after, verr := u.version(ctx)
	switch {
	case err != nil:
		return c.failed(failureLine(out, err))
	case verr != nil:
		return c.failed(verr.Error())
	case after == before:
		// omp left the install alone (Nix, a source checkout) or the installer did nothing.
		return c.failed(failureLine(out, nil))
	}
	c.Result, c.Version = UpdateInstalled, after
	return c
}

func (c UpdateCheck) failed(message string) UpdateCheck {
	c.Result, c.Message = UpdateFailed, message
	return c
}

func (u Updater) version(ctx context.Context) (string, error) {
	v, err := OmpVersion(ctx, u.exe(), u.env()...)
	if err != nil {
		return "", fmt.Errorf("omp --version: %w", err)
	}
	return v, nil
}

// update runs omp update with args and returns all it printed.
func (u Updater) update(ctx context.Context, timeout time.Duration, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd, err := winexec.Command(ctx, u.exe(), append([]string{"update"}, args...)...)
	if err != nil {
		return "", err
	}
	cmd.Dir = os.TempDir()
	cmd.Env = append(sysenv.Environ(), u.env()...)
	HideConsole(cmd)
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func (u Updater) cli(ctx context.Context, args ...string) ([]byte, error) {
	// No project folder: its config could set update.auto over the profile's.
	return runCLI(ctx, u.exe(), os.TempDir(), u.env(), versionTimeout, args...)
}

func (u Updater) exe() string {
	if u.Executable == "" {
		return "omp"
	}
	return u.Executable
}

// env is omp's environment for its update commands: the default profile,
// no colors, and the executable's folder first in PATH. omp updates the omp
// PATH finds, which for pipa started from a desktop launcher may not be the
// one it runs.
func (u Updater) env() []string {
	env := append(append([]string(nil), u.Env...), "OMP_PROFILE=", "NO_COLOR=1", "FORCE_COLOR=0")
	if filepath.IsAbs(u.Executable) {
		env = append(env, "PATH="+filepath.Dir(u.Executable)+string(os.PathListSeparator)+os.Getenv("PATH"))
	}
	return env
}

var (
	versionRe = regexp.MustCompile(`\b\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\b`)
	ansiRe    = regexp.MustCompile("\x1b\\[[0-9;?]*[A-Za-z]")
)

func stripANSI(s string) string { return ansiRe.ReplaceAllString(s, "") }

// failureLine is the line that says what went wrong, else the last line omp
// printed, else how it ended.
func failureLine(out string, err error) string {
	out = stripANSI(out)
	if line := errorLine(out); line != "" {
		return line
	}
	lines := strings.Split(strings.TrimSpace(out), "\n")
	if last := strings.TrimSpace(lines[len(lines)-1]); last != "" {
		return last
	}
	if err == nil {
		return ""
	}
	var ee *exec.ExitError
	if errors.As(err, &ee) {
		return ee.String()
	}
	return err.Error()
}

// compareVersions orders X.Y.Z versions, a prerelease (X.Y.Z-tag) before
// its release.
func compareVersions(a, b string) int {
	a, aPre, _ := strings.Cut(a, "-")
	b, bPre, _ := strings.Cut(b, "-")
	as, bs := strings.Split(a, "."), strings.Split(b, ".")
	for i := range max(len(as), len(bs)) {
		var x, y int
		if i < len(as) {
			x, _ = strconv.Atoi(as[i])
		}
		if i < len(bs) {
			y, _ = strconv.Atoi(bs[i])
		}
		if x != y {
			return x - y
		}
	}
	switch {
	case aPre == bPre:
		return 0
	case aPre == "":
		return 1
	case bPre == "":
		return -1
	}
	return strings.Compare(aPre, bPre)
}
