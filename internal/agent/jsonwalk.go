package agent

import (
	"bytes"
	"unicode/utf16"
	"unicode/utf8"
)

// A small reader of the parts of a JSON line the search needs, without
// decoding the rest: a reply's tool calls and thinking are skipped as bytes.
// Offsets are into the line; a function returns -1 for JSON it cannot read.

func skipSpace(b []byte, i int) int {
	for i < len(b) && (b[i] == ' ' || b[i] == '\t' || b[i] == '\n' || b[i] == '\r') {
		i++
	}
	return i
}

// skipString returns the end of the string that starts at b[i].
func skipString(b []byte, i int) int {
	for i++; i < len(b); i++ {
		q := bytes.IndexByte(b[i:], '"')
		if q < 0 {
			return -1
		}
		i += q
		escapes := 0
		for j := i - 1; b[j] == '\\'; j-- {
			escapes++
		}
		if escapes%2 == 0 {
			return i + 1
		}
	}
	return -1
}

// skipValue returns the end of the value that starts at b[i].
func skipValue(b []byte, i int) int {
	if i >= len(b) {
		return -1
	}
	switch b[i] {
	case '"':
		return skipString(b, i)
	case '{', '[':
		depth := 0
		for i < len(b) {
			j := bytes.IndexAny(b[i:], `"{}[]`)
			if j < 0 {
				return -1
			}
			i += j
			switch b[i] {
			case '"':
				if i = skipString(b, i); i < 0 {
					return -1
				}
				continue
			case '{', '[':
				depth++
			default:
				if depth--; depth == 0 {
					return i + 1
				}
			}
			i++
		}
		return -1
	default:
		for i < len(b) {
			switch b[i] {
			case ',', '}', ']', ' ', '\t', '\r', '\n':
				return i
			}
			i++
		}
		return i
	}
}

// eachField calls fn with the key and the value's start of each field of the
// object at b[i]. fn returns the end of the value when it read it, -1 to
// have it skipped. eachField returns the end of the object.
func eachField(b []byte, i int, fn func(key []byte, v int) int) int {
	if i >= len(b) || b[i] != '{' {
		return -1
	}
	for i = skipSpace(b, i+1); i < len(b) && b[i] != '}'; {
		if b[i] != '"' {
			return -1
		}
		end := skipString(b, i)
		if end < 0 {
			return -1
		}
		key := b[i+1 : end-1]
		// A key may be written with escapes ("typ\u0065").
		if bytes.IndexByte(key, '\\') >= 0 {
			s, _, ok := stringAt(b, i)
			if !ok {
				return -1
			}
			key = []byte(s)
		}
		if i = skipSpace(b, end); i >= len(b) || b[i] != ':' {
			return -1
		}
		v := skipSpace(b, i+1)
		next := fn(key, v)
		if next < 0 {
			next = skipValue(b, v)
		}
		if next < 0 {
			return -1
		}
		if i = skipSpace(b, next); i < len(b) && b[i] == ',' {
			i = skipSpace(b, i+1)
		} else if i >= len(b) || b[i] != '}' {
			return -1
		}
	}
	if i >= len(b) {
		return -1
	}
	return i + 1
}

// eachElement calls fn with the start of each element of the array at b[i],
// as eachField does with fields.
func eachElement(b []byte, i int, fn func(v int) int) int {
	if i >= len(b) || b[i] != '[' {
		return -1
	}
	for i = skipSpace(b, i+1); i < len(b) && b[i] != ']'; {
		next := fn(i)
		if next < 0 {
			next = skipValue(b, i)
		}
		if next < 0 {
			return -1
		}
		if i = skipSpace(b, next); i < len(b) && b[i] == ',' {
			i = skipSpace(b, i+1)
		} else if i >= len(b) || b[i] != ']' {
			return -1
		}
	}
	if i >= len(b) {
		return -1
	}
	return i + 1
}

// stringAt decodes the string at b[i] and returns it with its end.
func stringAt(b []byte, i int) (string, int, bool) {
	if i >= len(b) || b[i] != '"' {
		return "", -1, false
	}
	end := skipString(b, i)
	if end < 0 {
		return "", -1, false
	}
	raw := b[i+1 : end-1]
	first := bytes.IndexByte(raw, '\\')
	if first < 0 {
		return validString(raw), end, true
	}
	out := make([]byte, first, len(raw))
	copy(out, raw)
	for j := first; j < len(raw); {
		c := raw[j]
		if c != '\\' {
			k := bytes.IndexByte(raw[j:], '\\')
			if k < 0 {
				k = len(raw) - j
			}
			out = append(out, raw[j:j+k]...)
			j += k
			continue
		}
		if j+1 >= len(raw) {
			return "", -1, false
		}
		switch raw[j+1] {
		case '"', '\\', '/':
			out = append(out, raw[j+1])
		case 'b':
			out = append(out, '\b')
		case 'f':
			out = append(out, '\f')
		case 'n':
			out = append(out, '\n')
		case 'r':
			out = append(out, '\r')
		case 't':
			out = append(out, '\t')
		case 'u':
			r, ok := unicodeEscape(raw[j:])
			if !ok {
				return "", -1, false
			}
			j += 6
			if utf16.IsSurrogate(r) {
				low, ok := unicodeEscape(raw[j:])
				if d := utf16.DecodeRune(r, low); ok && d != utf8.RuneError {
					r = d
					j += 6
				} else {
					r = utf8.RuneError
				}
			}
			out = utf8.AppendRune(out, r)
			continue
		default:
			return "", -1, false
		}
		j += 2
	}
	return validString(out), end, true
}

// validString returns b as a string with each byte that is not UTF-8 as
// U+FFFD, as encoding/json reads it.
func validString(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	out := make([]byte, 0, len(b)+8)
	for len(b) > 0 {
		r, n := utf8.DecodeRune(b)
		if r == utf8.RuneError && n == 1 {
			out = utf8.AppendRune(out, utf8.RuneError)
		} else {
			out = append(out, b[:n]...)
		}
		b = b[n:]
	}
	return string(out)
}

// withoutField returns the object b without the field path leads to through
// its objects; b itself when there is none or b cannot be read.
func withoutField(b []byte, path ...string) []byte {
	if !bytes.Contains(b, []byte(path[len(path)-1])) {
		return b
	}
	from, to := -1, -1
	var walk func(i int, path []string) int
	walk = func(i int, path []string) int {
		// Where the field before ends: its comma goes with the field taken out.
		prev := -1
		return eachField(b, i, func(key []byte, v int) int {
			before := prev
			if from < 0 && string(key) == path[0] && len(path) > 1 && v < len(b) && b[v] == '{' {
				prev = walk(v, path[1:])
				return prev
			}
			prev = skipValue(b, v)
			if from >= 0 || prev < 0 || string(key) != path[0] || len(path) > 1 {
				return prev
			}
			from, to = before, prev
			if before < 0 {
				from = i + 1
				if next := skipSpace(b, prev); next < len(b) && b[next] == ',' {
					to = next + 1
				}
			}
			return prev
		})
	}
	if walk(skipSpace(b, 0), path) < 0 || from < 0 {
		return b
	}
	return append(b[:from:from], b[to:]...)
}
