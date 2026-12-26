package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// fakeUpdate answers omp --version and omp update [--check] as omp does,
// for an install whose version is in dir/version (19.8.0 at first) and a
// newest release PIPA_FAKE_LATEST (the installed one when unset). Each
// update run is logged to dir/update-calls with its arguments, profile, the
// first PATH entry and NO_COLOR. PIPA_FAKE_UPDATE picks a failure:
//   - offline: the check fails, as without network
//   - broken: the check works, the installer fails
//   - nix: the install is refused with status 0, as omp does for Nix
//   - managed: both are refused with status 0, as for an install Tern keeps
//   - crash: the installer dies of an error
func fakeUpdate(dir string, args []string) int {
	file := filepath.Join(dir, "version")
	current := "19.8.0"
	if b, err := os.ReadFile(file); err == nil {
		current = string(b)
	}
	if args[0] == "--version" {
		fmt.Println("omp/" + current)
		return 0
	}
	profile, set := os.LookupEnv("OMP_PROFILE")
	path, _, _ := strings.Cut(os.Getenv("PATH"), string(os.PathListSeparator))
	if f, err := os.OpenFile(filepath.Join(dir, "update-calls"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
		fmt.Fprintf(f, "%q profile=%v%q path=%q color=%q\n", args[1:], set, profile, path, os.Getenv("NO_COLOR"))
		f.Close()
	}
	failure := os.Getenv("PIPA_FAKE_UPDATE")
	if failure == "managed" {
		fmt.Println("/opt/tern/bin/omp is installed and kept up to date by Tern; update it from Tern.")
		return 0
	}
	fmt.Println("Current version: " + current)
	if failure == "offline" {
		fmt.Fprintln(os.Stderr, "Failed to check for updates: Unable to connect. Is the computer able to access the url?")
		return 1
	}
	latest := cmpOr(os.Getenv("PIPA_FAKE_LATEST"), current)
	if CompareVersions(latest, current) <= 0 {
		fmt.Println("✓ Already up to date")
		return 0
	}
	fmt.Println("New version available: " + latest)
	if slices.Contains(args, "--check") {
		return 0
	}
	switch failure {
	case "broken":
		fmt.Fprintln(os.Stderr, "Update failed: EACCES: permission denied, rename '/usr/local/bin/omp'")
		return 1
	case "crash":
		fmt.Fprint(os.Stderr, bunCrash)
		return 1
	case "nix":
		fmt.Println("This installation is managed by Nix and cannot update itself.")
		fmt.Println("Update the flake input or profile that provides omp, then rebuild.")
		return 0
	}
	fmt.Println("Downloading omp " + latest + "…")
	_ = os.WriteFile(file, []byte(latest), 0o644)
	fmt.Println("✓ Updated to " + latest)
	return 0
}

// fakeBoolSetting answers omp config get and set for a boolean setting
// (update.auto, hideThinkingBlock, thinkingTitles), kept per profile in
// dir/<key>-<profile>; omp's default for all of them is off.
func fakeBoolSetting(dir, profile, key string, args []string) int {
	file := filepath.Join(dir, key+"-"+profile)
	switch args[0] {
	case "get":
		value := "false"
		if b, err := os.ReadFile(file); err == nil {
			value = string(b)
		}
		fmt.Printf(`{"key":%q,"value":%s,"type":"boolean"}`+"\n", key, value)
	case "set":
		if len(args) < 3 || (args[2] != "true" && args[2] != "false") {
			fmt.Fprintln(os.Stderr, "Error: Invalid boolean value")
			return 1
		}
		_ = os.WriteFile(file, []byte(args[2]), 0o644)
		fmt.Println("✓ Set " + key + " = " + args[2])
	}
	return 0
}

func cmpOr(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// fakeUpdater is an Updater on the fake omp, with its state in a folder of its own.
func fakeUpdater(t *testing.T, env ...string) (Updater, string) {
	t.Helper()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	return Updater{Executable: exe, Env: append([]string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}, env...)}, dir
}

func installed(t *testing.T, dir string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, "version"))
	if os.IsNotExist(err) {
		return "19.8.0"
	}
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func updateCalls(t *testing.T, dir string) []string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, "update-calls"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimSpace(string(b)), "\n")
}

func TestUpdateCheck(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name    string
		env     []string
		want    UpdateCheck
		message string
	}{
		{name: "newer", env: []string{"PIPA_FAKE_LATEST=19.8.2"}, want: UpdateCheck{Result: UpdateAvailable, Version: "19.8.2"}},
		{name: "same", want: UpdateCheck{Result: UpdateCurrent}},
		{name: "older", env: []string{"PIPA_FAKE_LATEST=19.7.9"}, want: UpdateCheck{Result: UpdateCurrent}},
		{name: "offline", env: []string{"PIPA_FAKE_LATEST=19.8.2", "PIPA_FAKE_UPDATE=offline"}, want: UpdateCheck{Result: UpdateFailed, Message: "Failed to check for updates: Unable to connect. Is the computer able to access the url?"}},
		// Status 0 and no version: omp did not check.
		{name: "managed", env: []string{"PIPA_FAKE_LATEST=19.8.2", "PIPA_FAKE_UPDATE=managed"}, want: UpdateCheck{Result: UpdateFailed, Message: "/opt/tern/bin/omp is installed and kept up to date by Tern; update it from Tern."}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			u, dir := fakeUpdater(t, tc.env...)
			before := time.Now().UnixMilli()
			got := u.Check(ctx)
			if got.At < before || got.At > time.Now().UnixMilli() {
				t.Errorf("at %d, want the time it ran", got.At)
			}
			got.At = 0
			if got != tc.want {
				t.Errorf("got %+v, want %+v", got, tc.want)
			}
			// A check installs nothing.
			if v := installed(t, dir); v != "19.8.0" {
				t.Errorf("installed %s", v)
			}
			if calls := updateCalls(t, dir); len(calls) != 1 || !strings.HasPrefix(calls[0], `["--check"]`) {
				t.Errorf("calls %q", calls)
			}
		})
	}
}

func TestUpdateInstall(t *testing.T) {
	ctx := context.Background()
	u, dir := fakeUpdater(t, "PIPA_FAKE_LATEST=19.8.2")
	got := u.Install(ctx, "19.8.2")
	got.At = 0
	if want := (UpdateCheck{Result: UpdateInstalled, Version: "19.8.2"}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	// The omp pipa runs is the one PATH finds first, in the default
	// profile, without colors.
	want := fmt.Sprintf(`[] profile=true"" path=%q color="1"`, filepath.Dir(u.Executable))
	if calls := updateCalls(t, dir); !slices.Equal(calls, []string{want}) {
		t.Errorf("calls %q, want %q", calls, want)
	}

	// Already there (another update put it there): nothing runs.
	got = u.Install(ctx, "19.8.2")
	got.At = 0
	if got != (UpdateCheck{Result: UpdateCurrent}) {
		t.Errorf("again: %+v", got)
	}
	if calls := updateCalls(t, dir); len(calls) != 1 {
		t.Errorf("again ran omp update: %q", calls)
	}
}

func TestUpdateInstallFailures(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct{ failure, message string }{
		{"broken", "Update failed: EACCES: permission denied, rename '/usr/local/bin/omp'"},
		// Status 0, but the version did not move.
		{"nix", "Update the flake input or profile that provides omp, then rebuild."},
		{"offline", "Failed to check for updates: Unable to connect. Is the computer able to access the url?"},
		// Not the last line of the stack it printed.
		{"crash", bunCrashLine},
	} {
		t.Run(tc.failure, func(t *testing.T) {
			u, dir := fakeUpdater(t, "PIPA_FAKE_LATEST=19.8.2", "PIPA_FAKE_UPDATE="+tc.failure)
			got := u.Install(ctx, "19.8.2")
			got.At = 0
			if want := (UpdateCheck{Result: UpdateFailed, Message: tc.message}); got != want {
				t.Errorf("got %+v, want %+v", got, want)
			}
			if v := installed(t, dir); v != "19.8.0" {
				t.Errorf("installed %s", v)
			}
		})
	}
}

func TestUpdatePassFollowsAutoUpdate(t *testing.T) {
	ctx := context.Background()
	for _, auto := range []bool{false, true} {
		t.Run(fmt.Sprint("auto=", auto), func(t *testing.T) {
			u, dir := fakeUpdater(t, "PIPA_FAKE_LATEST=19.8.2")
			if err := u.SetAutoUpdate(ctx, auto); err != nil {
				t.Fatal(err)
			}
			var steps []string
			got, ran := u.Pass(ctx, nil, time.Now(), false, func(step, version string) { steps = append(steps, strings.TrimSpace(step+" "+version)) })
			got.At = 0
			want, wantSteps, wantInstalled := UpdateCheck{Result: UpdateAvailable, Version: "19.8.2"}, []string{"check"}, "19.8.0"
			if auto {
				want, wantSteps, wantInstalled = UpdateCheck{Result: UpdateInstalled, Version: "19.8.2"}, []string{"check", "update 19.8.2"}, "19.8.2"
			}
			if !ran || got != want {
				t.Errorf("got %+v (ran %v), want %+v", got, ran, want)
			}
			if !slices.Equal(steps, wantSteps) {
				t.Errorf("steps %q, want %q", steps, wantSteps)
			}
			if v := installed(t, dir); v != wantInstalled {
				t.Errorf("installed %s, want %s", v, wantInstalled)
			}
		})
	}

	// update.auto on, nothing newer: the check is all.
	u, dir := fakeUpdater(t)
	if err := u.SetAutoUpdate(ctx, true); err != nil {
		t.Fatal(err)
	}
	if got, _ := u.Pass(ctx, nil, time.Now(), false, func(string, string) {}); got.Result != UpdateCurrent {
		t.Errorf("nothing newer: %+v", got)
	}
	if calls := updateCalls(t, dir); len(calls) != 1 {
		t.Errorf("nothing newer: calls %q", calls)
	}
}

func TestUpdatePassInterval(t *testing.T) {
	ctx := context.Background()
	now := time.Now()
	at := func(ago time.Duration) *UpdateCheck { return &UpdateCheck{At: now.Add(-ago).UnixMilli(), Result: UpdateCurrent} }
	for _, tc := range []struct {
		name  string
		last  *UpdateCheck
		force bool
		ran   bool
	}{
		{"never checked", nil, false, true},
		{"an hour ago", at(time.Hour), false, false},
		{"just under the interval", at(UpdateInterval - time.Minute), false, false},
		{"past the interval", at(UpdateInterval + time.Minute), false, true},
		{"asked for", at(time.Hour), true, true},
		{"clock went back", at(-time.Hour), false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			u, dir := fakeUpdater(t, "PIPA_FAKE_LATEST=19.8.2")
			_, ran := u.Pass(ctx, tc.last, now, tc.force, func(string, string) {})
			if ran != tc.ran {
				t.Errorf("ran %v, want %v", ran, tc.ran)
			}
			// Not due: omp does not even start.
			_, configRead := os.Stat(filepath.Join(dir, "config-calls"))
			if calls := updateCalls(t, dir); (len(calls) > 0) != tc.ran || (configRead == nil) != tc.ran {
				t.Errorf("calls %q, config read %v", calls, configRead == nil)
			}
		})
	}
}

func TestAutoUpdateSetting(t *testing.T) {
	ctx := context.Background()
	u, dir := fakeUpdater(t, "OMP_PROFILE=work")
	if on, err := u.AutoUpdate(ctx); err != nil || on {
		t.Fatalf("default: %v %v", on, err)
	}
	if err := u.SetAutoUpdate(ctx, true); err != nil {
		t.Fatal(err)
	}
	if on, err := u.AutoUpdate(ctx); err != nil || !on {
		t.Fatalf("after set: %v %v", on, err)
	}
	// The default profile's, whatever profile pipa itself was started in.
	b, err := os.ReadFile(filepath.Join(dir, "config-calls"))
	if err != nil {
		t.Fatal(err)
	}
	for _, line := range strings.Split(strings.TrimSpace(string(b)), "\n") {
		if !strings.HasPrefix(line, `"" `) {
			t.Errorf("not the default profile: %s", line)
		}
	}

	old, _ := fakeUpdater(t, "PIPA_FAKE_OLD_OMP=1")
	if _, err := old.AutoUpdate(ctx); err == nil || !strings.Contains(err.Error(), "Unknown setting: update.auto") {
		t.Errorf("an omp without the setting: %v", err)
	}
}

func TestCompareVersions(t *testing.T) {
	for _, tc := range []struct {
		a, b string
		want int
	}{
		{"19.8.2", "19.8.0", 1},
		{"19.10.0", "19.9.9", 1},
		{"19.8.0", "19.8.0", 0},
		{"19.8.0-canary.1", "19.8.0", -1},
		{"19.8.0", "19.7.0-canary.3", 1},
		{"20.0.0", "19.99.99", 1},
	} {
		if got := CompareVersions(tc.a, tc.b); (got > 0) != (tc.want > 0) || (got < 0) != (tc.want < 0) {
			t.Errorf("CompareVersions(%s, %s) = %d, want sign %d", tc.a, tc.b, got, tc.want)
		}
	}
}

// omp's settings for the thinking are read and written in the asked profile,
// each on its own, and an omp without one says so.
func TestThinkingSettings(t *testing.T) {
	ctx := context.Background()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		key  string
		read func(context.Context, string, string, ...string) (bool, error)
		set  func(context.Context, string, string, bool, ...string) error
	}{
		{"hideThinkingBlock", HideThinking, SetHideThinking},
		{"thinkingTitles", ThinkingTitles, SetThinkingTitles},
	} {
		t.Run(c.key, func(t *testing.T) {
			dir := t.TempDir()
			env := []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}
			if on, err := c.read(ctx, exe, "work", env...); err != nil || on {
				t.Fatalf("default: %v %v", on, err)
			}
			if err := c.set(ctx, exe, "work", true, env...); err != nil {
				t.Fatal(err)
			}
			if on, err := c.read(ctx, exe, "work", env...); err != nil || !on {
				t.Fatalf("after set: %v %v", on, err)
			}
			// Another profile keeps its own.
			if on, _ := c.read(ctx, exe, "", env...); on {
				t.Error("the default profile took work's setting")
			}
			b, _ := os.ReadFile(filepath.Join(dir, "config-calls"))
			want := fmt.Sprintf(`"work" %[1]q ["get" %[2]q "--json"]
"work" %[1]q ["set" %[2]q "true"]
"work" %[1]q ["get" %[2]q "--json"]
"" %[1]q ["get" %[2]q "--json"]
`, os.TempDir(), c.key)
			if string(b) != want {
				t.Errorf("config runs:\n%s\nwant\n%s", b, want)
			}
			old := append(env, "PIPA_FAKE_OLD_OMP=1")
			if _, err := c.read(ctx, exe, "", old...); err == nil || !strings.Contains(err.Error(), "Unknown setting: "+c.key) {
				t.Errorf("reading from an omp without the setting: %v", err)
			}
			if err := c.set(ctx, exe, "", true, old...); err == nil || !strings.Contains(err.Error(), "Unknown setting: "+c.key) {
				t.Errorf("writing to an omp without the setting: %v", err)
			}
		})
	}
}
