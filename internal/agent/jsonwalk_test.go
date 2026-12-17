package agent

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// referenceMessageText reads a session line with encoding/json, as
// parseMessageText should: keys exactly as written, the last of a repeated
// key winning, a field of the wrong kind read as absent (a timestamp that is
// not a float64 as 0). decoded is false when encoding/json rejects the line.
func referenceMessageText(line []byte) (m messageText, ok, decoded bool) {
	var top map[string]json.RawMessage
	if json.Unmarshal(line, &top) != nil {
		return messageText{}, false, false
	}
	var typ string
	_ = json.Unmarshal(top["type"], &typ)
	var msg map[string]json.RawMessage
	_ = json.Unmarshal(top["message"], &msg)
	var role string
	_ = json.Unmarshal(msg["role"], &role)
	var ts float64
	if json.Unmarshal(msg["timestamp"], &ts) != nil {
		ts = 0
	}
	if typ != "message" || (role != "user" && role != "assistant") {
		return messageText{}, false, true
	}
	var text strings.Builder
	var s string
	var blocks []json.RawMessage
	if json.Unmarshal(msg["content"], &s) == nil {
		text.WriteString(s)
	} else if json.Unmarshal(msg["content"], &blocks) == nil {
		for _, raw := range blocks {
			var b map[string]json.RawMessage
			_ = json.Unmarshal(raw, &b)
			var bt, bs string
			_ = json.Unmarshal(b["type"], &bt)
			if bt != "text" {
				continue
			}
			_ = json.Unmarshal(b["text"], &bs)
			if text.Len() > 0 {
				text.WriteByte('\n')
			}
			text.WriteString(bs)
		}
	}
	if strings.TrimSpace(text.String()) == "" {
		return messageText{}, false, true
	}
	return messageText{user: role == "user", timestamp: int64(ts), text: text.String()}, true, true
}

// fixtureMessages returns the messages in the recorded RPC frames as session
// lines.
func fixtureMessages(t testing.TB) []string {
	files, _ := filepath.Glob(filepath.Join("..", "..", "frontend", "src", "lib", "__fixtures__", "*.ndjson"))
	if len(files) == 0 {
		t.Fatal("no fixtures")
	}
	var out []string
	var walk func(v any)
	walk = func(v any) {
		switch v := v.(type) {
		case map[string]any:
			if _, ok := v["role"]; ok {
				msg, _ := json.Marshal(v)
				out = append(out, `{"type":"message","id":"f`+strconv.Itoa(len(out))+`","message":`+string(msg)+`}`)
			}
			for _, x := range v {
				walk(x)
			}
		case []any:
			for _, x := range v {
				walk(x)
			}
		}
	}
	for _, f := range files {
		r, err := os.Open(f)
		if err != nil {
			t.Fatal(err)
		}
		sc := bufio.NewScanner(r)
		sc.Buffer(nil, 64<<20)
		for sc.Scan() {
			var v any
			if json.Unmarshal(sc.Bytes(), &v) == nil {
				walk(v)
			}
		}
		r.Close()
	}
	return out
}

func FuzzParseMessageText(f *testing.F) {
	for _, line := range fixtureMessages(f) {
		f.Add(line)
	}
	for _, line := range []string{
		`{"type":"message","id":"1","message":{"role":"user","content":"Revise a CONFIGURA\u00c7\u00c3O \ud83e\ude81 pipa","timestamp":1}}`,
		`{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"lone \ud83e x"},{"type":"text","text":"low \ude81 \ud83e\ud83e"}],"timestamp":2}}`,
		`{"type":"message","message":{"role":"user","content":"a\"b\\c\/d\n\t\r\b\f \u0000 \u00e7\u00C3o","timestamp":1.5e3}}`,
		`{"type":"message","message":{"role":"assistant","content":[{"type":"thinking","thinking":"x"},{"type":"toolCall","arguments":{"a":[1,{"b":"]}"}]}},{"type":"text","text":"meia"},{"type":"text","text":"noite"}]}}`,
		`{"type":"message","message":{"role":"toolResult","content":"out"}}`,
		`{"type":"message","message":{"role":"user","content":"a"},"message":{"content":"b"}}`,
		`{"type":"message","message":{"role":"user","content":7,"timestamp":"5"}}`,
		`{"message":{"timestamp":1e999,"content":"x","role":"user"},"type":"message"}`,
		" {\"type\" : \"message\" , \"message\" : { \"role\" : \"user\" , \"content\" : \"spaced\" } } ",
		"{\"type\":\"message\",\"message\":{\"role\":\"user\",\"content\":\"bad \xff utf8\"}}",
		`{"typ\u0065":"message","m\u0065ssage":{"r\u006fle":"user","c\u006Fntent":[{"\u0074ype":"text","te\u0078t":"escaped keys"}],"timest\u0061mp":3}}`,
		`{"type":"session","id":"s","cwd":"/p"}`,
		`{"type":"message","message":{"role":"user","content":"open`,
	} {
		f.Add(line)
	}
	f.Fuzz(func(t *testing.T, line string) {
		got, ok := parseMessageText([]byte(line))
		want, wantOK, decoded := referenceMessageText([]byte(line))
		if !decoded {
			return
		}
		if ok != wantOK || got != want {
			t.Fatalf("line %q:\n got %+v, %v\nwant %+v, %v", line, got, ok, want, wantOK)
		}
	})
}
