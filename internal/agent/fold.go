package agent

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

// latinFold holds the folded form of U+0080..U+024F, where the accented
// letters of the Latin scripts are.
var latinFold [0x250 - 0x80]rune

func init() {
	for r := rune(0x80); r < 0x250; r++ {
		latinFold[r-0x80] = foldSlow(r)
	}
}

// foldSlow folds one character as the UI's search does (foldChar in
// frontend/src/lib/search.ts): decomposed, lower case, its first character,
// so "Ç" is "c". Characters past the Basic Multilingual Plane stay as they are.
func foldSlow(r rune) rune {
	if r > 0xffff {
		return r
	}
	d := strings.ToLower(norm.NFD.String(string(r)))
	first, _ := utf8.DecodeRuneInString(d)
	return first
}

func foldRune(r rune) rune {
	switch {
	case r < 0x80:
		if 'A' <= r && r <= 'Z' {
			return r + ('a' - 'A')
		}
		return r
	case r < 0x250:
		return latinFold[r-0x80]
	default:
		return foldSlow(r)
	}
}

// foldText appends s to dst as search compares text: without case or
// accents, each run of white space one space, none at the start. When pos is
// not nil, it gets, for each byte appended, the offset in s of the character
// it came from. It is fold in frontend/src/lib/search.ts.
func foldText(dst []byte, pos []int32, s string) ([]byte, []int32) {
	dst, pos, _ = foldMore(dst, pos, s, 0, true)
	return dst, pos
}

// foldMore is foldText of s as the continuation of a text it folds piece by
// piece: s starts at offset base of it, and space says whether what was
// folded before ends in white space (true at the start). It returns that for
// the next piece.
func foldMore(dst []byte, pos []int32, s string, base int, space bool) ([]byte, []int32, bool) {
	for i := 0; i < len(s); {
		if c := s[i]; c < utf8.RuneSelf {
			i++
			switch {
			case c == ' ' || '\t' <= c && c <= '\r':
				if space {
					continue
				}
				space = true
				c = ' '
			case 'A' <= c && c <= 'Z':
				space = false
				c += 'a' - 'A'
			default:
				space = false
			}
			dst = append(dst, c)
			if pos != nil {
				pos = append(pos, int32(base+i-1))
			}
			continue
		}
		r, n := utf8.DecodeRuneInString(s[i:])
		i += n
		if unicode.IsSpace(r) {
			if space {
				continue
			}
			space = true
			dst = append(dst, ' ')
			if pos != nil {
				pos = append(pos, int32(base+i-n))
			}
			continue
		}
		space = false
		at := len(dst)
		dst = utf8.AppendRune(dst, foldRune(r))
		if pos != nil {
			for range len(dst) - at {
				pos = append(pos, int32(base+i-n))
			}
		}
	}
	return dst, pos, space
}

// FoldQuery is a query as search looks for it.
func FoldQuery(q string) string {
	b, _ := foldText(nil, nil, strings.TrimSpace(q))
	return string(b)
}
