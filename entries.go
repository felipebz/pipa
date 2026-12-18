package main

import (
	"context"
	"encoding/json"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/felipebz/pipa/internal/agent"
)

// EntrySummary is one entry of a session's tree, cut to what branching and
// the tree view need: the full entries carry every message's content.
type EntrySummary struct {
	ID       string `json:"id"`
	ParentID string `json:"parentId,omitempty"`
	Type     string `json:"type"`
	// Time is the entry's timestamp (ISO 8601).
	Time string `json:"time"`
	// Role and MsgTime identify a message entry: get_messages carries the same
	// role and timestamp (milliseconds), and nothing else ties the two together.
	Role        string `json:"role,omitempty"`
	MsgTime     int64  `json:"msgTime,omitempty"`
	Attribution string `json:"attribution,omitempty"`
	// CustomType belongs to a custom message entry, which get_messages carries
	// as role "custom" with the entry's timestamp in milliseconds.
	CustomType string `json:"customType,omitempty"`
	// Text is the start of the message, summary or custom message text.
	Text string `json:"text,omitempty"`
	// Images counts a message's images.
	Images int `json:"images,omitempty"`
	// TargetID and Label belong to label entries; no label clears the target's.
	TargetID string  `json:"targetId,omitempty"`
	Label    *string `json:"label,omitempty"`
	// Mark and Anchor belong to a shake's entry (custom shake-delta-v1): what
	// it did to the context, shown in the conversation after Anchor, the entry
	// that was the leaf when it ran.
	Mark   *ShakeMark `json:"mark,omitempty"`
	Anchor string     `json:"anchor,omitempty"`
	// Mode belongs to mode_change entries: the session's mode from there on
	// ("goal", "goal_paused", "plan", "none"…). Goal is the goal such an
	// entry records, or the one a goal-completed entry (custom) reports.
	Mode string      `json:"mode,omitempty"`
	Goal *GoalRecord `json:"goal,omitempty"`
}

// GoalRecord is a goal as omp records it in a session.
type GoalRecord struct {
	Objective       string  `json:"objective"`
	Status          string  `json:"status,omitempty"`
	TokensUsed      int64   `json:"tokensUsed"`
	TokenBudget     *int64  `json:"tokenBudget,omitempty"`
	TimeUsedSeconds float64 `json:"timeUsedSeconds"`
}

// ShakeMark is the marker omp records with a shake, as its TUI shows it.
type ShakeMark struct {
	Method       string `json:"method"`
	TokensBefore int64  `json:"tokensBefore,omitempty"`
	TokensAfter  int64  `json:"tokensAfter,omitempty"`
	TokensFreed  int64  `json:"tokensFreed,omitempty"`
}

// SessionEntries is a session's tree as entries in append order, and its leaf.
type SessionEntries struct {
	Entries []EntrySummary `json:"entries"`
	LeafID  string         `json:"leafId"`
}

// Entries returns a tab's session entries, all of them or those after since.
func (s *OmpService) Entries(id, since string) (SessionEntries, error) {
	tab, err := s.tab(id)
	if err != nil {
		return SessionEntries{}, err
	}
	var params any
	if since != "" {
		params = map[string]any{"since": since}
	}
	raw, err := tab.Call(context.Background(), "get_entries", params)
	if err != nil {
		return SessionEntries{}, err
	}
	return trimEntries(raw)
}

const entryTextMax = 160

func trimEntries(raw json.RawMessage) (SessionEntries, error) {
	var in struct {
		Entries []struct {
			ID          string          `json:"id"`
			ParentID    *string         `json:"parentId"`
			Type        string          `json:"type"`
			Timestamp   string          `json:"timestamp"`
			Message     json.RawMessage `json:"message"`
			Summary     string          `json:"summary"`
			Content     json.RawMessage `json:"content"`
			TargetID    string          `json:"targetId"`
			Label       *string         `json:"label"`
			CustomType  string          `json:"customType"`
			Attribution string          `json:"attribution"`
			Data        json.RawMessage `json:"data"`
			Mode        string          `json:"mode"`
		} `json:"entries"`
		LeafID string `json:"leafId"`
	}
	if err := json.Unmarshal(raw, &in); err != nil {
		return SessionEntries{}, err
	}
	out := SessionEntries{Entries: make([]EntrySummary, 0, len(in.Entries)), LeafID: in.LeafID}
	for _, e := range in.Entries {
		s := EntrySummary{ID: e.ID, Type: e.Type, Time: e.Timestamp}
		if e.ParentID != nil {
			s.ParentID = *e.ParentID
		}
		switch e.Type {
		case "message":
			var m struct {
				Role        string          `json:"role"`
				Timestamp   int64           `json:"timestamp"`
				Attribution string          `json:"attribution"`
				Content     json.RawMessage `json:"content"`
				RichText    json.RawMessage `json:"richText"`
			}
			if json.Unmarshal(e.Message, &m) == nil {
				s.Role, s.MsgTime, s.Attribution = m.Role, m.Timestamp, m.Attribution
				var text string
				text, s.Images = contentText(m.Content)
				if m.Role == "user" {
					text = agent.MentionNames(text, m.RichText)
				}
				s.Text = clip(text)
			}
		case "branch_summary", "compaction":
			s.Text = clip(e.Summary)
		case "custom_message":
			var text string
			text, s.Images = contentText(e.Content)
			s.Text = clip(text)
			s.Role, s.CustomType, s.Attribution = "custom", e.CustomType, e.Attribution
			if t, err := time.Parse(time.RFC3339Nano, e.Timestamp); err == nil {
				s.MsgTime = t.UnixMilli()
			}
		case "label":
			s.TargetID, s.Label = e.TargetID, e.Label
		case "mode_change":
			s.Mode = e.Mode
			var d struct {
				Goal *GoalRecord `json:"goal"`
			}
			if json.Unmarshal(e.Data, &d) == nil && d.Goal != nil && d.Goal.Objective != "" {
				s.Goal = d.Goal
			}
		case "custom":
			switch e.CustomType {
			case "shake-delta-v1":
				var d struct {
					Marker *ShakeMark `json:"marker"`
					Anchor struct {
						EntryID string `json:"entryId"`
					} `json:"anchor"`
				}
				if json.Unmarshal(e.Data, &d) == nil && d.Marker != nil {
					s.Mark, s.Anchor = d.Marker, d.Anchor.EntryID
				}
			case "goal-completed":
				var g GoalRecord
				if json.Unmarshal(e.Data, &g) == nil && g.Objective != "" {
					g.Status = "complete"
					s.Goal = &g
				}
			}
		}
		out.Entries = append(out.Entries, s)
	}
	return out, nil
}

// contentText returns a content's text and how many images it has.
// Content is a string or a list of blocks.
func contentText(raw json.RawMessage) (string, int) {
	var str string
	if json.Unmarshal(raw, &str) == nil {
		return str, 0
	}
	var blocks []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	if json.Unmarshal(raw, &blocks) != nil {
		return "", 0
	}
	var text []string
	images := 0
	for _, b := range blocks {
		switch b.Type {
		case "text":
			text = append(text, b.Text)
		case "image":
			images++
		}
	}
	return strings.Join(text, " "), images
}

// clip keeps the first entryTextMax characters of s, on one line.
func clip(s string) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= entryTextMax {
		return s
	}
	r := []rune(s)
	return string(r[:entryTextMax]) + "…"
}
