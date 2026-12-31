package main

import (
	"bufio"
	"bytes"
	_ "embed"
	"errors"
	"path/filepath"
	"slices"
	"strings"
)

// Preferences are pipa's own settings, kept in state.json. The UI language
// stays in the webview's storage: it is read before the Go side answers.
type Preferences struct {
	ReopenTabs bool           `json:"reopenTabs"`
	Notify     NotifySettings `json:"notify"`
	Editor     EditorChoice   `json:"editor"`
	// UIScale and CodeScale are percents: the interface's size, and code's on top of it.
	UIScale   int `json:"uiScale"`
	CodeScale int `json:"codeScale"`
	// CheckUpdates has pipa look for new versions of itself.
	CheckUpdates bool `json:"checkUpdates"`
	// SleepAfter is how many minutes nothing goes on in a tab that does not show
	// before its omp ends, to give its memory back; 0 for never.
	SleepAfter int `json:"sleepAfter"`
	// SuggestConversations gives the agent the tool that suggests a conversation
	// (agent.SuggestTool), from the next start of each tab's omp.
	SuggestConversations bool `json:"suggestConversations"`
	// ScheduleMessages is the same for the tool that schedules one in the
	// conversation (agent.ScheduleTool); what is scheduled already stays.
	ScheduleMessages bool `json:"scheduleMessages"`
}

// PreferencesChange sets the preferences it names and leaves the others.
type PreferencesChange struct {
	ReopenTabs   *bool           `json:"reopenTabs,omitempty"`
	Notify       *NotifySettings `json:"notify,omitempty"`
	Editor       *EditorChoice   `json:"editor,omitempty"`
	UIScale      *int            `json:"uiScale,omitempty"`
	CodeScale    *int            `json:"codeScale,omitempty"`
	CheckUpdates *bool           `json:"checkUpdates,omitempty"`
	SleepAfter   *int            `json:"sleepAfter,omitempty"`

	SuggestConversations *bool `json:"suggestConversations,omitempty"`
	ScheduleMessages     *bool `json:"scheduleMessages,omitempty"`
}

var defaultNotifySettings = NotifySettings{Enabled: true, Done: true, Waiting: true, Error: true, Message: true}

func (s *OmpService) Preferences() Preferences {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	return s.state.preferences()
}

// SetPreferences applies a change, saves it and returns the preferences after it.
func (s *OmpService) SetPreferences(c PreferencesChange) Preferences {
	s.state.mu.Lock()
	defer s.state.mu.Unlock()
	if c.ReopenTabs != nil {
		s.state.ReopenTabs = c.ReopenTabs
	}
	if c.Notify != nil {
		s.state.Notify = (*savedNotify)(c.Notify)
	}
	if c.Editor != nil {
		s.state.Editor = c.Editor
	}
	if c.UIScale != nil {
		s.state.UIScale = scale(*c.UIScale)
	}
	if c.CodeScale != nil {
		s.state.CodeScale = scale(*c.CodeScale)
	}
	if c.CheckUpdates != nil {
		s.state.CheckUpdates = c.CheckUpdates
	}
	if c.SleepAfter != nil {
		after := sleepAfter(c.SleepAfter)
		s.state.SleepAfter = &after
	}
	if c.SuggestConversations != nil {
		s.state.SuggestConversations = c.SuggestConversations
	}
	if c.ScheduleMessages != nil {
		s.state.ScheduleMessages = c.ScheduleMessages
	}
	s.state.save()
	return s.state.preferences()
}

// preferences fills in the defaults of what was never changed; the caller holds mu.
func (p *persisted) preferences() Preferences {
	out := Preferences{ReopenTabs: p.ReopenTabs == nil || *p.ReopenTabs, Notify: defaultNotifySettings, Editor: EditorChoice{Preset: "auto"}, UIScale: 100, CodeScale: 100, CheckUpdates: p.CheckUpdates == nil || *p.CheckUpdates}
	if p.Notify != nil {
		out.Notify = NotifySettings(*p.Notify)
	}
	if p.Editor != nil {
		out.Editor = *p.Editor
	}
	out.UIScale = scale(p.UIScale)
	out.CodeScale = scale(p.CodeScale)
	out.SleepAfter = sleepAfter(p.SleepAfter)
	out.SuggestConversations = p.SuggestConversations == nil || *p.SuggestConversations
	out.ScheduleMessages = p.ScheduleMessages == nil || *p.ScheduleMessages
	return out
}

// scales are the sizes the settings offer, in percent; anything else, an
// unset 0 or a hand-edited state.json, is 100.
var scales = map[int]bool{90: true, 100: true, 110: true, 125: true}

func scale(v int) int {
	if scales[v] {
		return v
	}
	return 100
}

// sleepAfter is one of the times the settings offer, in minutes; anything else is the default.
func sleepAfter(v *int) int {
	if v != nil && slices.Contains([]int{0, 15, 30, 60, 120}, *v) {
		return *v
	}
	return 30
}

//go:embed build/config.yml
var buildConfig []byte

// version is the application version in build/config.yml.
var version = configVersion(buildConfig)

// configVersion reads info.version from the build config.
func configVersion(b []byte) string {
	inInfo := false
	sc := bufio.NewScanner(bytes.NewReader(b))
	for sc.Scan() {
		line := sc.Text()
		if !strings.HasPrefix(line, " ") {
			inInfo = strings.HasPrefix(line, "info:")
			continue
		}
		key, value, ok := strings.Cut(strings.TrimSpace(line), ":")
		if inInfo && ok && key == "version" {
			value, _, _ = strings.Cut(value, "#")
			return strings.Trim(strings.TrimSpace(value), `"'`)
		}
	}
	return ""
}

// configDir is the folder pipa keeps its state in, "" when there is none.
func (s *OmpService) configDir() string {
	if s.state.path == "" {
		return ""
	}
	return filepath.Dir(s.state.path)
}

// OpenConfigDir shows pipa's config folder in the file manager.
func (s *OmpService) OpenConfigDir() error {
	dir := s.configDir()
	if dir == "" {
		return errors.New("no config folder")
	}
	return showInFolder(dir, false)
}
