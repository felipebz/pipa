package agent

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestMentionNames(t *testing.T) {
	rich := json.RawMessage(`["compare ",{"type":"model","selector":"fake/fake-deep-model:high","name":"Fake Deep Model · high","agent":"m1"}," with ",{"type":"model","selector":"fake/fake-text-model","name":"Fake Text Model","agent":"m2"},", and ^nope/x stays literal",{"type":"image","n":1}]`)
	for _, c := range []struct {
		text string
		rich json.RawMessage
		want string
	}{
		{"compare ^fake/fake-deep-model:high with ^fake/fake-text-model, and ^nope/x stays literal", rich,
			"compare Fake Deep Model · high with Fake Text Model, and ^nope/x stays literal"},
		// Not registered: the text as typed.
		{"use ^fake/fake-text-model", nil, "use ^fake/fake-text-model"},
		{"use ^fake/fake-text-model", json.RawMessage(`["use ^fake/fake-text-model"]`), "use ^fake/fake-text-model"},
		// A token inside a longer selector is not the mention.
		{"^p/ab ^p/a", json.RawMessage(`[{"type":"model","selector":"p/a","name":"A"}]`), "^p/ab A"},
		{`ask <MDL id="1" agent="m1" name="GPT &amp; Co"/> and <model agent="m2" name="Claude"/>`, nil, "ask GPT & Co and Claude"},
		{`<MDL agent="x" name="no"/>`, nil, `<MDL agent="x" name="no"/>`},
		// Conversations, next to what omp lets an address be next to; other addresses stay.
		{"see session://a1, (session://b2) and git://diff not session://a1b", json.RawMessage(`["see ",{"type":"mention","url":"session://a1","category":"chat","label":"The parser"},", (",{"type":"mention","url":"session://b2","category":"chat","label":"b2"},") and ",{"type":"mention","url":"git://diff","category":"vcs","label":"uncommitted"}]`),
			"see The parser, (b2) and git://diff not session://a1b"},
		{"see session://a1", nil, "see session://a1"},
	} {
		if got := MentionNames(c.text, c.rich); got != c.want {
			t.Errorf("MentionNames(%q) = %q, want %q", c.text, got, c.want)
		}
	}
}

// Past maxMentions model segments the rest stay as typed: a message
// with thousands of selectors the text lacks costs a few scans of it, not one
// per selector.
func TestMentionNamesStopsAtMaxMentions(t *testing.T) {
	var rich, text []string
	for i := range maxMentions + 1 {
		sel := fmt.Sprintf("p/m%d", i)
		rich = append(rich, fmt.Sprintf(`{"type":"model","selector":%q,"name":"M%d"}`, sel, i))
		text = append(text, "^"+sel)
	}
	got := MentionNames(strings.Join(text, " "), json.RawMessage("["+strings.Join(rich, ",")+"]"))
	words := strings.Fields(got)
	if words[0] != "M0" || words[maxMentions-1] != fmt.Sprintf("M%d", maxMentions-1) || words[maxMentions] != text[maxMentions] {
		t.Errorf("got %q", got)
	}
}

// A session's preview comes from the start of its first prompt: a prompt of
// megabytes on one line, with more mention segments than it shows, is cut before
// its mentions are resolved, and what is read stays a few times the line.
func TestPreviewOfAHugePrompt(t *testing.T) {
	segs := make([]string, 100)
	for i := range segs {
		segs[i] = `{"type":"model","selector":"z","name":"m"}`
	}
	text := "  ^p/a " + strings.Repeat("zá", 4<<20) + "\nsecond line"
	rich := `[{"type":"model","selector":"p/a","name":"Model A"},` + strings.Join(segs, ",") + "]"
	file := filepath.Join(t.TempDir(), "s.jsonl")
	writeFile(t, file, `{"type":"session","id":"s","cwd":"/p"}`+"\n"+
		fmt.Sprintf(`{"type":"message","id":"a","message":{"role":"user","content":%q,"richText":%s}}`, text, rich)+"\n")
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	s, ok := readSummary(file)
	runtime.ReadMemStats(&after)
	if want := "Model A " + strings.Repeat("zá", 66) + "…"; !ok || s.Preview != want {
		t.Fatalf("preview %q, ok %v", s.Preview, ok)
	}
	if st, _ := os.Stat(file); after.TotalAlloc-before.TotalAlloc > uint64(7*st.Size()) {
		t.Errorf("reading a %d MiB session allocated %d MiB", st.Size()>>20, (after.TotalAlloc-before.TotalAlloc)>>20)
	}
}

// A prompt's model mentions are found and shown by their names, as the
// conversation shows them, and not by the text of their tokens.
func TestSearchFindsMentionsByName(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "s.jsonl")
	writeFile(t, file, `{"type":"message","id":"a","message":{"role":"user","content":[{"type":"text","text":"ask ^fake/fake-deep-model:high to review"}],"richText":["ask ",{"type":"model","selector":"fake/fake-deep-model:high","name":"Fake Deep Model · high","agent":"m1"}," to review"],"timestamp":5}}`+"\n")
	sessions := []SessionSummary{{File: file}}
	found := search(t, sessions, "deep model", SearchOptions{PerSession: 5})
	if len(found) != 1 || len(found[0].Hits) != 1 || found[0].Hits[0].Text != "ask Fake Deep Model · high to review" {
		t.Fatalf("results for the name = %+v", found)
	}
	writeFile(t, file, `{"type":"message","id":"a","message":{"role":"user","content":[{"type":"text","text":"as in session://0123"}],"richText":["as in ",{"type":"mention","url":"session://0123","category":"chat","label":"The parser"}],"timestamp":5}}`+"\n")
	if found := search(t, sessions, "the parser", SearchOptions{PerSession: 5}); len(found) != 1 || found[0].Hits[0].Text != "as in The parser" {
		t.Fatalf("results for a conversation's title = %+v", found)
	}
	if found := search(t, sessions, "fake-deep-model", SearchOptions{PerSession: 5}); len(found) != 0 {
		t.Fatalf("results for the token = %+v", found)
	}
}
