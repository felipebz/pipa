package fileindex

import (
	"path"
	"strings"
	"testing"
	"time"
)

// naiveMatch is matchSegs as the definition reads: "**" tries every split.
func naiveMatch(pat, segs []string) bool {
	if len(pat) == 0 {
		return len(segs) == 0
	}
	if pat[0] == "**" {
		for i := 0; i <= len(segs); i++ {
			if naiveMatch(pat[1:], segs[i:]) {
				return true
			}
		}
		return false
	}
	if len(segs) == 0 {
		return false
	}
	ok, _ := path.Match(pat[0], segs[0])
	return ok && naiveMatch(pat[1:], segs[1:])
}

// Every pattern of up to four segments against every path of up to five
// gives what trying each split gives.
func TestMatchSegsAsDefined(t *testing.T) {
	parts := []string{"**", "a", "b", "*", "a*"}
	names := []string{"a", "b", "ab"}
	var pats, paths [][]string
	var grow func(acc []string, from []string, max int, out *[][]string)
	grow = func(acc []string, from []string, max int, out *[][]string) {
		*out = append(*out, append([]string(nil), acc...))
		if len(acc) == max {
			return
		}
		for _, p := range from {
			grow(append(acc, p), from, max, out)
		}
	}
	grow(nil, parts, 4, &pats)
	grow(nil, names, 5, &paths)
	for _, p := range pats {
		for _, s := range paths {
			if got, want := matchSegs(p, s), naiveMatch(p, s); got != want {
				t.Fatalf("matchSegs(%q, %q) = %v, want %v", p, s, got, want)
			}
		}
	}
}

// A .gitignore line of many "**" against a deep path does not take time
// exponential in them: trying each split took hours at this depth.
func TestManyDoubleStarsAreQuick(t *testing.T) {
	var pat, segs []string
	for range 40 {
		pat = append(pat, "**", "a")
		segs = append(segs, "a")
	}
	r, ok := parseRule(strings.Join(append(pat, "z"), "/"), "")
	if !ok {
		t.Fatal("the rule did not parse")
	}
	start := time.Now()
	if ignored([]rule{r}, strings.Join(append(segs, "b"), "/"), false) {
		t.Error("a path not ending in z is ignored")
	}
	if !ignored([]rule{r}, strings.Join(append(segs, "z"), "/"), false) {
		t.Error("a path ending in z is not ignored")
	}
	if d := time.Since(start); d > time.Second {
		t.Errorf("matching took %v", d)
	}
}
