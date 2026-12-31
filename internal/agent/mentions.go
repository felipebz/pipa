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

// sessionScheme starts the address of a conversation a prompt mentions,
// session://<id>. omp also reads one next to these, besides white space
// (its MENTION_URL_RE).
const (
	sessionScheme = "session://"
	addressOpens  = "\"'`(<="
	addressCloses = "()<>"
)

// maxMentions is the most mentions of a prompt shown by name: far more than
// anyone types.
const maxMentions = 64

// MentionNames is a prompt's text with its mentions as their names, as pipa
// shows them: each ^ token and conversation address omp registered (the
// segments of the message's richText, in order; a conversation's label is its
// title cut short) and each model mention tag. Past maxMentions
// segments the rest stay as typed: each one not in the text costs a scan of
// it.
func MentionNames(text string, richText json.RawMessage) string {
	if strings.Contains(text, "^") && bytes.Contains(richText, []byte(`"model"`)) || strings.Contains(text, sessionScheme) {
		var segs []json.RawMessage
		if json.Unmarshal(richText, &segs) == nil {
			var b strings.Builder
			from, mentions := 0, 0
			for _, raw := range segs {
				var s struct{ Type, Selector, Name, URL, Label string }
				if len(raw) == 0 || raw[0] != '{' || json.Unmarshal(raw, &s) != nil {
					continue
				}
				var token, name string
				switch {
				case s.Type == "model" && s.Selector != "":
					token, name = "^"+s.Selector, s.Name
				case s.Type == "mention" && strings.HasPrefix(s.URL, sessionScheme) && s.Label != "":
					token, name = s.URL, s.Label
				default:
					continue
				}
				if mentions++; mentions > maxMentions {
					break
				}
				if at := tokenAt(text, from, token); at >= 0 {
					b.WriteString(text[from:at])
					b.WriteString(name)
					from = at + len(token)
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
// whitespace or at the start, before whitespace, punctuation or the end; an
// address, next to what omp lets it be next to as well.
func tokenAt(text string, from int, token string) int {
	opens, closes := "", tokenTrailing
	if strings.HasPrefix(token, sessionScheme) {
		opens, closes = addressOpens, tokenTrailing+addressCloses
	}
	for i := from; ; {
		j := strings.Index(text[i:], token)
		if j < 0 {
			return -1
		}
		at, end := i+j, i+j+len(token)
		if (at == 0 || isSpace(text[at-1]) || strings.IndexByte(opens, text[at-1]) >= 0) && (end == len(text) || isSpace(text[end]) || strings.IndexByte(closes, text[end]) >= 0) {
			return at
		}
		i = at + 1
	}
}

func isSpace(c byte) bool {
	return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\f' || c == '\v'
}

// lineMentionNames is MentionNames for a prompt read from its session line,
// whose richText is decoded only when the text has a token.
func lineMentionNames(line []byte, text string) string {
	typed := strings.Contains(text, "^") || strings.Contains(text, sessionScheme)
	if !typed && !strings.Contains(text, "<") {
		return text
	}
	var rec struct {
		Message struct {
			RichText json.RawMessage `json:"richText"`
		} `json:"message"`
	}
	if typed {
		_ = json.Unmarshal(line, &rec)
	}
	return MentionNames(text, rec.Message.RichText)
}
