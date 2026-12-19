package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

// fakeHome points the home folder at an empty temp folder and clears omp's
// folder overrides, so tests never see the real ~/.omp. It returns the home.
func fakeHome(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	t.Setenv("PI_CONFIG_DIR", "")
	t.Setenv("PI_CODING_AGENT_DIR", "")
	return home
}

func mkdir(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
}

func TestProfiles(t *testing.T) {
	home := fakeHome(t)
	profiles := filepath.Join(home, ".omp", "profiles")
	for _, name := range []string{"work", "personal", "a.b-c_d"} {
		mkdir(t, filepath.Join(profiles, name, "agent"))
	}
	// omp would refuse these names, or they have no agent folder.
	bad := []string{"-x", "default", "con", "lpt1.txt", "has space", strings.Repeat("a", 65)}
	if runtime.GOOS != "windows" {
		// Windows folds case and drops trailing dots in file names.
		bad = append(bad, "Work", "x.")
	}
	for _, name := range bad {
		mkdir(t, filepath.Join(profiles, name, "agent"))
	}
	mkdir(t, filepath.Join(profiles, "empty"))
	writeFile(t, filepath.Join(profiles, "file", "agent"), "")

	var got []string
	for _, p := range Profiles() {
		got = append(got, p.Name+"="+p.AgentDir)
	}
	want := []string{
		"=" + filepath.Join(home, ".omp", "agent"),
		"a.b-c_d=" + filepath.Join(profiles, "a.b-c_d", "agent"),
		"personal=" + filepath.Join(profiles, "personal", "agent"),
		"work=" + filepath.Join(profiles, "work", "agent"),
	}
	if !slices.Equal(got, want) {
		t.Fatalf("profiles:\n got %q\nwant %q", got, want)
	}
}

func TestAgentDirOverrides(t *testing.T) {
	home := fakeHome(t)
	override := filepath.Join(home, "elsewhere")
	t.Setenv("PI_CODING_AGENT_DIR", override)
	if got := AgentDir(""); got != override {
		t.Errorf("default profile: got %s, want PI_CODING_AGENT_DIR", got)
	}
	if got, want := AgentDir("work"), filepath.Join(home, ".omp", "profiles", "work", "agent"); got != want {
		t.Errorf("named profiles ignore PI_CODING_AGENT_DIR: got %s, want %s", got, want)
	}
	t.Setenv("PI_CONFIG_DIR", ".omp-test")
	if got, want := AgentDir("work"), filepath.Join(home, ".omp-test", "profiles", "work", "agent"); got != want {
		t.Errorf("PI_CONFIG_DIR: got %s, want %s", got, want)
	}
}

func writeSession(t *testing.T, agentDir, project, name, id, cwd, prompt string, mod time.Time) string {
	t.Helper()
	path := filepath.Join(agentDir, "sessions", project, name)
	writeFile(t, path, fmt.Sprintf(`{"type":"session","version":3,"id":%q,"timestamp":"2026-01-01T00:00:00.000Z","cwd":%q}
{"type":"message","message":{"role":"user","content":[{"type":"text","text":%q}]}}
`, id, cwd, prompt))
	if err := os.Chtimes(path, mod, mod); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestListSessionsAcrossProfiles(t *testing.T) {
	home := fakeHome(t)
	now := time.Now()
	def := writeSession(t, AgentDir(""), "-work-proj", "a.jsonl", "a", "/work/proj", "default prompt", now.Add(-3*time.Minute))
	work := writeSession(t, AgentDir("work"), "-work-proj", "b.jsonl", "b", "/work/proj", "work prompt", now.Add(-time.Minute))
	personal := writeSession(t, AgentDir("personal"), "-home-notes", "c.jsonl", "c", "/home/notes", "personal prompt", now.Add(-2*time.Minute))
	// Not a profile omp would select: never listed.
	writeSession(t, filepath.Join(home, ".omp", "profiles", "Bad", "agent"), "-x", "d.jsonl", "d", "/x", "bad", now)

	got := NewSessionIndex().List(0)
	var rows []string
	for _, s := range got {
		rows = append(rows, s.Profile+" "+s.File+" "+s.Preview)
	}
	want := []string{"work " + work + " work prompt", "personal " + personal + " personal prompt", " " + def + " default prompt"}
	if !slices.Equal(rows, want) {
		t.Fatalf("sessions:\n got %q\nwant %q", rows, want)
	}

	for file, profile := range map[string]string{def: "", work: "work", personal: "personal"} {
		if p, ok := ProfileOf(file); !ok || p.Name != profile {
			t.Errorf("ProfileOf(%s) = %+v %v, want %q", file, p, ok, profile)
		}
	}
	if _, ok := ProfileOf(filepath.Join(home, "elsewhere", "x.jsonl")); ok {
		t.Error("a file outside every sessions folder has no profile")
	}
}

func TestSubagentMessagesOnlyInProfileSessions(t *testing.T) {
	home := fakeHome(t)
	sub := `{"type":"message","message":{"role":"user","content":"x"}}` + "\n"
	inside := writeSession(t, AgentDir("work"), "-p", "s.jsonl", "s", "/p", "hi", time.Now())
	writeFile(t, strings.TrimSuffix(inside, ".jsonl")+"/A.jsonl", sub)
	outside := filepath.Join(home, "notes", "s.jsonl")
	writeFile(t, outside, "")
	writeFile(t, filepath.Join(home, "notes", "s", "A.jsonl"), sub)

	if msgs, err := SubagentMessages(inside, "A"); err != nil || len(msgs) != 1 {
		t.Fatalf("named profile session: %s %v", msgs, err)
	}
	if _, err := SubagentMessages(outside, "A"); err == nil {
		t.Fatal("a session file outside every profile must be refused")
	}
}

func TestProfileArg(t *testing.T) {
	for _, c := range []struct {
		args []string
		want string
		ok   bool
	}{
		{nil, "", false},
		{[]string{"--profile", "work"}, "work", true},
		{[]string{"--model", "x", "--profile=personal"}, "personal", true},
		{[]string{"--profile", "default"}, "", true},
		{[]string{"--profile"}, "", false},
	} {
		got, ok := ProfileArg(c.args)
		if got != c.want || ok != c.ok {
			t.Errorf("ProfileArg(%q) = %q %v, want %q %v", c.args, got, ok, c.want, c.ok)
		}
	}
}

// launchedProfile reads what fake omp launch n saw: whether OMP_PROFILE was
// set, its value and its arguments.
func launchedProfile(t *testing.T, dir string, n int) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, fmt.Sprintf("profile-%d", n)))
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestTabPassesProfileToOmp(t *testing.T) {
	fakeHome(t)
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	// pipa itself may run under a profile: the tab's choice must win.
	t.Setenv("OMP_PROFILE", "personal")
	start := func(profile string, extra ...string) (*Tab, string) {
		dir := t.TempDir()
		tab, err := Start(context.Background(), Options{
			ID: "tab-1", Cwd: dir, Executable: exe, ExtraArgs: extra, Profile: profile,
			Env:       []string{"PIPA_FAKE_OMP=ok", "PIPA_FAKE_OMP_DIR=" + dir},
			RecordDir: filepath.Join(dir, "rec"),
		}, newTestSink())
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		return tab, dir
	}

	tab, dir := start("work")
	if got := launchedProfile(t, dir, 1); !strings.HasPrefix(got, `true "work" `) {
		t.Errorf("named profile: fake omp saw %s", got)
	}
	// Extensions' setTitle comes to the tab, which shows it as its name.
	if b, _ := os.ReadFile(filepath.Join(dir, "title-env-1")); string(b) != "1" {
		t.Errorf("PI_RPC_EMIT_TITLE: fake omp saw %q", b)
	}
	if tab.Profile != "work" {
		t.Errorf("tab profile %q", tab.Profile)
	}
	fastRestarts(t, time.Millisecond)
	crash(t, tab)
	waitFor(t, func() bool { _, err := os.Stat(filepath.Join(dir, "profile-2")); return err == nil })
	if got := launchedProfile(t, dir, 2); !strings.HasPrefix(got, `true "work" `) {
		t.Errorf("restart: fake omp saw %s", got)
	}
	recs, _ := filepath.Glob(filepath.Join(dir, "rec", "*.ndjson"))
	if len(recs) != 1 {
		t.Fatalf("recordings %q", recs)
	}
	b, _ := os.ReadFile(recs[0])
	var mark struct {
		AgentDir string            `json:"agentDir"`
		Profile  string            `json:"profile"`
		Profiles map[string]string `json:"profiles"`
	}
	if err := json.Unmarshal([]byte(strings.SplitN(string(b), "\n", 2)[0]), &mark); err != nil {
		t.Fatal(err)
	}
	if mark.Profile != "work" || mark.AgentDir != AgentDir("work") || mark.Profiles[""] != AgentDir("") {
		t.Errorf("start mark %+v", mark)
	}

	_, dir = start("")
	if got := launchedProfile(t, dir, 1); !strings.HasPrefix(got, `true "" `) {
		t.Errorf("default profile: fake omp saw %s", got)
	}

	tab, dir = start("work", "--profile", "other")
	if got := launchedProfile(t, dir, 1); strings.Contains(got, `"work"`) || strings.Count(got, "--profile") != 1 {
		t.Errorf("--profile in PIPA_OMP_ARGS: fake omp saw %s", got)
	}
	if tab.Profile != "other" {
		t.Errorf("--profile in PIPA_OMP_ARGS: tab profile %q", tab.Profile)
	}
}

func waitFor(t *testing.T, ok func() bool) {
	t.Helper()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		if ok() {
			return
		}
	}
	t.Fatal("timed out")
}
