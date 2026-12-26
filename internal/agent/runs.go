package agent

import (
	"crypto/rand"
	"encoding/hex"
	"strings"
)

// Run is one omp started on a host. After a connection lost it may go on
// there, and what it was running outlives it: before omp starts again on the
// same conversation, both end (remoteEnd).
type Run struct {
	// ID is in the environment of that omp (runEnv), and so of what it starts:
	// a process is known by it, never by its PID alone. It is no secret.
	ID string `json:"id"`
	// Machine is which machine it was, and which start of it: remoteMachine's
	// words. "" until omp's start is heard of here.
	Machine string `json:"machine,omitempty"`
	// Gone: that omp is known to have ended. What it started may not have.
	Gone bool `json:"gone,omitempty"`
}

// RunLog keeps the runs that may be on a host still, for the next omp on the
// same conversation, in this pipa or in a later one, to end them first.
type RunLog interface {
	// Keep adds a run, or replaces the one of its ID. session is the file of its
	// conversation there, "" while it is not known.
	Keep(r Run, session string)
	// Drop forgets runs of which nothing is left.
	Drop(ids ...string)
}

// noRuns is the RunLog of a tab without one.
type noRuns struct{}

func (noRuns) Keep(Run, string) {}
func (noRuns) Drop(...string)   {}

// runEnv is the variable with a Run's ID.
const runEnv = "PIPA_RUN"

func newRun() Run {
	var b [12]byte
	_, _ = rand.Read(b[:])
	return Run{ID: hex.EncodeToString(b[:])}
}

// remoteMachine sets $here in the remote script: this start of the machine,
// its space of PIDs (a container has its own), its name and its id. The first
// two are empty where there is no /proc.
const remoteMachine = `here=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)/$(readlink /proc/self/ns/pid 2>/dev/null)/$(uname -n)/$(cat /etc/machine-id 2>/dev/null)`

// remoteEnd is the part of the remote script that ends the runs in left, or
// says why it cannot be sure to have: HostOther, HostNoCheck or HostAlive,
// with what is left. It says "clear" once they ended, or when it was told to
// go on without being sure (anyway). It runs in a subshell: omp gets none of
// its variables.
//
// omp ends first, as its host's shutdown would end it: its commands ended
// before it would be answered, and the conversation would go on. They are
// read before, while they still are its children: it leaves them behind, and
// one may have dropped the variable.
func remoteEnd(left []Run, anyway bool) []string {
	lines := []string{
		// One process to a line: "PID start name". A process is the one read
		// before only if it started at the same instant.
		`( with() { LC_ALL=C grep -lzF -e "$1" /proc/[0-9]*/"$2" 2>/dev/null | tr -dc '0-9\n' | tr '\n' ' '; }`,
		`tree() { LC_ALL=C; export LC_ALL; cat /proc/[0-9]*/stat 2>/dev/null | awk -v M="$(with "` + runEnv + `=$1" environ)" -v R="$(with rpc-ui cmdline)" -v W="$(with __omp_worker_ cmdline)" -v U="$(with __omp_worker_auto_update cmdline)" -v only="$2" ` + shQuote(strings.Join(strings.Fields(treeAwk), " ")) + `; }`,
		`born() { sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | awk '{ if ($1 != "Z" && $1 != "X") print $20 }'; }`,
		`still() { while read -r p s n; do [ "$(born "$p")" = "$s" ] && echo "$p $s $n"; done; }`,
		`stop() { while read -r p s n; do [ "$(born "$p")" = "$s" ] && kill -s "$1" "$p" 2>/dev/null; done; }`,
		// until SECONDS LIST: waits for the end of all in it.
		`until_gone() { i=0; while [ -n "$(echo "$2" | still)" ]; do i=$((i+1)); [ $i -gt $(($1*10)) ] && return 1; sleep 0.1; done; }`,
		// Whether a process can be found by its environment here: one of its own.
		`sees() { env ` + runEnv + `="see$$" sleep 9 </dev/null >/dev/null 2>&1 & k=$!; i=0; r=1; while [ $i -lt 20 ]; do case " $(with "` + runEnv + `=see$$" environ)" in *" $k "*) r=0; break ;; esac; i=$((i+1)); sleep 0.1; done; kill "$k" 2>/dev/null; return $r; }`,
		`end() { ` + strings.Join([]string{
			`omp=$(tree "$1" root)`,
			`all=$(tree "$1" all)`,
			`if [ -n "$omp" ]; then echo "$omp" | stop TERM; until_gone 8 "$omp" || { echo "$omp" | stop KILL; until_gone 2 "$omp"; }; fi`,
			// What the first look missed is there in the second: started meanwhile.
			`for sig in TERM KILL; do all=$({ echo "$all" | still; tree "$1" all; } | sort -u); [ -n "$all" ] || break; echo "$all" | stop $sig; until_gone 2 "$all"; done`,
			`all=$({ echo "$all" | still; tree "$1" all; } | sort -u)`,
			`[ -z "$all" ] || { why="` + HostAlive + ` $(echo "$all" | while read -r p s n; do echo "$n ($p)"; done | tr '\n' ' ')"; return 1; }`,
		}, "; ") + `; }`,
		// old ID MACHINE: ends that run, and takes away what it was given.
		`old() { ` + strings.Join([]string{
			`case $here in //*) why=` + HostNoCheck + `; [ -z "$2" ]; return ;; esac;`,
			`case $2 in`,
			// It never said it had started: there may be nothing to find.
			`"") sees && { end "$1" || return 1; } ;;`,
			`"$here") sees || { why=` + HostNoCheck + `; return 1; }; end "$1" || return 1 ;;`,
			// The same machine, started again: nothing goes on from before.
			`*/"${here#*/*/}") case $here in */) why="` + HostOther + ` ${here#*/*/}"; return 1 ;; esac ;;`,
			`*) why="` + HostOther + ` ${here#*/*/}"; return 1 ;;`,
			`esac`,
		}, " ") + `; for t in "$XDG_RUNTIME_DIR" "$TMPDIR" /tmp; do [ -n "$t" ] && rm -rf "$t/pipa-$1-"*; done; return 0; }`,
	}
	for _, r := range left {
		or := ` || { say "$why"; exit 1; }`
		if anyway || r.Gone {
			or = ` || :`
		}
		lines = append(lines, `old `+shQuote(r.ID)+` `+shQuote(r.Machine)+or)
	}
	return append(lines, `say clear`, `) || exit 1`)
}

// treeAwk reads /proc/PID/stat of every process and prints those of a run: M
// has its variable, R is an omp in RPC mode, W is a process omp starts for
// itself and U its updater, which is not to be cut short. only is "root" for
// omp alone. With M empty nothing of the run is left, and no omp is its.
//
// The run is its omp with all below it, and what has the variable without
// being there any more. Of the latter, two are not the run's: the daemon, one
// for every omp of the user's, with what it runs for them; and what goes back
// to a terminal, a tmux somebody may have opened another omp in.
const treeAwk = `
function grow(  p, more) {
	do { more = 0; for (p in up) if (is[p] == "" && is[up[p]] != "") { is[p] = is[up[p]]; more = 1 } } while (more)
}
function set(list, kind, sure,  a, i) {
	split(list, a, " ");
	for (i in a) if ((a[i] in up) && is[a[i]] == "" && (sure == "" || index(" " sure " ", " " a[i] " "))) is[a[i]] = kind
}
{
	match($0, /.*[)] /); head = substr($0, 1, RLENGTH); split(substr($0, RLENGTH + 1), f, " ");
	if (f[1] == "Z" || f[1] == "X") next;
	up[$1] = f[2]; born[$1] = f[20]; if (f[5] + 0) tty[$1] = 1;
	name[$1] = substr(head, index(head, "(") + 1, RLENGTH - index(head, "(") - 2)
}
END {
	set(U, "not", "");
	if (M != "") set(R, "run", M);
	if (only == "root") { for (p in is) if (is[p] == "run") print p, born[p], name[p]; exit }
	grow();
	set(W, "not", ""); grow();
	set(M, "left", ""); grow();
	for (p in tty) if (is[p] == "left") for (q = p; is[q] == "left"; q = up[q]) is[q] = "not";
	do { more = 0; for (p in up) if (is[p] == "left" && is[up[p]] == "not") { is[p] = "not"; more = 1 } } while (more);
	for (p in is) if (is[p] == "run" || is[p] == "left") print p, born[p], name[p]
}`
