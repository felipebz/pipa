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

// sessionScheme and gitScheme start the address of a conversation, or of
// something of the git repository, a prompt mentions. omp also reads one next
// to these, besides white space (its MENTION_URL_RE).
const (
	sessionScheme = "session://"
	gitScheme     = "git://"
	addressOpens  = "\"'`(<="
	addressCloses = "()<>"
)

// maxMentions is the most mentions of a prompt shown by name: far more than
// anyone types.
const maxMentions = 64

// MentionNames is a prompt's text with its mentions as their names, as pipa
// shows them: each ^ token and address omp registered (the segments of the
// message's richText, in order; an address's label is omp's) and each model
// mention tag. Past maxMentions segments the rest stay as typed: each one not
// in the text costs a scan of it.
func MentionNames(text string, richText json.RawMessage) string {
	if strings.Contains(text, "^") && bytes.Contains(richText, []byte(`"model"`)) || hasAddress(text) {
		text = registeredNames(text, richText)
	}
	if strings.Contains(text, "<") {
		text = mentionTag.ReplaceAllStringFunc(text, func(tag string) string {
			return html.UnescapeString(mentionTag.FindStringSubmatch(tag)[2])
		})
	}
	return text
}

// registeredNames is text with the mentions of richText as their names.
func registeredNames(text string, richText json.RawMessage) string {
	var segs []json.RawMessage
	if json.Unmarshal(richText, &segs) != nil {
		return text
	}
	var b strings.Builder
	from, mentions := 0, 0
	for _, raw := range segs {
		token, name := mentionOf(raw)
		if token == "" {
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
	if from == 0 {
		return text
	}
	b.WriteString(text[from:])
	return b.String()
}

// mentionOf is the token a segment of a richText stands for in the text, and
// the name it shows; "" for one that is no mention.
func mentionOf(raw json.RawMessage) (token, name string) {
	var s struct{ Type, Selector, Name, URL, Label string }
	if len(raw) == 0 || raw[0] != '{' || json.Unmarshal(raw, &s) != nil {
		return "", ""
	}
	switch {
	case s.Type == "model" && s.Selector != "":
		return "^" + s.Selector, s.Name
	case s.Type == "mention" && isAddress(s.URL) && s.Label != "":
		return s.URL, s.Label
	}
	return "", ""
}

// tokenAt finds token in text from from, where it stands as a token: after
// whitespace or at the start, before whitespace, punctuation or the end; an
// address, next to what omp lets it be next to as well.
func tokenAt(text string, from int, token string) int {
	opens, closes := "", tokenTrailing
	if isAddress(token) {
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
	typed := strings.Contains(text, "^") || hasAddress(text)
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

func hasAddress(text string) bool {
	return strings.Contains(text, sessionScheme) || strings.Contains(text, gitScheme)
}

func isAddress(token string) bool {
	return strings.HasPrefix(token, sessionScheme) || strings.HasPrefix(token, gitScheme)
}
