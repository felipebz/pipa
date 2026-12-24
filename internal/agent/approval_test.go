package agent

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// rpcArgs is how the fake omp records the arguments of a launch with extra.
func rpcArgs(extra ...string) string {
	return fmt.Sprintf("%q", append([]string{"--mode", "rpc-ui", "--no-title"}, extra...))
}

func TestTabOwnApprovalModeSurvivesCrashes(t *testing.T) {
	fastRestarts(t, time.Millisecond, time.Millisecond, time.Millisecond)
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	sink := newTestSink()
	tab, err := Start(context.Background(), Options{
		ID: "tab-1", Cwd: dir, Executable: exe, Resume: session, ApprovalMode: "write",
		Env: []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir},
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	if got, want := launchedProfile(t, dir, 1), rpcArgs("--resume", session, "--approval-mode", "write"); !strings.HasSuffix(got, want) {
		t.Errorf("start: %s, want %s", got, want)
	}
	// The tab learns its session from get_state, as the UI's first call.
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}

	// A mode of the tab's own: omp starts again at once on the same session,
	// reported as a restart asked for (no reason), not as a crash.
	if err := tab.SetApprovalMode("always-ask"); err != nil {
		t.Fatal(err)
	}
	if e := sink.next(t, "restarting"); e.attempt != 1 || e.reason != "" {
		t.Fatalf("restarting: %+v", e)
	}
	if e := sink.next(t, "restarted"); e.newSession || !strings.Contains(e.state, "session.jsonl") {
		t.Fatalf("restarted: %+v", e)
	}
	if got, want := launchedProfile(t, dir, 2), rpcArgs("--approval-mode", "always-ask"); !strings.HasSuffix(got, want) {
		t.Errorf("relaunch: %s, want %s", got, want)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "switch-2")); err != nil || string(b) != session {
		t.Fatalf("relaunch did not reopen the session: %q %v", b, err)
	}

	// A crash keeps it.
	crash(t, tab)
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	if got, want := launchedProfile(t, dir, 3), rpcArgs("--approval-mode", "always-ask"); !strings.HasSuffix(got, want) {
		t.Errorf("restart after a crash: %s, want %s", got, want)
	}

	// Back to the profile's: no flag.
	if err := tab.SetApprovalMode(""); err != nil {
		t.Fatal(err)
	}
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	if got, want := launchedProfile(t, dir, 4), rpcArgs(); !strings.HasSuffix(got, want) {
		t.Errorf("back to the profile's: %s, want %s", got, want)
	}
	if tab.ApprovalMode() != "" {
		t.Errorf("own mode: %q", tab.ApprovalMode())
	}
	tab.Close()
	sink.none(t)
	if n := launches(t, dir); n != 4 {
		t.Fatalf("want 4 launches, got %d", n)
	}
}

func TestProfileApprovalModeGoesThroughOmpConfig(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	start := func(env ...string) (*Tab, string) {
		dir := t.TempDir()
		tab, err := Start(context.Background(), Options{
			ID: "tab-1", Cwd: dir, Executable: exe, Profile: "work",
			Env: append([]string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir}, env...),
		}, newTestSink())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		return tab, dir
	}
	ctx := context.Background()

	tab, dir := start()
	if mode, err := tab.ProfileApprovalMode(ctx); err != nil || mode != "yolo" {
		t.Fatalf("default: %q %v", mode, err)
	}
	if err := tab.SetProfileApprovalMode(ctx, "write"); err != nil {
		t.Fatal(err)
	}
	if mode, err := tab.ProfileApprovalMode(ctx); err != nil || mode != "write" {
		t.Fatalf("after set: %q %v", mode, err)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "config-work.yml")); err != nil || string(b) != "write" {
		t.Fatalf("the profile's config: %q %v", b, err)
	}
	// Each run in the tab's folder and profile; the running omp is left alone.
	calls, _ := os.ReadFile(filepath.Join(dir, "config-calls"))
	want := fmt.Sprintf(`"work" %q ["get" "tools.approvalMode" "--json"]
"work" %q ["set" "tools.approvalMode" "write"]
"work" %q ["get" "tools.approvalMode" "--json"]
`, dir, dir, dir)
	if string(calls) != want {
		t.Errorf("config runs:\n%s\nwant\n%s", calls, want)
	}
	if n := launches(t, dir); n != 1 {
		t.Errorf("want omp started once, got %d", n)
	}

	// An unknown mode never reaches omp.
	if err := tab.SetProfileApprovalMode(ctx, "sometimes"); err == nil {
		t.Error("an unknown mode was written")
	}

	// A project config over the profile's keeps its own mode.
	tab, _ = start("PIPA_FAKE_PROJECT_MODE=always-ask")
	if err := tab.SetProfileApprovalMode(ctx, "write"); err != nil {
		t.Fatal(err)
	}
	if mode, _ := tab.ProfileApprovalMode(ctx); mode != "always-ask" {
		t.Errorf("project mode: %q", mode)
	}

	// An omp without the setting says so.
	tab, _ = start("PIPA_FAKE_OLD_OMP=1")
	if _, err := tab.ProfileApprovalMode(ctx); err == nil || !strings.Contains(err.Error(), "Unknown setting") {
		t.Errorf("old omp: %v", err)
	}

	// One that dies of an error says why first, then the rest it printed.
	tab, _ = start("PIPA_FAKE_CRASH=1")
	_, err = tab.ProfileApprovalMode(ctx)
	if err == nil || !strings.HasPrefix(err.Error(), "omp config get: "+bunCrashLine+"\n6139 |") || !strings.HasSuffix(err.Error(), "cli.js:6101:31)") {
		t.Errorf("crashed omp: %v", err)
	}
}
