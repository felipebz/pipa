package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func TestPreferences(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pipa", "state.json")
	s := &OmpService{state: &persisted{path: path}}
	if got := s.Preferences(); got != (Preferences{ReopenTabs: true, Notify: defaultNotifySettings, Editor: EditorChoice{Preset: "auto"}, UIScale: 100, CodeScale: 100, CheckUpdates: true, SleepAfter: 30, SuggestConversations: true, ScheduleMessages: true}) {
		t.Fatalf("defaults: %+v", got)
	}

	off := false
	got := s.SetPreferences(PreferencesChange{ReopenTabs: &off})
	if got.ReopenTabs || got.Notify != defaultNotifySettings {
		t.Fatalf("after turning reopening off: %+v", got)
	}
	quiet := NotifySettings{Enabled: true, Error: true}
	got = s.SetPreferences(PreferencesChange{Notify: &quiet})
	if got.ReopenTabs || got.Notify != quiet {
		t.Fatalf("a change to notifications kept reopening off: %+v", got)
	}
	big := 125
	got = s.SetPreferences(PreferencesChange{UIScale: &big})
	if got.UIScale != 125 || got.CodeScale != 100 || got.Notify != quiet {
		t.Fatalf("a bigger interface changed something else: %+v", got)
	}

	// Both land in state.json, in the fields the earlier versions wrote.
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var saved persisted
	if err := json.Unmarshal(b, &saved); err != nil {
		t.Fatal(err)
	}
	if saved.ReopenTabs == nil || *saved.ReopenTabs || saved.Notify == nil || NotifySettings(*saved.Notify) != quiet {
		t.Fatalf("saved: %s", b)
	}
	s = &OmpService{state: &persisted{path: path}}
	_ = json.Unmarshal(b, s.state)
	if got := s.Preferences(); got != (Preferences{Notify: quiet, Editor: EditorChoice{Preset: "auto"}, UIScale: 125, CodeScale: 100, CheckUpdates: true, SleepAfter: 30, SuggestConversations: true, ScheduleMessages: true}) {
		t.Fatalf("read back: %+v", got)
	}
}

func TestNotificationsSavedBeforeTheAgentsMessages(t *testing.T) {
	for saved, want := range map[string]NotifySettings{
		`{}`: defaultNotifySettings,
		`{"notify":{"enabled":true,"done":false,"waiting":true,"error":true}}`:                 {Enabled: true, Waiting: true, Error: true, Message: true},
		`{"notify":{"enabled":true,"done":false,"waiting":true,"error":true,"message":false}}`: {Enabled: true, Waiting: true, Error: true},
	} {
		s := &OmpService{state: &persisted{}}
		if err := json.Unmarshal([]byte(saved), s.state); err != nil {
			t.Fatal(err)
		}
		if got := s.Preferences().Notify; got != want {
			t.Errorf("%s: %+v", saved, got)
		}
	}
}

func TestScalesOutsideTheOffersAre100(t *testing.T) {
	path := filepath.Join(t.TempDir(), "state.json")
	// A state.json edited by hand, or written by a build that offered other sizes.
	if err := os.WriteFile(path, []byte(`{"uiScale": 300, "codeScale": 75}`), 0o644); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(path)
	s := &OmpService{state: &persisted{path: path}}
	_ = json.Unmarshal(b, s.state)
	if got := s.Preferences(); got.UIScale != 100 || got.CodeScale != 100 {
		t.Fatalf("loaded: ui %d, code %d", got.UIScale, got.CodeScale)
	}
	for _, v := range []int{90, 100, 110, 125} {
		v := v
		if got := s.SetPreferences(PreferencesChange{UIScale: &v, CodeScale: &v}); got.UIScale != v || got.CodeScale != v {
			t.Fatalf("%d: ui %d, code %d", v, got.UIScale, got.CodeScale)
		}
	}
	odd, neg := 111, -5
	if got := s.SetPreferences(PreferencesChange{UIScale: &odd, CodeScale: &neg}); got.UIScale != 100 || got.CodeScale != 100 {
		t.Fatalf("set out of range: ui %d, code %d", got.UIScale, got.CodeScale)
	}
}

func TestConfigVersion(t *testing.T) {
	cfg := "version: '3'\n\ninfo:\n  productName: \"pipa\" # name\n  version: \"1.2.3\" # x-release-please-version\n\nios:\n  version: \"9\"\n"
	if got := configVersion([]byte(cfg)); got != "1.2.3" {
		t.Fatalf("got %q", got)
	}
	if version == "" {
		t.Fatal("build/config.yml has no info.version")
	}
}

func TestOmpChoiceOrder(t *testing.T) {
	// Neither PATH nor the usual install folders have one.
	t.Setenv("PATH", t.TempDir())
	t.Setenv("HOME", t.TempDir())
	s := &OmpService{state: &persisted{path: filepath.Join(t.TempDir(), "state.json")}}
	if exe, from := s.omp(); exe != "omp" || from != "path" {
		t.Fatalf("nothing set: %q from %q", exe, from)
	}
	s.state.OmpPath = "/home/me/.bun/bin/omp"
	if exe, from := s.omp(); exe != "/home/me/.bun/bin/omp" || from != "located" {
		t.Fatalf("located: %q from %q", exe, from)
	}
	// PIPA_OMP is chosen for this run: it wins over the one located.
	t.Setenv("PIPA_OMP", "/dev/omp")
	if exe, from := s.omp(); exe != "/dev/omp" || from != "env" {
		t.Fatalf("PIPA_OMP: %q from %q", exe, from)
	}
	s.ForgetOmp()
	t.Setenv("PIPA_OMP", "")
	if exe, from := s.omp(); exe != "omp" || from != "path" {
		t.Fatalf("forgotten: %q from %q", exe, from)
	}
}
