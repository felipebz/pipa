// Command fakemodel is a scripted OpenAI-compatible chat completions server
// for developing pipa without a real model or API key.
//
//	go run ./tools/fakemodel -agent-dir /tmp/omp-dev
//	PI_CODING_AGENT_DIR=/tmp/omp-dev omp --model fake/fake-model
//
// It writes <agent-dir>/models.yml declaring provider "fake" with three models,
// fake-model (text and images), fake-text-model (text only) and
// fake-deep-model (with thinking levels, for ^ mentions with a level), and
// replies to omp's compaction and handoff requests with a short summary, and
// to anything else by the conversation's last message:
//   - a tool result: a short streamed summary of it
//   - "subagents" or "parallel": a `task` call that fans out two subagents;
//     "subagents run <cmd>", one subagent that runs <cmd> (a subagent's task
//     is read as a prompt, so the tools below work in subagents too)
//   - a message starting with "run <cmd>": a `bash` call running <cmd>
//   - "runs <cmd> ;; <cmd> ;; ..." (at the start): one `bash` call per model
//     call, in order, in the same reply
//   - "together <cmd> ;; <cmd> ;; ..." (at the start): those `bash` calls in one
//     model call, which omp runs as one batch
//   - "write <path>" (at the start): a `write` call creating <path>; "long"
//     in the message makes the content 120 lines
//   - "edit <path>" (at the start): an `edit` call changing the file made by "write"
//   - "read <path>" (at the start): a `read` call, which for an image file returns the image
//   - "grep <pattern>" / "glob <pattern>" (at the start): a search in the project
//   - "eval <py|js> <code>" (at the start): an `eval` call running <code>
//   - "suggest <title> :: <prompt>" (at the start): a call of pipa's tool that
//     suggests a conversation, when it is offered
//   - "notify <message>" (at the start): a call of pipa's tool that notifies the
//     user, when it is offered; "notify <message> ;; <cmd>": then a `bash` call
//   - "schedule <JSON>" (at the start): a call of pipa's tool that schedules a
//     message, with those arguments, when it is offered. The message pipa sends
//     later is read as a prompt of its own, so any of these works in it
//   - "ask" (at the start): an `ask` call with a question
//   - "ask form" (at the start): an `ask` call with an HTML form of three radios
//     named `append`, a name that is also a document property
//   - "plan" (at the start): a `todo` list made and advanced over three calls,
//     leaving two tasks open; then "finish the plan" closes them
//   - "draft a plan" in plan mode (/plan draft a plan): the plan written to
//     local://demo-plan.md, then a `propose` call asking to approve it
//   - an active goal (omp offers the `goal` tool): a step (a `bash` echo) for
//     each of omp's hidden continuations, then a `goal` call completing it at
//     the Nth ("N rounds" in the objective, else 3); "slowly" in it slows them
//   - omp's /guided-goal: two questions, one per answer, then a `goal` call
//     that sets an objective in Markdown, in the sections omp asks for, done
//     in 2 rounds, or slowly in 6 with "slowly" in the idea
//   - a /btw side question: the question back, with an <inject> block when
//     omp lets the model draft a prompt for the main conversation (its
//     btw.inject setting) and the question contains "steer"
//   - "... jitter to the backoff ..." in the project of tools/readme-scene:
//     the README screenshot's scenario, a read, an edit and a test run
//   - "diagram": a Markdown answer with a Mermaid diagram, an SVG, a callout,
//     an inline data: image and a web image (shown as a link, never fetched)
//   - "blocks": a Markdown answer with omp's rich blocks: a callout, an
//     alert, tabs, columns and a timeline of steps ("slowly" streams it slowly)
//   - "advise nit|concern|blocker <text>" anywhere in the conversation: not
//     an answer, but what a model that omp runs as the advisor (offered the
//     `advise` tool) says about it: an `advise` call with a note of that
//     severity, for the last such phrase in what it was shown
//   - anything else: a streamed Markdown answer, preceded by streamed
//     reasoning when the message contains "think"
//
// "slowly" in a message (or in a subagent task) streams slowly, to try
// steering and cancelling; in a write or edit message, it streams the
// call's arguments slowly.
//
// It reports a request's size as its prompt tokens, so the context meter
// moves as in a real conversation.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type chatMessage struct {
	Role      string          `json:"role"`
	Content   json.RawMessage `json:"content"`
	ToolCalls []struct {
		Function struct {
			Name      string `json:"name"`
			Arguments string `json:"arguments"`
		} `json:"function"`
	} `json:"tool_calls"`
}

type chatRequest struct {
	Messages []chatMessage `json:"messages"`
	Stream   bool          `json:"stream"`
	Tools    []struct {
		Function struct {
			Name string `json:"name"`
		} `json:"function"`
	} `json:"tools"`
}

type reply struct {
	slow      bool
	reasoning string
	text      string
	tool      string
	args      map[string]any
	// more are the arguments of further calls of tool, in the same batch.
	more []map[string]any
}

var (
	delay      = flag.Duration("delay", 25*time.Millisecond, "pause between streamed chunks")
	runRe      = regexp.MustCompile(`^run (\S[^\n]*(?:\n[\s\S]*)?)`)
	writeRe    = regexp.MustCompile(`^write (\S+)`)
	editRe     = regexp.MustCompile(`^edit (\S+)`)
	readRe     = regexp.MustCompile(`^read (\S+)`)
	grepRe     = regexp.MustCompile(`^(grep|glob) (\S+)`)
	evalRe     = regexp.MustCompile(`^eval (py|js) (.+)`)
	scheduleRe = regexp.MustCompile(`^schedule (\{[\s\S]+\})`)
	suggestRe  = regexp.MustCompile(`^suggest (.+?) :: ([\s\S]+)`)
	// "subagents run <cmd>": one subagent that runs <cmd>.
	subRunRe = regexp.MustCompile(`(?i)\bsubagents? run (\S[^\n]*)`)
)

func contentText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var parts []struct {
		Text string `json:"text"`
	}
	_ = json.Unmarshal(raw, &parts)
	var b strings.Builder
	for _, p := range parts {
		b.WriteString(p.Text)
	}
	return b.String()
}

// userText is the last text part of a user message: omp puts a
// <system-reminder> part before the first message of a session, and image
// parts after the text. Of a message pipa sent at the time scheduled, it is what
// the user had scheduled.
func userText(raw json.RawMessage) string {
	text := lastText(raw)
	if rest, ok := strings.CutPrefix(text, "## Scheduled Run\n\n"); ok {
		if _, prompt, ok := strings.Cut(rest, "\n\n### Request\n\n"); ok {
			return prompt
		}
	}
	return text
}

func lastText(raw json.RawMessage) string {
	var s string
	if json.Unmarshal(raw, &s) == nil {
		return s
	}
	var parts []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	}
	_ = json.Unmarshal(raw, &parts)
	for i := len(parts) - 1; i >= 0; i-- {
		if parts[i].Type == "text" {
			return parts[i].Text
		}
	}
	return ""
}

const markdownAnswer = "Sure! Here is a quick summary.\n\n" +
	"## What I would do\n\n" +
	"1. Read `main.go` to understand the startup.\n" +
	"2. Split the **transport** layer from the *presentation* layer.\n" +
	"3. Write tests for the parser.\n\n" +
	"```go\nfunc main() {\n\tfmt.Println(\"hello, omp\")\n}\n```\n\n" +
	"| Step | Status |\n|---|---|\n| Parser | done |\n| UI | in progress |\n\n" +
	"> Tip: press `Ctrl+K` to open the command palette."

// A 2x2 PNG, inline.
const tinyPNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP8X2XLwMDAxAAGABV0Abo6c4+4AAAAAElFTkSuQmCC"

const diagramAnswer = "Here is the flow.\n\n" +
	"```mermaid\nflowchart LR\n  open[Open folder] --> pick{Has conversations?}\n  pick -->|yes| list[Folder screen]\n  pick -->|no| new[New conversation]\n```\n\n" +
	"```svg\n<svg viewBox=\"0 0 120 40\" xmlns=\"http://www.w3.org/2000/svg\"><circle cx=\"20\" cy=\"20\" r=\"14\" fill=\"none\" stroke=\"var(--c1)\" stroke-width=\"3\"/><text x=\"70\" y=\"25\" fill=\"var(--fg)\" font-size=\"12\">pipa</text></svg>\n```\n\n" +
	":::note Inline image\n<img src=\"" + tinyPNG + "\" alt=\"tiny\" width=\"32\">\n:::\n\n" +
	"![remote](https://example.com/chart.png)\n"

// askForm is an ask the agent sent, its text replaced: radios named `append`, which DOMPurify in
// WebKit dropped, and an option with <code> in its text.
const askForm = `<form>
<p>What the survey found:</p>
<ul><li>No <code>flag</code> turns it on.</li></ul>
<fieldset>
<legend>How to handle the file?</legend>
<label><input type="radio" name="append" value="skip_if_file" checked> Turn it on only when there is no file. Whoever has the file goes without, but loses nothing.</label>
<label><input type="radio" name="append" value="merge"> Pass a temporary file with <code>@&lt;the file&gt;</code> plus the text. Its content is kept, imports and all, but the lookup is copied and may drift in later versions.</label>
<label><input type="radio" name="append" value="stop"> Stop here, no code.</label>
</fieldset>
</form>`

const blocksAnswer = "Here is where things stand.\n\n" +
	":::warning Breaking change\nThe `parse` function now returns an **error** too.\n:::\n\n" +
	"> [!TIP] Faster builds\n> Run `go build -trimpath` once the cache is warm.\n\n" +
	"::::tabs\n:::tab Go\n```go\nv, err := parse(src)\n```\n:::\n:::tab TypeScript\n```ts\nconst v = parse(src)\n```\n:::\n::::\n\n" +
	"::::columns\n:::column Before\n- one file\n- no tests\n:::\n:::column After\n- `lexer.go` and `parser.go`\n- 12 tests\n:::\n::::\n\n" +
	":::steps\n- ✓ Split the lexer out\n- ✓ Ran the tests\n- ✗ Benchmark: 3% slower\n- ○ Update the docs\n:::\n\n" +
	"That's all for now."

// The todo calls of the plan scenario, one per model call, then its answer.
var (
	planSteps = []map[string]any{
		{"op": "init", "list": []map[string]any{
			{"phase": "Investigate", "items": []string{"Read the code", "Find the bug"}},
			{"phase": "Fix", "items": []string{"Patch the parser", "Run the tests"}},
		}},
		{"op": "done", "task": "Read the code"},
		{"op": "done", "task": "Find the bug"},
	}
	finishSteps = []map[string]any{{"op": "done", "phase": "Fix"}}
)

// demoPlan is the plan the plan mode scenario writes.
const demoPlan = "# Split the parser\n\n## Context\nThe parser and the UI share one file.\n\n## Approach\n1. Move the tokenizer to `lexer.go`.\n2. Keep the parser's API as it is.\n\n## Verification\nRun the parser's tests.\n"

// proposeReply answers the plan mode scenario ("draft a plan" in plan mode):
// the plan written to local://demo-plan.md, then proposed (with the
// `propose` tool, or `propose demo` run with bash when omp mounts it as a
// command, as RPC does), then a word on how its review went. ok is false
// outside the scenario.
func proposeReply(req chatRequest, offered map[string]bool) (reply, bool) {
	planning := false
	for _, m := range req.Messages {
		if strings.Contains(contentText(m.Content), "Plan mode active.") {
			planning = true
			break
		}
	}
	if !planning || (!offered["propose"] && !offered["bash"]) {
		return reply{}, false
	}
	user := -1
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role != "user" {
			continue
		}
		text := userText(req.Messages[i].Content)
		if strings.Contains(strings.ToLower(text), "draft a plan") {
			user = i
			break
		}
		// Told to do something else since: whether plan mode lets it is the answer.
		if writeRe.MatchString(text) || editRe.MatchString(text) || runRe.MatchString(text) {
			return reply{}, false
		}
	}
	if user < 0 {
		return reply{}, false
	}
	wrote, proposed := false, false
	for _, m := range req.Messages[user+1:] {
		for _, c := range m.ToolCalls {
			wrote = wrote || c.Function.Name == "write"
			proposed = proposed || c.Function.Name == "propose" || (c.Function.Name == "bash" && strings.Contains(c.Function.Arguments, "propose demo"))
		}
	}
	switch {
	case !wrote:
		return reply{text: "I'll write the plan down.", tool: "write", args: map[string]any{"path": "local://demo-plan.md", "content": demoPlan}}, true
	case !proposed && offered["propose"]:
		return reply{text: "The plan is ready for review.", tool: "propose", args: map[string]any{"title": "demo"}}, true
	case !proposed:
		return reply{text: "The plan is ready for review.", tool: "bash", args: map[string]any{"command": "propose demo"}}, true
	case strings.Contains(contentText(req.Messages[len(req.Messages)-1].Content), "Plan approved"):
		return reply{text: "Approved: I'll split the parser now."}, true
	}
	return reply{text: "I'll wait for your feedback on the plan."}, true
}

// planReply answers the plan scenario: the next todo call after the prompt,
// or the closing answer once they all ran. ok is false outside the scenario.
func planReply(req chatRequest, offered map[string]bool) (reply, bool) {
	if !offered["todo"] {
		return reply{}, false
	}
	user := -1
	for i := len(req.Messages) - 1; i >= 0; i-- {
		// omp's reminders about open todo items arrive as user messages too.
		if req.Messages[i].Role == "user" && !strings.HasPrefix(strings.TrimSpace(userText(req.Messages[i].Content)), "<system-reminder>") {
			user = i
			break
		}
	}
	if user < 0 {
		return reply{}, false
	}
	lower := strings.ToLower(userText(req.Messages[user].Content))
	steps, answer := planSteps, "The bug is found; next I patch the parser and run the tests."
	switch {
	case strings.HasPrefix(lower, "finish the plan"):
		steps, answer = finishSteps, "The fix is in and the tests pass."
	case !strings.HasPrefix(lower, "plan"):
		return reply{}, false
	}
	made := 0
	for _, m := range req.Messages[user+1:] {
		for _, c := range m.ToolCalls {
			if c.Function.Name == "todo" {
				made++
			}
		}
	}
	slow := strings.Contains(lower, "slowly")
	if made < len(steps) {
		return reply{tool: "todo", slow: slow, args: steps[made]}, true
	}
	return reply{text: answer, slow: slow}, true
}

// The README screenshot's scenario (tools/readme-scene): asked to add jitter
// to the backoff, it reads the file, edits it and runs its tests, one call
// per model call, then sums up.
var jitterSteps = []reply{
	{
		reasoning: "Every client that failed in the outage waits the same 200ms << attempt, so they all retry in the same instant. Full jitter spreads them out; the cap has to stay.",
		text:      "I'll start with the backoff itself.",
		tool:      "read",
		args:      map[string]any{"path": "internal/retry/backoff.go"},
	},
	{
		text: "`Backoff` returns the same delay to every client. I'll keep the cap and pick a random delay up to it (full jitter).",
		tool: "edit",
		args: map[string]any{"input": "@@:open internal/retry/backoff.go\n" +
			"@@:find\n\t\"context\"\n\t\"time\"\n@@:rep\n\t\"context\"\n\t\"math/rand/v2\"\n\t\"time\"\n" +
			"@@:find\n\tif d > 30*time.Second {\n\t\treturn 30 * time.Second\n\t}\n\treturn d\n" +
			"@@:rep\n\tif d > 30*time.Second {\n\t\td = 30 * time.Second\n\t}\n\t// Full jitter: clients that failed together do not retry together.\n\treturn time.Duration(rand.Int64N(int64(d) + 1))\n"},
	},
	{
		text: "Now the tests, which check the cap.",
		tool: "bash",
		args: map[string]any{"command": "go test ./internal/retry/"},
	},
}

// runsReply runs the commands of "runs a ;; b ;; c" one bash call at a time,
// then closes the reply; ok is false for another message.
func runsReply(req chatRequest, offered map[string]bool) (reply, bool) {
	user := -1
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			user = i
			break
		}
	}
	if user < 0 || !offered["bash"] {
		return reply{}, false
	}
	rest, ok := strings.CutPrefix(strings.TrimSpace(userText(req.Messages[user].Content)), "runs ")
	if !ok {
		return reply{}, false
	}
	cmds := strings.Split(rest, ";;")
	made := 0
	for _, m := range req.Messages[user+1:] {
		made += len(m.ToolCalls)
	}
	if made < len(cmds) {
		return reply{tool: "bash", args: map[string]any{"command": strings.TrimSpace(cmds[made])}}, true
	}
	return reply{text: "All commands ran."}, true
}

// notifyReply answers "notify <message> ;; <cmd>": the notice, the command if
// there is one, and the close; ok is false for another message.
func notifyReply(req chatRequest, offered map[string]bool) (reply, bool) {
	user := -1
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			user = i
			break
		}
	}
	if user < 0 || !offered["pipa_notify"] {
		return reply{}, false
	}
	rest, ok := strings.CutPrefix(strings.TrimSpace(userText(req.Messages[user].Content)), "notify ")
	if !ok {
		return reply{}, false
	}
	message, cmd, _ := strings.Cut(rest, ";;")
	made := 0
	for _, m := range req.Messages[user+1:] {
		made += len(m.ToolCalls)
	}
	switch {
	case made == 0:
		return reply{tool: "pipa_notify", args: map[string]any{"message": strings.TrimSpace(message)}}, true
	case made == 1 && strings.TrimSpace(cmd) != "" && offered["bash"]:
		return reply{tool: "bash", args: map[string]any{"command": strings.TrimSpace(cmd)}}, true
	}
	return reply{text: "Notified."}, true
}

// jitterReply answers the README scenario; ok is false outside it.
func jitterReply(req chatRequest, offered map[string]bool) (reply, bool) {
	user := -1
	for i := len(req.Messages) - 1; i >= 0; i-- {
		if req.Messages[i].Role == "user" {
			user = i
			break
		}
	}
	if user < 0 || !strings.Contains(strings.ToLower(userText(req.Messages[user].Content)), "jitter to the backoff") {
		return reply{}, false
	}
	made := 0
	for _, m := range req.Messages[user+1:] {
		made += len(m.ToolCalls)
	}
	if made < len(jitterSteps) && offered[jitterSteps[made].tool] {
		return jitterSteps[made], true
	}
	return reply{text: "Done. `Backoff` now waits a random time up to the old delay, still capped at 30s, so clients that failed together spread their retries out. The tests pass."}, true
}

var (
	objectiveRe = regexp.MustCompile(`(?s)<objective>\s*(.*?)\s*</objective>`)
	roundsRe    = regexp.MustCompile(`(\d+) rounds?`)
)

// guidedQuestions are asked, one per reply, before a /guided-goal's goal is set.
var guidedQuestions = []string{
	"What should be **true** when this is done, and which command checks it?",
	"Which files may I change, and after how many attempts should I stop?",
}

const guidedObjective = `## Objective

Make the parser accept **trailing commas** in ` + "`lists`" + ` and maps, without changing what it answers for the input it takes today, in 2 rounds.

## Success criteria

- ` + "`go test ./parser`" + ` exits 0
- The new cases are in ` + "`parser_test.go`" + `

## Verification

1. Run ` + "`go test ./parser`" + `
2. Read its output

## Boundaries

Only files in ` + "`parser/`" + `.

## Stop conditions

Stop after 5 attempts, or when the grammar has to change.`

// guidedReply interviews the user for omp's /guided-goal, then sets the goal.
// ok is false outside an interview.
func guidedReply(req chatRequest, offered map[string]bool) (reply, bool) {
	start := -1
	for i, m := range req.Messages {
		if m.Role != "assistant" && m.Role != "tool" && strings.Contains(contentText(m.Content), "`/guided-goal`: goal mode") {
			start = i
		}
	}
	if start < 0 {
		return reply{}, false
	}
	asked := 0
	for i := start + 1; i < len(req.Messages); i++ {
		m := req.Messages[i]
		for _, c := range m.ToolCalls {
			if c.Function.Name == "goal" {
				// Set: the answer to that call, then what goalReply does with a goal.
				return reply{text: "The objective is set. I start on it now."}, i == len(req.Messages)-2
			}
		}
		if m.Role == "assistant" {
			asked++
		}
	}
	if asked < len(guidedQuestions) {
		return reply{text: guidedQuestions[asked]}, true
	}
	if !offered["goal"] {
		return reply{}, false
	}
	objective := guidedObjective
	if strings.Contains(strings.ToLower(contentText(req.Messages[start].Content)), "slowly") {
		objective = strings.Replace(objective, "in 2 rounds", "slowly in 6 rounds", 1)
	}
	return reply{tool: "goal", args: map[string]any{"op": "create", "objective": objective}}, true
}

// goalReply works on an active goal, once the goal tool is offered. For each
// of omp's hidden continuations it runs a step, a `bash` call echoing it (omp
// stops continuing a goal whose turn made no new tool call), then says the
// step is done; at the Nth ("N rounds" in the objective, else 3) it calls
// `goal({op:"complete"})` instead, and closes with a line once omp took the
// tool away. The budget-limit steer gets a wrap-up line. ok is false outside
// a goal.
func goalReply(req chatRequest, offered map[string]bool) (reply, bool) {
	last := req.Messages[len(req.Messages)-1]
	if last.Role == "tool" && len(req.Messages) > 1 {
		for _, c := range req.Messages[len(req.Messages)-2].ToolCalls {
			if c.Function.Name == "goal" {
				return reply{text: "The goal is complete."}, true
			}
		}
	}
	if !offered["goal"] {
		return reply{}, false
	}
	if last.Role == "user" && strings.Contains(contentText(last.Content), "Active goal token budget reached.") {
		return reply{text: "The token budget ran out: I stop here, with the next step still open."}, true
	}
	// The continuation this turn answers, and how many of this objective's
	// came before it (a session may hold earlier goals).
	turn := -1
	for i, m := range req.Messages {
		if m.Role == "user" && strings.Contains(contentText(m.Content), "Continue active goal.") {
			turn = i
		}
	}
	if turn < 0 {
		return reply{}, false
	}
	objectiveOf := func(m chatMessage) string {
		if m := objectiveRe.FindStringSubmatch(contentText(m.Content)); m != nil {
			return m[1]
		}
		return ""
	}
	objective := objectiveOf(req.Messages[turn])
	step := 0
	for _, m := range req.Messages[:turn+1] {
		if m.Role == "user" && strings.Contains(contentText(m.Content), "Continue active goal.") && objectiveOf(m) == objective {
			step++
		}
	}
	rounds := 3
	if m := roundsRe.FindStringSubmatch(objective); m != nil {
		fmt.Sscan(m[1], &rounds)
	}
	slow := strings.Contains(strings.ToLower(objective), "slowly")
	if last.Role == "tool" {
		return reply{text: fmt.Sprintf("Step %d of %d done.", step, rounds), slow: slow}, true
	}
	if last.Role != "user" || turn != len(req.Messages)-1 {
		return reply{}, false
	}
	if step >= rounds {
		return reply{tool: "goal", slow: slow, args: map[string]any{"op": "complete"}}, true
	}
	return reply{tool: "bash", slow: slow, args: map[string]any{"command": fmt.Sprintf("echo step %d of %d", step, rounds)}}, true
}

// summaryRequest tells omp's compaction and handoff requests: their last
// message asks for a summary in a format with a "## Goal" section. (After a
// compaction, earlier messages carry such a summary too.)
func summaryRequest(req chatRequest) bool {
	last := req.Messages[len(req.Messages)-1]
	return last.Role == "user" && strings.Contains(contentText(last.Content), "\n## Goal")
}

// summaryAnswer is a short summary in omp's format, so a compaction frees
// context and a handoff is a valid document.
const summaryAnswer = "## Goal\nTry pipa with the fake model.\n\n" +
	"## Progress\n### Done\n- [x] Read the files and ran the commands asked for.\n\n" +
	"## Next Steps\n1. Wait for the next request."

var adviseRe = regexp.MustCompile(`(?i)\badvise (nit|concern|blocker)\b([^\n]*)`)

// advisorReply is the advisor's side: a note, as an `advise` call, for the
// last "advise <severity> <text>" in what it was shown (the conversation is
// in its messages, the newest part last). ok is false for other requests, an
// advisor's too when it has nothing to say.
func advisorReply(req chatRequest, offered map[string]bool) (reply, bool) {
	last := req.Messages[len(req.Messages)-1]
	if !offered["advise"] || last.Role != "user" {
		return reply{}, false
	}
	var seen []string
	for _, m := range req.Messages {
		if m.Role == "user" {
			seen = append(seen, contentText(m.Content))
		}
	}
	all := adviseRe.FindAllStringSubmatch(strings.Join(seen, "\n"), -1)
	if len(all) == 0 {
		return reply{}, false
	}
	m := all[len(all)-1]
	return reply{tool: "advise", args: map[string]any{
		"severity": strings.ToLower(m[1]),
		"note":     "Fake advisor, " + strings.ToLower(m[1]) + ": " + strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(m[2]), ":")),
	}}, true
}

var btwRe = regexp.MustCompile(`(?s)<btw>.*\nQuestion:\n(.*?)\n</btw>`)

// btwReply answers omp's /btw side questions: the question back, and an
// <inject> block with a prompt for the main conversation when omp's prompt
// tells of one and the question asks for it with "steer". "slowly" in the
// question streams it slowly, to cancel it. ok is false for other requests.
func btwReply(req chatRequest) (reply, bool) {
	last := req.Messages[len(req.Messages)-1]
	text := contentText(last.Content)
	m := btwRe.FindStringSubmatch(text)
	if last.Role != "user" || m == nil {
		return reply{}, false
	}
	question := strings.TrimSpace(m[1])
	turns := 0
	for _, msg := range req.Messages {
		if msg.Role == "user" && strings.Contains(contentText(msg.Content), "<btw>") {
			turns++
		}
	}
	answer := fmt.Sprintf("On the side (question %d of this topic): **%s**. The main reply is not affected.", turns, question)
	lower := strings.ToLower(question)
	if strings.Contains(text, "<inject>") && strings.Contains(lower, "steer") {
		answer += "\n\n<inject>Pause what you are doing and answer this first: " + question + "</inject>"
	}
	return reply{text: answer, slow: strings.Contains(lower, "slowly")}, true
}

func script(req chatRequest) reply {
	offered := map[string]bool{}
	for _, t := range req.Tools {
		offered[t.Function.Name] = true
	}
	if len(req.Messages) == 0 {
		return reply{text: "pong"}
	}
	last := req.Messages[len(req.Messages)-1]
	if summaryRequest(req) {
		return reply{text: summaryAnswer}
	}
	if rep, ok := btwReply(req); ok {
		return rep
	}
	if rep, ok := advisorReply(req, offered); ok {
		return rep
	}
	if rep, ok := runsReply(req, offered); ok {
		return rep
	}
	if rep, ok := notifyReply(req, offered); ok {
		return rep
	}
	if rep, ok := jitterReply(req, offered); ok {
		return rep
	}
	if rep, ok := proposeReply(req, offered); ok {
		return rep
	}
	if rep, ok := planReply(req, offered); ok {
		return rep
	}
	if rep, ok := guidedReply(req, offered); ok {
		return rep
	}
	if rep, ok := goalReply(req, offered); ok {
		return rep
	}
	text := contentText(last.Content)
	if last.Role == "tool" {
		snippet := strings.TrimSpace(text)
		if len(snippet) > 200 {
			snippet = snippet[:200] + "…"
		}
		return reply{text: "Done. The tool replied:\n\n```\n" + snippet + "\n```"}
	}
	if last.Role != "user" {
		return reply{text: "pong"}
	}
	text = userText(last.Content)
	// A subagent gets its task under omp's assignment header: the task is the prompt.
	if task, ok := strings.CutPrefix(text, "Complete assignment thoroughly:\n\n"); ok {
		text = strings.TrimSpace(task)
	}
	lower := strings.ToLower(text)
	switch {
	case (strings.Contains(lower, "subagents") || strings.Contains(lower, "parallel")) && offered["task"]:
		rep := reply{tool: "task", args: map[string]any{
			"context": "Sample project for testing the GUI.",
			"tasks": []map[string]any{
				{"name": "MapRoutes", "task": "List the project's HTTP routes.", "solutionSpace": "Read the code only."},
				{"name": "ReviewTests", "task": "Review the test coverage.", "solutionSpace": "Read the code only."},
			},
		}}
		if m := subRunRe.FindStringSubmatch(text); m != nil {
			// One subagent that runs the command, which asks for approval in always-ask.
			// Named so no fixture holds a word that is also a likely user or host name (CI runs as "runner").
			rep.args["tasks"] = []map[string]any{{"name": "ShellStep", "task": "run " + m[1], "solutionSpace": "Run it."}}
		}
		if strings.Contains(lower, "slowly") {
			for _, t := range rep.args["tasks"].([]map[string]any) {
				t["task"] = t["task"].(string) + " (slowly)"
			}
		}
		return rep
	case strings.HasPrefix(text, "together ") && offered["bash"]:
		rep := reply{tool: "bash"}
		for i, cmd := range strings.Split(strings.TrimPrefix(text, "together "), ";;") {
			args := map[string]any{"command": strings.TrimSpace(cmd)}
			if i == 0 {
				rep.args = args
			} else {
				rep.more = append(rep.more, args)
			}
		}
		return rep
	case runRe.MatchString(text) && offered["bash"]:
		return reply{tool: "bash", args: map[string]any{"command": runRe.FindStringSubmatch(text)[1]}}
	case writeRe.MatchString(text) && offered["write"]:
		content := "package main\n\nfunc hello() string {\n\treturn \"hello\"\n}\n"
		if strings.Contains(lower, "long") {
			var b strings.Builder
			for i := 1; i <= 120; i++ {
				fmt.Fprintf(&b, "// line %d of a long file that needs a scroll to read in the approval preview\n", i)
			}
			content = b.String()
		}
		return reply{tool: "write", slow: strings.Contains(lower, "slowly"), args: map[string]any{
			"path":    writeRe.FindStringSubmatch(text)[1],
			"content": content,
		}}
	case editRe.MatchString(text) && offered["edit"]:
		path := editRe.FindStringSubmatch(text)[1]
		return reply{tool: "edit", slow: strings.Contains(lower, "slowly"), args: map[string]any{
			"input": "@@:open " + path + "\n@@:find\n\treturn \"hello\"\n@@:rep\n\treturn \"hello, world\"\n",
		}}
	case evalRe.MatchString(text) && offered["eval"]:
		m := evalRe.FindStringSubmatch(text)
		return reply{tool: "eval", args: map[string]any{"language": m[1], "code": m[2], "title": "Run a snippet"}}
	case scheduleRe.MatchString(text) && offered["pipa_schedule"]:
		var args map[string]any
		if err := json.Unmarshal([]byte(scheduleRe.FindStringSubmatch(text)[1]), &args); err != nil {
			return reply{text: err.Error()}
		}
		return reply{tool: "pipa_schedule", args: args}
	case suggestRe.MatchString(text) && offered["pipa_suggest_conversation"]:
		m := suggestRe.FindStringSubmatch(text)
		return reply{tool: "pipa_suggest_conversation", args: map[string]any{"title": m[1], "prompt": m[2]}}
	case grepRe.MatchString(text) && offered[grepRe.FindStringSubmatch(text)[1]]:
		m := grepRe.FindStringSubmatch(text)
		return reply{tool: m[1], args: map[string]any{"pattern": m[2]}}
	case readRe.MatchString(text) && offered["read"]:
		return reply{tool: "read", args: map[string]any{"path": readRe.FindStringSubmatch(text)[1]}}
	case strings.HasPrefix(lower, "ask form") && offered["ask"]:
		return reply{tool: "ask", args: map[string]any{"html": askForm}}
	case strings.HasPrefix(lower, "ask") && offered["ask"]:
		return reply{tool: "ask", args: map[string]any{"questions": []map[string]any{{
			"id": "db", "question": "Which database should we use?",
			"options": []map[string]any{{"label": "Postgres"}, {"label": "SQLite"}}, "recommended": 1,
		}}}}
	}
	if n := imageCount(last.Content); n > 0 {
		return reply{text: strings.TrimSpace(fmt.Sprintf("I got %d image(s). %s", n, text))}
	}
	if strings.Contains(lower, "diagram") {
		return reply{text: diagramAnswer}
	}
	if strings.Contains(lower, "blocks") {
		return reply{text: blocksAnswer, slow: strings.Contains(lower, "slowly")}
	}
	rep := reply{text: markdownAnswer, slow: strings.Contains(lower, "slowly")}
	if strings.Contains(lower, "think") {
		rep.reasoning = "The user wants a plan. I should look at the entry point first, then suggest splitting the layers."
	}
	return rep
}

// imageCount counts the image parts of an OpenAI-style message.
func imageCount(raw json.RawMessage) int {
	var parts []struct {
		Type string `json:"type"`
	}
	_ = json.Unmarshal(raw, &parts)
	n := 0
	for _, p := range parts {
		if p.Type == "image_url" {
			n++
		}
	}
	return n
}

func chunkText(s string) []string {
	var out []string
	words := strings.SplitAfter(s, " ")
	for i := 0; i < len(words); i += 2 {
		end := min(i+2, len(words))
		out = append(out, strings.Join(words[i:end], ""))
	}
	return out
}

// usageFor reports the request's size as its prompt tokens, about four bytes
// a token, so omp's context meter moves with the conversation and shrinks
// when it is compacted.
func usageFor(req chatRequest) map[string]int {
	b, _ := json.Marshal(req.Messages)
	prompt := 1000 + len(b)/4
	return map[string]int{"prompt_tokens": prompt, "completion_tokens": 85, "total_tokens": prompt + 85}
}

func base() map[string]any {
	return map[string]any{"id": "chatcmpl-fake", "object": "chat.completion.chunk", "created": 0, "model": "fake-model"}
}

func chunk(delta map[string]any, finish any) map[string]any {
	c := base()
	c["choices"] = []any{map[string]any{"index": 0, "delta": delta, "finish_reason": finish}}
	return c
}

func serve(w http.ResponseWriter, r *http.Request) {
	if strings.HasSuffix(r.URL.Path, "/models") {
		_ = json.NewEncoder(w).Encode(map[string]any{"object": "list", "data": []any{map[string]any{"id": "fake-model", "object": "model"}}})
		return
	}
	if !strings.HasSuffix(r.URL.Path, "/chat/completions") {
		http.NotFound(w, r)
		return
	}
	var req chatRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	rep := script(req)
	usage := usageFor(req)
	if !req.Stream {
		msg := map[string]any{"role": "assistant", "content": rep.text}
		finish := "stop"
		if rep.tool != "" {
			args, _ := json.Marshal(rep.args)
			msg = map[string]any{"role": "assistant", "content": nil, "tool_calls": []any{map[string]any{
				"id": "call_" + rep.tool, "type": "function", "function": map[string]any{"name": rep.tool, "arguments": string(args)}}}}
			finish = "tool_calls"
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"id": "chatcmpl-fake", "object": "chat.completion", "model": "fake-model",
			"choices": []any{map[string]any{"index": 0, "message": msg, "finish_reason": finish}}, "usage": usage})
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	flusher, _ := w.(http.Flusher)
	send := func(v any) {
		b, _ := json.Marshal(v)
		fmt.Fprintf(w, "data: %s\n\n", b)
		if flusher != nil {
			flusher.Flush()
		}
	}
	if rep.tool != "" {
		for _, part := range chunkText(rep.reasoning) {
			send(chunk(map[string]any{"role": "assistant", "reasoning_content": part}, nil))
			time.Sleep(*delay)
		}
		lead := rep.text
		if lead == "" {
			lead = "I'll use the `" + rep.tool + "` tool."
		}
		send(chunk(map[string]any{"role": "assistant", "content": lead}, nil))
		args, _ := json.Marshal(rep.args)
		// Slowly, the arguments come in pieces, as a model writes them.
		pieces := []string{string(args)}
		if rep.slow {
			pieces = nil
			for s := string(args); s != ""; {
				n := min(8, len(s))
				pieces, s = append(pieces, s[:n]), s[n:]
			}
		}
		for i, piece := range pieces {
			call := map[string]any{"index": 0, "function": map[string]any{"arguments": piece}}
			if i == 0 {
				call["id"] = fmt.Sprintf("call_%s_%d", rep.tool, time.Now().UnixNano())
				call["type"] = "function"
				call["function"].(map[string]any)["name"] = rep.tool
			}
			send(chunk(map[string]any{"tool_calls": []any{call}}, nil))
			if rep.slow {
				time.Sleep(250 * time.Millisecond)
			}
		}
		for i, more := range rep.more {
			args, _ := json.Marshal(more)
			send(chunk(map[string]any{"tool_calls": []any{map[string]any{
				"index": i + 1, "id": fmt.Sprintf("call_%s_%d", rep.tool, time.Now().UnixNano()), "type": "function",
				"function": map[string]any{"name": rep.tool, "arguments": string(args)}}}}, nil))
		}
		send(chunk(map[string]any{}, "tool_calls"))
	} else {
		if rep.reasoning != "" {
			for _, part := range chunkText(rep.reasoning) {
				send(chunk(map[string]any{"role": "assistant", "reasoning_content": part}, nil))
				time.Sleep(*delay)
			}
		}
		for i, part := range chunkText(rep.text) {
			d := map[string]any{"content": part}
			if i == 0 {
				d["role"] = "assistant"
			}
			send(chunk(d, nil))
			if rep.slow {
				time.Sleep(400 * time.Millisecond)
			} else {
				time.Sleep(*delay)
			}
		}
		send(chunk(map[string]any{}, "stop"))
	}
	u := base()
	u["choices"] = []any{}
	u["usage"] = usage
	send(u)
	fmt.Fprint(w, "data: [DONE]\n\n")
}

func main() {
	agentDir := flag.String("agent-dir", "", "omp agent dir (PI_CODING_AGENT_DIR) to write models.yml into")
	addr := flag.String("addr", "127.0.0.1:0", "listen address")
	flag.Parse()
	ln, err := net.Listen("tcp", *addr)
	if err != nil {
		log.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	if *agentDir != "" {
		model := "      - id: %s\n        name: %s\n        reasoning: %t\n        input: [%s]\n        contextWindow: 200000\n        maxTokens: 8192\n"
		yml := fmt.Sprintf("providers:\n  fake:\n    baseUrl: http://127.0.0.1:%d/v1\n    auth: none\n    api: openai-completions\n    models:\n", port) +
			fmt.Sprintf(model, "fake-model", "Fake Model", false, "text, image") +
			fmt.Sprintf(model, "fake-text-model", "Fake Text Model", false, "text") +
			// An id with "-thinking" would be read as a thinking variant of another model.
			fmt.Sprintf(model, "fake-deep-model", "Fake Deep Model", true, "text")
		if err := os.MkdirAll(*agentDir, 0o755); err != nil {
			log.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(*agentDir, "models.yml"), []byte(yml), 0o644); err != nil {
			log.Fatal(err)
		}
	}
	fmt.Printf("READY %d\n", port)
	log.Fatal(http.Serve(ln, http.HandlerFunc(serve)))
}
