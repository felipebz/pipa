package fileindex

import (
	"bufio"
	"os"
	"path"
	"strings"
)

// rule is one line of a .gitignore, scoped to the folder the file is in.
type rule struct {
	// base is the folder of the .gitignore, relative to the index root ("" at the root).
	base     string
	segs     []string
	negate   bool
	dirOnly  bool
	anchored bool
}

// parseIgnore reads the rules of a .gitignore (or .git/info/exclude) whose
// patterns are relative to base. A missing file has no rules.
func parseIgnore(file, base string) []rule {
	f, err := os.Open(file)
	if err != nil {
		return nil
	}
	defer f.Close()
	var rules []rule
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		if r, ok := parseRule(sc.Text(), base); ok {
			rules = append(rules, r)
		}
	}
	return rules
}

func parseRule(line, base string) (rule, bool) {
	line = strings.TrimRight(line, "\r")
	// Trailing spaces are ignored unless escaped.
	for strings.HasSuffix(line, " ") && !strings.HasSuffix(line, `\ `) {
		line = line[:len(line)-1]
	}
	if line == "" || strings.HasPrefix(line, "#") {
		return rule{}, false
	}
	r := rule{base: base}
	if strings.HasPrefix(line, "!") {
		r.negate = true
		line = line[1:]
	} else if strings.HasPrefix(line, `\!`) || strings.HasPrefix(line, `\#`) {
		line = line[1:]
	}
	if strings.HasSuffix(line, "/") {
		r.dirOnly = true
		line = strings.TrimRight(line, "/")
	}
	if strings.HasPrefix(line, "/") {
		r.anchored = true
		line = strings.TrimLeft(line, "/")
	}
	if strings.Contains(line, "/") {
		r.anchored = true
	}
	if line == "" {
		return rule{}, false
	}
	r.segs = strings.Split(line, "/")
	return r, true
}

// match reports whether the rule matches rel (slash-separated, relative to the index root).
func (r rule) match(rel string, dir bool) bool {
	if r.dirOnly && !dir {
		return false
	}
	sub := rel
	if r.base != "" {
		if !strings.HasPrefix(rel, r.base+"/") {
			return false
		}
		sub = rel[len(r.base)+1:]
	}
	if !r.anchored {
		// A pattern without a slash matches the name at any depth.
		ok, _ := path.Match(r.segs[0], path.Base(sub))
		return ok
	}
	return matchSegs(r.segs, strings.Split(sub, "/"))
}

// matchSegs matches path segments against pattern segments, where "**"
// stands for any number of segments. It keeps the set of path positions
// each pattern prefix can reach, one pattern segment at a time: trying each
// split of the path for every "**" in turn takes time exponential in their
// number, which a repository's .gitignore could use to stall the index.
func matchSegs(pat, segs []string) bool {
	at := make([]bool, len(segs)+1) // at[j]: the pattern so far can match segs[:j]
	next := make([]bool, len(segs)+1)
	at[0] = true
	for _, p := range pat {
		clear(next)
		alive := false
		if p == "**" {
			// From the first position reached on, every later one.
			reached := false
			for j := range at {
				reached = reached || at[j]
				next[j] = reached
				alive = alive || reached
			}
		} else {
			for j, ok := range at[:len(segs)] {
				if ok {
					if m, _ := path.Match(p, segs[j]); m {
						next[j+1], alive = true, true
					}
				}
			}
		}
		if !alive {
			return false
		}
		at, next = next, at
	}
	return at[len(segs)]
}

// ignored applies rules in order; the last one that matches decides.
func ignored(rules []rule, rel string, dir bool) bool {
	out := false
	for _, r := range rules {
		if r.match(rel, dir) {
			out = !r.negate
		}
	}
	return out
}
