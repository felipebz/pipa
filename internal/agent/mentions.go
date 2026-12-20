package agent

import (
	"bytes"
	"encoding/json"
	"html"
	"regexp"
	"strings"
)

// mentionTag is omp's MODEL_MENTION_TAG_RE: a model mention as the model reads
// it, `<MDL id="1" agent="m1" name="…"/>` or the older `<model agent=… name=…/>`.
var mentionTag = regexp.MustCompile(`<(?:MDL|model)(?:\s+id="[1-9]\d*")?\s+agent="(m\d+)"\s+name="([^"]*)"/>`)

// tokenTrailing is the prose punctuation a ^ token may end with (omp's
// TOKEN_TRAILING_PUNCTUATION).
const tokenTrailing = ".,;:!?)]}\"'`"

// maxModelMentions is the most model mentions of a prompt shown by name: far
// more than anyone types.
const maxModelMentions = 64

// MentionNames is a prompt's text with its model mentions as their names, as
// pipa shows them: each ^ token omp registered (the model segments of the
// message's richText, in order) and each mention tag. Past maxModelMentions
// segments the rest stay as typed: each one not in the text costs a scan of
// it.
func MentionNames(text string, richText json.RawMessage) string {
	if strings.Contains(text, "^") && bytes.Contains(richText, []byte(`"model"`)) {
		var segs []json.RawMessage
		if json.Unmarshal(richText, &segs) == nil {
			var b strings.Builder
			from, models := 0, 0
			for _, raw := range segs {
				var s struct{ Type, Selector, Name string }
				if len(raw) == 0 || raw[0] != '{' || json.Unmarshal(raw, &s) != nil || s.Type != "model" || s.Selector == "" {
					continue
				}
				if models++; models > maxModelMentions {
					break
				}
				if at := tokenAt(text, from, "^"+s.Selector); at >= 0 {
					b.WriteString(text[from:at])
					b.WriteString(s.Name)
					from = at + 1 + len(s.Selector)
				}
			}
			if from > 0 {
				b.WriteString(text[from:])
				text = b.String()
			}
		}
	}
	if strings.Contains(text, "<") {
		text = mentionTag.ReplaceAllStringFunc(text, func(tag string) string {
			return html.UnescapeString(mentionTag.FindStringSubmatch(tag)[2])
		})
	}
	return text
}

// tokenAt finds token in text from from, where it stands as a token: after
// whitespace or at the start, before whitespace, punctuation or the end.
func tokenAt(text string, from int, token string) int {
	for i := from; ; {
		j := strings.Index(text[i:], token)
		if j < 0 {
			return -1
		}
		at, end := i+j, i+j+len(token)
		if (at == 0 || isSpace(text[at-1])) && (end == len(text) || isSpace(text[end]) || strings.IndexByte(tokenTrailing, text[end]) >= 0) {
			return at
		}
		i = at + 1
	}
}

func isSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v'
}

// lineMentionNames is MentionNames for a prompt read from its session line,
// whose richText is decoded only when the text has a ^ token.
func lineMentionNames(line []byte, text string) string {
	if !strings.ContainsAny(text, "^<") {
		return text
	}
	var rec struct {
		Message struct {
			RichText json.RawMessage `json:"richText"`
		} `json:"message"`
	}
	if strings.Contains(text, "^") {
		_ = json.Unmarshal(line, &rec)
	}
	return MentionNames(text, rec.Message.RichText)
}
