package agent

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strings"
	"time"
)

// A folder opened on a host shows the conversations it has there before omp
// starts on one, or on a new one, all over one connection: the user may have
// typed a password for it. The remote script lists them, with the omp there,
// and waits. What depends on the conversation comes after the choice, through
// ssh's input: the rest of the script.

// maxHostSessions is how many conversations are listed, the newest.
const maxHostSessions = 100

// hostBeat is how often the script that waits for the choice hears of pipa. It
// gives up by itself after three without a word: a connection cut in silence
// tells the host nothing.
var hostBeat = 45 * time.Second

// HostSession is a conversation on a host.
type HostSession struct {
	SessionSummary
	// Held: an omp has it open.
	Held bool `json:"held"`
}

// HostSessions are the conversations of a folder on a host.
type HostSessions struct {
	// Dir is the folder's path there.
	Dir      string        `json:"dir"`
	Sessions []HostSession `json:"sessions"`
	// More: there are older ones, not listed.
	More bool `json:"more"`
	// Error is why they could not be listed, "" when they were. A new
	// conversation can start all the same.
	Error string `json:"error"`
}

// ErrListTimeout is the Error of a listing that took too long.
const ErrListTimeout = "timeout"

// HostPick is what to open of them: a new conversation without File.
type HostPick struct {
	File string
	// Copy opens a copy: another omp has the conversation, and goes on with it.
	Copy bool
	// ApprovalMode, Left and Anyway are as in Options.
	ApprovalMode string
	Left         []Run
	Anyway       bool
}

//go:embed list.ts
var listSource string

// listExtension is list.ts in one line: no shell takes a line break between quotes.
var listExtension = func() string {
	lines := slices.DeleteFunc(strings.Split(listSource, "\n"), func(l string) bool { return strings.HasPrefix(strings.TrimSpace(l), "//") })
	return strings.Join(strings.Fields(strings.Join(lines, " ")), " ")
}()

// listArgs is the omp that lists: it opens no conversation, and loads and
// starts nothing of the host's, neither extensions nor MCP servers.
var listArgs = []string{"--mode", "rpc", "--no-session", "--no-title", "--no-extensions", "--no-lsp", "--no-skills", "--only-mcp=pipa-none"}

// remoteList is the part of the remote script that lists the conversations of
// the folder it is in, says "choose" and runs the script it is then given:
// its size in a line, then as many bytes. An empty line is a sign of life.
// With its input over it ends. The script it gets is in braces: cut short,
// none of it runs.
func remoteList(mark string, env []string) []string {
	ask, _ := json.Marshal(map[string]any{"mark": mark, "limit": maxHostSessions})
	lines := exports(env)
	return append(lines,
		`t=$XDG_RUNTIME_DIR; [ -d "$t" ] && [ -w "$t" ] || t=${TMPDIR:-/tmp}`,
		`d=$(umask 077; mktemp -d "$t/pipa-list-XXXXXX") || exit 1`,
		`printf %s `+shQuote(listExtension)+` > "$d/list.ts"`,
		`w=; command -v timeout >/dev/null && w="timeout 20"`,
		`PIPA_LIST=`+shQuote(string(ask))+` $w omp `+strings.Join(listArgs, " ")+` -e "$d/list.ts" </dev/null 2>"$d/err" || say "nolist $? $(tail -n 5 "$d/err" | tr '\n' ' ')"`,
		`rm -rf "$d"`,
		`say "choose $PWD"`,
		`if [ -n "$w" ]; then beat() { timeout `+fmt.Sprint(int((3*hostBeat).Seconds()))+` sh -c 'IFS= read -r n && echo "$n"'; }; else beat() { IFS= read -r n && echo "$n"; }; fi`,
		`n=; while [ -z "$n" ]; do n=$(beat) || exit 0; done`,
		`rest=$(dd bs=1 count="$n" 2>/dev/null)`,
		`eval "$rest"`,
	)
}

func exports(env []string) []string {
	var lines []string
	for _, kv := range env {
		k, v, _ := strings.Cut(kv, "=")
		lines = append(lines, "export "+k+"="+shQuote(v))
	}
	return lines
}

// remoteUnheld is the part of the remote script that says "inuse" and ends
// when an omp has the session id open: omp would go on in a copy of it, and
// opening it by its file would then lead to that copy. ended: one that had it
// was just ended, and its hold may last a moment.
func remoteUnheld(id string, ended bool) string {
	tries := 0
	if ended {
		tries = 10
	}
	return fmt.Sprintf(`i=0; while omp session lease --json -- %s </dev/null 2>/dev/null | grep -qF %s; do [ $i -ge %d ] && { say %s; exit 1; }; i=$((i+1)); sleep 0.2; done`,
		shQuote(id), shQuote(`"`+id+`"`), tries, HostInUse)
}

var sessionIDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)

// readHostSessions reads what list.ts said. A row that could not be a session's
// is left out, and the branches of a conversation are one row, as they are
// here.
func readHostSessions(said string) HostSessions {
	var in struct {
		More     bool
		Error    string
		Sessions []struct {
			ID, File, Title, Model, Parent, Trigger, BranchOf string
			Modified                                          time.Time
			Held                                              bool
		}
	}
	if err := json.Unmarshal([]byte(said), &in); err != nil {
		return HostSessions{Error: err.Error()}
	}
	out := HostSessions{More: in.More, Error: in.Error}
	held := map[string]bool{}
	var all []SessionSummary
	for _, s := range in.Sessions {
		if !sessionIDRe.MatchString(s.ID) || CheckHostSession(s.File) != nil {
			continue
		}
		held[s.ID] = s.Held
		all = append(all, SessionSummary{ID: s.ID, File: s.File, Title: s.Title, Model: s.Model, Modified: s.Modified, Branches: 1,
			parentSession: s.Parent, forkTrigger: s.Trigger, branchOf: s.BranchOf})
	}
	for _, s := range foldBranches(all) {
		out.Sessions = append(out.Sessions, HostSession{s, held[s.ID]})
	}
	return out
}

// choosing is the wait of a start for the user's choice.
type choosing struct {
	ctx context.Context
	// gone closes once ssh ended.
	gone chan struct{}
	// pick gives the rest of the script for what the user chose.
	pick func(ctx context.Context, l HostSessions) (string, error)
	list HostSessions
	// told: the script said how the listing went. An omp that ends well without a word did not list.
	told bool
	// done: the rest is known, and a run on the host with it.
	done bool
}

// heard takes a word of the script's about the listing.
//
// An omp that listed them may still end badly: without an account there it has
// no model to start with. The list counts, not how omp ended.
func (c *choosing) heard(said, more string) {
	if said == "nolist" && c.told {
		return
	}
	c.told = true
	if said == "list" {
		c.list = readHostSessions(more)
		return
	}
	status, words, _ := strings.Cut(more, " ")
	c.list = HostSessions{Error: strings.TrimSpace(words)}
	if status == "124" {
		c.list.Error = ErrListTimeout
	} else if c.list.Error == "" {
		c.list.Error = "omp ended with status " + status
	}
}

// answer waits for the choice and gives the script its rest, on in.
func (c *choosing) answer(dir string, in io.Writer) error {
	ctx, cancel := context.WithCancel(c.ctx)
	defer cancel()
	stop := make(chan struct{})
	beaten := make(chan struct{})
	go func() {
		defer close(beaten)
		beat := time.NewTicker(hostBeat)
		defer beat.Stop()
		for {
			select {
			case <-stop:
				return
			case <-c.gone:
				cancel()
				return
			case <-beat.C:
				_, _ = io.WriteString(in, "\n")
			}
		}
	}()
	if !c.told {
		c.list.Error = "omp gave no list"
	}
	c.list.Dir = dir
	rest, err := c.pick(ctx, c.list)
	close(stop)
	<-beaten
	select {
	case <-c.gone:
		return &HostError{Kind: HostUnreachable}
	default:
	}
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return &HostError{Kind: HostCancelled}
		}
		return err
	}
	rest = "{ " + rest + "\n}"
	_, err = fmt.Fprintf(in, "%d\n%s", len(rest), rest)
	return err
}
