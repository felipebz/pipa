package main

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
)

func TestTrimEntries(t *testing.T) {
	raw := json.RawMessage(`{"leafId":"lab1","entries":[
		{"type":"model_change","id":"m0","parentId":null,"timestamp":"2026-01-01T00:00:00.000Z","model":"fake/fake-model"},
		{"type":"message","id":"u1","parentId":"m0","timestamp":"2026-01-01T00:00:01.000Z","message":{"role":"user","content":[{"type":"text","text":"first\n question"},{"type":"image","data":"AAAA","mimeType":"image/png"}],"attribution":"user","timestamp":1767225601000}},
		{"type":"message","id":"a1","parentId":"u1","timestamp":"2026-01-01T00:00:02.000Z","message":{"role":"assistant","content":[{"type":"thinking","thinking":"hm"},{"type":"text","text":"` + strings.Repeat("x", 200) + `"}],"timestamp":1767225602000}},
		{"type":"message","id":"u2","parentId":"a1","timestamp":"2026-01-01T00:00:03.000Z","message":{"role":"user","content":"plain string ^fake/fake-text-model","richText":["plain string ",{"type":"model","selector":"fake/fake-text-model","name":"Fake Text Model","agent":"m1"}],"timestamp":1767225603000}},
		{"type":"branch_summary","id":"b1","parentId":"a1","timestamp":"2026-01-01T00:00:04.000Z","summary":"We tried B."},
		{"type":"label","id":"lab1","parentId":"b1","timestamp":"2026-01-01T00:00:05.000Z","targetId":"u1","label":"start"},
		{"type":"label","id":"lab2","parentId":"lab1","timestamp":"2026-01-01T00:00:06.000Z","targetId":"u2"},
		{"type":"custom","customType":"shake-delta-v1","id":"s1","parentId":"lab2","timestamp":"2026-01-01T00:00:07.000Z","data":{"at":1,"ops":[{"replacement":"AAAA"}],"anchor":{"entryId":"a1","tokensRemoved":900},"marker":{"method":"shake","trigger":"shake","tokensBefore":4000,"tokensFreed":900}}},
		{"type":"custom","customType":"tool_execution_start","id":"x1","parentId":"s1","timestamp":"2026-01-01T00:00:08.000Z","data":{"toolName":"read"}},
		{"type":"mode_change","id":"g1","parentId":"x1","timestamp":"2026-01-01T00:00:09.000Z","mode":"goal","data":{"goal":{"id":"15f","objective":"Ship it","status":"budget-limited","tokensUsed":700,"tokenBudget":600,"timeUsedSeconds":3,"createdAt":1,"updatedAt":2}}},
		{"type":"mode_change","id":"g2","parentId":"g1","timestamp":"2026-01-01T00:00:10.000Z","mode":"none"},
		{"type":"custom","customType":"goal-completed","id":"g3","parentId":"g2","timestamp":"2026-01-01T00:00:11.000Z","data":{"objective":"Ship it","tokensUsed":900,"timeUsedSeconds":4}}
	]}`)
	got, err := trimEntries(raw)
	if err != nil {
		t.Fatal(err)
	}
	if got.LeafID != "lab1" || len(got.Entries) != 12 {
		t.Fatalf("leaf %q, %d entries", got.LeafID, len(got.Entries))
	}
	e := got.Entries
	if e[0].ParentID != "" || e[0].Role != "" {
		t.Errorf("root: %+v", e[0])
	}
	if u := e[1]; u.Role != "user" || u.MsgTime != 1767225601000 || u.Text != "first question" || u.Images != 1 || u.Attribution != "user" || u.ParentID != "m0" {
		t.Errorf("user: %+v", u)
	}
	if a := e[2]; a.Role != "assistant" || len([]rune(a.Text)) != entryTextMax+1 || !strings.HasSuffix(a.Text, "…") {
		t.Errorf("assistant text not clipped: %q", a.Text)
	}
	if e[3].Text != "plain string Fake Text Model" {
		t.Errorf("string content with a model mention: %+v", e[3])
	}
	if e[4].Text != "We tried B." {
		t.Errorf("summary: %+v", e[4])
	}
	if l := e[5]; l.TargetID != "u1" || l.Label == nil || *l.Label != "start" {
		t.Errorf("label: %+v", l)
	}
	if l := e[6]; l.TargetID != "u2" || l.Label != nil {
		t.Errorf("cleared label: %+v", l)
	}
	if s := e[7]; s.Anchor != "a1" || s.Mark == nil || *s.Mark != (ShakeMark{Method: "shake", TokensBefore: 4000, TokensFreed: 900}) {
		t.Errorf("shake: %+v", s)
	}
	if e[8].Mark != nil {
		t.Errorf("other custom entry has a mark: %+v", e[8])
	}
	if g := e[9]; g.Mode != "goal" || g.Goal == nil || g.Goal.Objective != "Ship it" || g.Goal.Status != "budget-limited" || g.Goal.TokensUsed != 700 || g.Goal.TokenBudget == nil || *g.Goal.TokenBudget != 600 {
		t.Errorf("goal mode change: %+v %+v", g, g.Goal)
	}
	if g := e[10]; g.Mode != "none" || g.Goal != nil {
		t.Errorf("mode change without a goal: %+v", g)
	}
	if g := e[11]; g.Goal == nil || *g.Goal != (GoalRecord{Objective: "Ship it", Status: "complete", TokensUsed: 900, TimeUsedSeconds: 4}) {
		t.Errorf("goal completed: %+v", g)
	}
	// The trimmed entries carry no content.
	b, _ := json.Marshal(got)
	if strings.Contains(string(b), "AAAA") || strings.Contains(string(b), "thinking") {
		t.Errorf("content leaked: %s", b)
	}
}

// A message the /btw panel passed to the conversation starts a turn as a
// prompt does: it carries the role and timestamp get_messages gives it.
func TestTrimEntriesBtwInject(t *testing.T) {
	raw := json.RawMessage(`{"leafId":"c1","entries":[
		{"type":"custom_message","id":"c1","parentId":"a1","timestamp":"2026-01-01T00:00:12.345Z","customType":"btw-inject","content":[{"type":"text","text":"Pause and\n check the tests"},{"type":"image","data":"AAAA","mimeType":"image/png"}],"display":true,"attribution":"user"}
	]}`)
	got, err := trimEntries(raw)
	if err != nil {
		t.Fatal(err)
	}
	want := EntrySummary{ID: "c1", ParentID: "a1", Type: "custom_message", Time: "2026-01-01T00:00:12.345Z", Role: "custom", MsgTime: 1767225612345, Attribution: "user", CustomType: "btw-inject", Text: "Pause and check the tests", Images: 1}
	if len(got.Entries) != 1 || !reflect.DeepEqual(got.Entries[0], want) {
		t.Errorf("got %+v", got.Entries)
	}
}
