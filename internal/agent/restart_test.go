package agent

import (
	"bufio"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/felipebz/pipa/internal/askpass"
)

// TestMain turns the test binary into a fake omp when PIPA_FAKE_OMP is set,
// so the restart tests run real processes on every OS.
func TestMain(m *testing.M) {
	if askpass.Asking() {
		os.Exit(askpass.Main(os.Args[1:]))
	}
	if plan := os.Getenv("PIPA_FAKE_OMP"); plan != "" {
		os.Exit(fakeOmp(plan, os.Getenv("PIPA_FAKE_OMP_DIR")))
	}
	// The fakes are this binary: with coverage on, each would warn on stderr
	// that it has no folder to write its own to.
	if testing.CoverMode() != "" {
		dir, err := os.MkdirTemp("", "pipa-cover")
		if err != nil {
			panic(err)
		}
		os.Setenv("GOCOVERDIR", dir)
		code := m.Run()
		os.RemoveAll(dir)
		os.Exit(code)
	}
	os.Exit(m.Run())
}

// fakeOmp speaks enough of the RPC protocol for a tab. Launch n (counted by
// the launch-n files it leaves in dir, holding its PID) behaves as the nth
// comma-separated mode of plan, the last one repeating:
//   - ok: serves until stdin closes
//   - dead: exits with status 2 before ready
//   - slow: never gets ready
//   - crashsoon: exits with status 4 right after answering get_state
//   - unread: on "crash", logs that its output was not read and exits with
//     status 1, as omp does when too much of it waits
//   - plandies: exits with status 5 when told /plan on
//   - noplan: refuses /plan on
//   - noplanagain: refuses /plan on once it was on
//   - forkbusy: refuses to fork
//   - forkdies: exits with status 6 once it wrote the copy of a fork
//   - backdies: exits with status 7 when told /plan on in a session it switched to
//   - noswitch: fails to switch sessions
//   - nomodel: exits with status 1 once it renamed a session
//   - asleep: serves as ok, with a conversation to sleep on: get_state has a
//     message, and what the file "state" holds of fields; it offers the / commands
//     of "commands", and /jobs says what "jobs" holds
//   - noconfig: exits with status 2 before ready when given --config, as
//     an omp without overlays would; serves otherwise
//
// With PIPA_LIST it lists what the file PIPA_FAKE_LIST holds as list.ts does
// (ends with status 9 without one, and with 1 after it with PIPA_FAKE_NO_MODEL), and "session lease" tells of the ids in the
// file "held", as get_session_lease does, which it does not know without that file.
// It goes on in the session the file "went-on-in" names instead of the one asked for. --fork opens a copy of the session.
//
// Once its input closes it exits at once; with PIPA_FAKE_LAST_ENTRY it takes a
// moment and writes a last entry to the session first, as omp does, and with
// PIPA_FAKE_LINGERS it does not exit.
//
// In every serving mode the "crash" command exits with status 3, and "ping"
// sends a notice frame before its response, "emit" the frame of its message. get_state reports the session
// --resume or switch_session opened, else PIPA_FAKE_SESSION. As omp does,
// switching a running process to a session whose goal is active goes on
// with it: the fake writes goal-turn-n. set_session_name writes the name to
// name-n. /plan on and /plan off work as omp's do, in the session's file too if
// there is one, and plan mode is off in each new process and session opened,
// recorded in a session left in it; fork copies the session's file, to
// "-copy"; navigate_tree writes the entry to navigate-n; the prompts it gets are added to prompts-n, and while
// the file hold-plan is there /plan on waits. /move <dir> moves the session's
// file there and says so, with a session-move if it is not in dir already, or refuses with PIPA_FAKE_NO_MOVE. The folder it starts in goes to cwd-n. With PIPA_RENAME it does as
// rename.ts, into the file renamed, and with PIPA_FAMILY as family.ts, saying PIPA_FAKE_FAMILY, and with PIPA_AGENTS as agents.ts, saying PIPA_FAKE_AGENTS; PIPA_FAKE_OWNED says another omp has it.
//
// As omp config, it keeps tools.approvalMode per profile (OMP_PROFILE) in
// config-<profile>.yml and logs each run to config-calls; see fakeConfig.
// As omp --version and omp update, see fakeUpdate.
func fakeOmp(plan, dir string) int {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "config":
			return fakeConfig(dir, os.Args[2:])
		case "--version", "update":
			return fakeUpdate(dir, os.Args[1:])
		case "login":
			return fakeLogin(dir)
		case "models":
			return fakeModels(os.Args[2:])
		case "plugin":
			return fakePlugins(os.Args[2:])
		case "--export":
			return fakeExport(dir, os.Args[2:])
		case "session":
			b, _ := os.ReadFile(filepath.Join(dir, "held"))
			fmt.Printf(`{"held":[%s],"unknown":[]}`+"\n", b)
			return 0
		}
	}
	if ask := os.Getenv("PIPA_LIST"); ask != "" {
		_ = os.WriteFile(filepath.Join(dir, "list-args"), []byte(fmt.Sprintf("%q %q", os.Getenv("OMP_PROFILE"), os.Args[1:])), 0o644)
		b, err := os.ReadFile(os.Getenv("PIPA_FAKE_LIST"))
		if err != nil {
			fmt.Fprintln(os.Stderr, "fake omp: `no` \"$such\"\nmodule")
			return 9
		}
		if string(b) == "silent" {
			return 0
		}
		var r struct{ Mark string }
		_ = json.Unmarshal([]byte(ask), &r)
		fmt.Printf("an omp talks\n%s list %s\n", r.Mark, b)
		if os.Getenv("PIPA_FAKE_NO_MODEL") != "" {
			fmt.Fprintln(os.Stderr, "No models available.")
			return 1
		}
		return 0
	}
	if ask := os.Getenv("PIPA_FAMILY"); ask != "" {
		if plan == "dead" {
			return 2
		}
		var r struct{ Mark, Cwd string }
		_ = json.Unmarshal([]byte(ask), &r)
		cwd, _ := os.Getwd()
		_ = os.WriteFile(filepath.Join(dir, "family"), []byte(fmt.Sprintf("%s %s %v", os.Getenv("OMP_PROFILE"), r.Cwd, cwd == r.Cwd)), 0o644)
		fmt.Printf("{\"type\":\"ready\"}\n\n%s %s\n", r.Mark, os.Getenv("PIPA_FAKE_FAMILY"))
		if plan == "nomodel" {
			return 1
		}
		return 0
	}
	if mark := os.Getenv("PIPA_AGENTS"); mark != "" {
		if plan == "dead" {
			fmt.Fprintln(os.Stderr, "fake omp: cannot start")
			return 2
		}
		cwd, _ := os.Getwd()
		_ = os.WriteFile(filepath.Join(dir, "agents"), []byte(os.Getenv("OMP_PROFILE")+" "+cwd), 0o644)
		fmt.Printf("{\"type\":\"ready\"}\n\n%s %s\n", mark, os.Getenv("PIPA_FAKE_AGENTS"))
		if plan == "nomodel" {
			return 1
		}
		return 0
	}
	if ask := os.Getenv("PIPA_RENAME"); ask != "" {
		if plan == "dead" {
			fmt.Fprintln(os.Stderr, "fake omp: cannot start")
			return 2
		}
		var r struct{ Mark, File, Title, Cwd string }
		_ = json.Unmarshal([]byte(ask), &r)
		_ = os.WriteFile(filepath.Join(dir, "renamed"), []byte(fmt.Sprintf("%s %s %s %s", os.Getenv("OMP_PROFILE"), r.File, r.Title, r.Cwd)), 0o644)
		name := strconv.Quote(r.Title)
		if os.Getenv("PIPA_FAKE_OWNED") != "" {
			name = "null"
		}
		fmt.Printf("{\"type\":\"ready\"}\n\n%s {\"name\":%s}\n{}\n", r.Mark, name)
		if plan == "nomodel" {
			fmt.Fprintln(os.Stderr, "fake omp: no model")
			return 1
		}
		return 0
	}
	modes := strings.Split(plan, ",")
	previous, _ := filepath.Glob(filepath.Join(dir, "launch-*"))
	n := len(previous) + 1
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("launch-%d", n)), []byte(strconv.Itoa(os.Getpid())), 0o644)
	profile, set := os.LookupEnv("OMP_PROFILE")
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("profile-%d", n)), []byte(fmt.Sprintf("%v %q %q", set, profile, os.Args[1:])), 0o644)
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("title-env-%d", n)), []byte(os.Getenv("PI_RPC_EMIT_TITLE")), 0o644)
	cwd, _ := os.Getwd()
	_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("cwd-%d", n)), []byte(cwd), 0o644)
	mode := modes[min(n, len(modes))-1]
	switch mode {
	case "dead":
		fmt.Fprintln(os.Stderr, cmp.Or(os.Getenv("PIPA_FAKE_LAST_WORDS"), "fake omp: cannot start"))
		return 2
	case "slow":
		time.Sleep(time.Minute)
		return 0
	case "noconfig":
		if slices.Contains(os.Args[1:], "--config") {
			fmt.Fprintln(os.Stderr, "fake omp: unknown option --config")
			return 2
		}
	}
	if os.Getenv("PIPA_FAKE_LAST_ENTRY") != "" {
		signal.Ignore(syscall.SIGTERM)
	}
	send := func(line string) { _, _ = os.Stdout.WriteString(line + "\n") }
	send(`{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}`)
	in := bufio.NewScanner(os.Stdin)
	in.Buffer(make([]byte, 64<<10), 1<<20)
	session, name := os.Getenv("PIPA_FAKE_SESSION"), ""
	if i := slices.Index(os.Args, "--resume"); i > 0 && i+1 < len(os.Args) {
		session = os.Args[i+1]
	}
	if i := slices.Index(os.Args, "--fork"); i > 0 && i+1 < len(os.Args) {
		b, _ := os.ReadFile(os.Args[i+1])
		session = strings.TrimSuffix(os.Args[i+1], ".jsonl") + "-copy.jsonl"
		_ = os.WriteFile(session, b, 0o644)
	}
	if b, err := os.ReadFile(filepath.Join(dir, "went-on-in")); err == nil {
		session = string(b)
	}
	leaf, written := lastEntry(session), 0
	write := func(rest string) {
		if f, err := os.OpenFile(session, os.O_APPEND|os.O_WRONLY, 0); err == nil {
			written++
			id := fmt.Sprintf("m%d-%d", n, written)
			fmt.Fprintf(f, `{"type":%s,"id":%q,"parentId":%q}`+"\n", rest, id, leaf)
			leaf = id
			f.Close()
		}
	}
	record := func(mode string) { write(fmt.Sprintf(`"mode_change","mode":%q`, mode)) }
	if lastMode(session) == "plan" {
		record("none")
	}
	logins := fakeLogins{dir: dir, profile: profile}
	planning, planned, switched := false, false, false
	move := func(file string) {
		session, planning, leaf = file, false, lastEntry(file)
		if lastMode(session) == "plan" {
			record("none")
		}
		write(`"custom","customType":"session_activation"`)
	}
	for in.Scan() {
		var cmd struct {
			ID           string `json:"id"`
			Type         string `json:"type"`
			SessionPath  string `json:"sessionPath"`
			EntryID      string `json:"entryId"`
			Since        string `json:"since"`
			Name         string `json:"name"`
			Message      string `json:"message"`
			ProviderID   string `json:"providerId"`
			CredentialID int64  `json:"credentialId"`
			Value        string `json:"value"`
			Cancelled    bool   `json:"cancelled"`
		}
		if json.Unmarshal(in.Bytes(), &cmd) != nil {
			continue
		}
		if cmd.Type == "extension_ui_response" {
			logins.answer(send, cmd.ID, cmd.Value, cmd.Cancelled)
			continue
		}
		if cmd.Type == "host_tool_result" {
			_ = os.WriteFile(filepath.Join(dir, "tool-result-"+cmd.ID), in.Bytes(), 0o644)
			continue
		}
		if cmd.Type == "set_host_tools" && mode == "mutetools" {
			continue
		}
		if cmd.Type == "login" {
			logins.start(send, cmd.ID, cmd.ProviderID)
			continue
		}
		data := "{}"
		if cmd.Type == "fork" && mode == "forkbusy" || cmd.Type == "switch_session" && mode == "noswitch" || cmd.Type == "set_host_tools" && mode == "notools" {
			send(fmt.Sprintf(`{"type":"response","id":%q,"command":%q,"success":false,"error":"refused"}`, cmd.ID, cmd.Type))
			continue
		}
		switch cmd.Type {
		case "fork":
			b, _ := os.ReadFile(session)
			file := strings.TrimSuffix(session, ".jsonl") + "-copy.jsonl"
			_ = os.WriteFile(file, b, 0o644)
			move(file)
			if mode == "forkdies" {
				return 6
			}
		case "navigate_tree":
			_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("navigate-%d", n)), []byte(cmd.EntryID), 0o644)
			leaf = cmd.EntryID
		case "get_entries":
			b, _ := os.ReadFile(session)
			_, after, _ := strings.Cut(string(b), fmt.Sprintf(`"id":%q`, cmd.Since))
			_, after, _ = strings.Cut(after, "\n")
			data = fmt.Sprintf(`{"entries":[%s],"leafId":%q}`, strings.ReplaceAll(strings.TrimSpace(after), "\n", ","), leaf)
		case "get_login_providers", "get_logout_accounts", "logout":
			var err string
			data, err = logins.command(cmd.Type, cmd.ProviderID, cmd.CredentialID)
			if err != "" {
				send(fmt.Sprintf(`{"type":"response","id":%q,"command":%q,"success":false,"error":%q}`, cmd.ID, cmd.Type, err))
				continue
			}
		case "crash":
			if mode == "unread" {
				logs := filepath.Join(ompRoot(), "logs")
				_ = os.MkdirAll(logs, 0o755)
				_ = os.WriteFile(filepath.Join(logs, fmt.Sprintf("omp.2026-01-01.%d.log", os.Getpid())), []byte(`{"level":"info","message":"other"}`+"\n"+
					`{"level":"error","message":"RPC output delivery failed","error":"Error: RPC output spool limit of 134217728 undelivered bytes exceeded"}`+"\n"+
					`{"level":"info","message":"bye"}`+"\n"), 0o644)
				return 1
			}
			fmt.Fprintln(os.Stderr, "fake omp: boom")
			return 3
		case "prompt":
			log, _ := os.OpenFile(filepath.Join(dir, fmt.Sprintf("prompts-%d", n)), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
			fmt.Fprintln(log, cmd.Message)
			log.Close()
			said := ""
			switch {
			case cmd.Message == "/plan on" && mode == "plandies":
				return 5
			case cmd.Message == "/plan on" && mode == "backdies" && switched:
				return 7
			case cmd.Message == "/plan on" && (mode == "noplan" || mode == "noplanagain" && planned):
				said = "Plan mode is disabled."
			case cmd.Message == "/plan on":
				for _, err := os.Stat(filepath.Join(dir, "hold-plan")); err == nil; _, err = os.Stat(filepath.Join(dir, "hold-plan")) {
					time.Sleep(5 * time.Millisecond)
				}
				planning, planned, said = true, true, "Plan mode on."
				record("plan")
			case cmd.Message == "/plan off":
				planning, said = false, "Plan mode off."
				record("none")
			case strings.HasPrefix(cmd.Message, "/move "):
				// As omp does: the file goes first, then the message says so.
				from, _ := os.Getwd()
				to := strings.TrimPrefix(cmd.Message, "/move ")
				if why := os.Getenv("PIPA_FAKE_NO_MOVE"); why != "" {
					said = why
					break
				}
				file := filepath.Join(to, filepath.Base(session))
				_ = os.Rename(session, file)
				session, said = file, "Moved to "+to+"."
				if from == to {
					break
				}
				send(fmt.Sprintf(`{"type":"message_start","message":{"role":"custom","customType":"session-move","content":"moved","display":true,"timestamp":1,"details":{"fromCwd":%q,"cwd":%q}}}`, from, to))
			case strings.HasPrefix(cmd.Message, "/plan "):
				planning = true
				record("plan")
			}
			if b, _ := os.ReadFile(filepath.Join(dir, "jobs")); cmd.Message == "/jobs" {
				said = string(b)
			}
			if said != "" {
				send(`{"type":"notice","level":"info","message":"before it"}`)
				send(fmt.Sprintf(`{"type":"command_output","text":%q}`, said))
				data = `{"agentInvoked":false}`
			}
		case "emit":
			send(cmd.Message)
		case "get_available_commands":
			b, _ := os.ReadFile(filepath.Join(dir, "commands"))
			data = `{"commands":[` + string(b) + `]}`
		case "ping":
			send(`{"type":"notice","level":"info","message":"pong"}`)
		case "get_state":
			data = fmt.Sprintf(`{"sessionFile":%[1]q,"sessionId":%[5]q,"sessionName":%[2]q,"model":%[3]s,"planModeEnabled":%[4]t}`, session, name, cmp.Or(os.Getenv("PIPA_FAKE_MODEL"), "null"), planning, filepath.Base(session))
		case "switch_session":
			_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("switch-%d", n)), []byte(cmd.SessionPath), 0o644)
			move(cmd.SessionPath)
			switched = true
			if goalActive(session) {
				_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("goal-turn-%d", n)), nil, 0o644)
			}
		case "get_session_lease":
			b, err := os.ReadFile(filepath.Join(dir, "held"))
			if err != nil {
				send(fmt.Sprintf(`{"type":"response","id":%q,"command":%q,"success":false,"error":"Unknown command"}`, cmd.ID, cmd.Type))
				continue
			}
			data = fmt.Sprintf(`{"held":[%s],"unknown":[]}`, b)
		case "set_event_filter", "set_subagent_subscription", "abort", "set_model", "set_host_tools":
			_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("%s-%d", cmd.Type, n)), in.Bytes(), 0o644)
			if cmd.Type == "set_host_tools" {
				var given struct{ Tools []struct{ Name string } }
				_ = json.Unmarshal(in.Bytes(), &given)
				names := []string{}
				for _, tool := range given.Tools {
					names = append(names, tool.Name)
				}
				b, _ := json.Marshal(map[string]any{"toolNames": names})
				data = string(b)
			}
		case "set_session_name":
			name = strings.TrimSpace(cmd.Name)
			_ = os.WriteFile(filepath.Join(dir, fmt.Sprintf("name-%d", n)), []byte(name), 0o644)
		}
		if count := os.Getenv("PIPA_FAKE_MESSAGES"); count != "" && cmd.Type == "get_state" {
			data = fmt.Sprintf(`{"sessionFile":%q,"sessionId":%q,"messageCount":%s,"planModeEnabled":%t}`, session, filepath.Base(session), count, planning)
		}
		if cmd.Type == "get_state" && mode == "asleep" {
			b, _ := os.ReadFile(filepath.Join(dir, "state"))
			data = fmt.Sprintf(`{"sessionFile":%q,"sessionId":%q,"messageCount":1,"planModeEnabled":%t%s}`, session, filepath.Base(session), planning, b)
		}
		send(fmt.Sprintf(`{"type":"response","id":%q,"command":%q,"success":true,"data":%s}`, cmd.ID, cmd.Type, data))
		if mode == "crashsoon" && cmd.Type == "get_state" {
			fmt.Fprintln(os.Stderr, "fake omp: crashed again")
			return 4
		}
	}
	switch {
	case os.Getenv("PIPA_FAKE_LINGERS") != "":
		time.Sleep(time.Minute)
	case os.Getenv("PIPA_FAKE_LAST_ENTRY") != "":
		time.Sleep(stopGrace / 5)
		write(`"custom","customType":"session_exit"`)
	}
	return 0
}

// lastEntry is the id of the last entry in a session file, "" without one.
func lastEntry(file string) string {
	b, _ := os.ReadFile(file)
	lines := strings.Split(strings.TrimSpace(string(b)), "\n")
	var e struct{ ID string }
	_ = json.Unmarshal([]byte(lines[len(lines)-1]), &e)
	return e.ID
}

// fakeLogins is the fake omp's login commands. Each profile's credentials
// live in accounts-<profile>.json in the fake's dir, shared by its processes
// as omp's credential store is. The providers:
//   - alpha: opens a URL, reports progress, asks for the code and logs in
//     when it is "code-123"
//   - beta: asks for secret input first, which RPC refuses
//   - gamma: not available
//
// With PIPA_FAKE_ALPHA_KEY set, an environment variable keeps alpha logged in;
// PIPA_FAKE_LOGIN_URL replaces the link alpha's login opens.
type fakeLogins struct {
	dir, profile string
	// pending is the login waiting for its input: the command id and the
	// input request's.
	pending, input string
}

type fakeAccount struct {
	CredentialID int64  `json:"credentialId"`
	Provider     string `json:"provider"`
	Label        string `json:"label"`
	Detail       string `json:"detail"`
	Type         string `json:"type"`
	Active       bool   `json:"active"`
}

func (f *fakeLogins) file() string { return filepath.Join(f.dir, "accounts-"+f.profile+".json") }

func (f *fakeLogins) stored() []fakeAccount {
	var out []fakeAccount
	if b, err := os.ReadFile(f.file()); err == nil {
		_ = json.Unmarshal(b, &out)
	}
	return out
}

func (f *fakeLogins) save(accounts []fakeAccount) {
	b, _ := json.Marshal(accounts)
	_ = os.WriteFile(f.file(), b, 0o644)
}

func (f *fakeLogins) envKey(provider string) bool {
	return provider == "alpha" && os.Getenv("PIPA_FAKE_ALPHA_KEY") != ""
}

func (f *fakeLogins) authenticated(provider string) bool {
	return f.envKey(provider) || slices.ContainsFunc(f.stored(), func(a fakeAccount) bool { return a.Provider == provider })
}

// command answers the commands that respond at once: the data, or an error.
func (f *fakeLogins) command(kind, provider string, credential int64) (string, string) {
	switch kind {
	case "get_login_providers":
		type row struct {
			ID            string `json:"id"`
			Name          string `json:"name"`
			Available     bool   `json:"available"`
			Authenticated bool   `json:"authenticated"`
		}
		rows := []row{{"alpha", "Alpha", true, f.authenticated("alpha")}, {"beta", "Beta", true, f.authenticated("beta")}, {"gamma", "Gamma", false, false}}
		b, _ := json.Marshal(map[string]any{"providers": rows})
		return string(b), ""
	case "get_logout_accounts":
		accounts := slices.DeleteFunc(f.stored(), func(a fakeAccount) bool { return a.Provider != provider })
		b, _ := json.Marshal(map[string]any{"accounts": accounts})
		return string(b), ""
	}
	accounts := f.stored()
	i := slices.IndexFunc(accounts, func(a fakeAccount) bool { return a.Provider == provider && a.CredentialID == credential })
	if i < 0 {
		return "", fmt.Sprintf("Credential %d is not stored for %s", credential, provider)
	}
	accounts = slices.Delete(accounts, i, i+1)
	f.save(accounts)
	result := map[string]any{}
	if slices.ContainsFunc(accounts, func(a fakeAccount) bool { return a.Provider == provider }) {
		result["remainingSource"] = "another stored credential"
	} else if f.envKey(provider) {
		result["remainingSource"] = "ALPHA_API_KEY"
	}
	b, _ := json.Marshal(result)
	return string(b), ""
}

// start begins a login, which answers only once its flow ends.
func (f *fakeLogins) start(send func(string), id, provider string) {
	fail := func(msg string) {
		send(fmt.Sprintf(`{"type":"response","id":%q,"command":"login","success":false,"error":%q}`, id, msg))
	}
	switch provider {
	case "alpha":
		launch := cmp.Or(os.Getenv("PIPA_FAKE_LOGIN_URL"), "http://127.0.0.1:1455/start")
		send(fmt.Sprintf(`{"type":"extension_ui_request","id":"u1","method":"open_url","url":"https://login.example.test/authorize?client=pipa","launchUrl":%q,"instructions":"Sign in, then paste the code shown."}`, launch))
		send(`{"type":"extension_ui_request","id":"u2","method":"notify","message":"Waiting for the browser…","notifyType":"info"}`)
		send(`{"type":"extension_ui_request","id":"u3","method":"input","title":"Paste the authorization code","placeholder":"code"}`)
		f.pending, f.input = id, "u3"
	case "beta":
		fail("Provider 'beta' requires secret input, which is not supported in RPC mode. Use the terminal UI to log in.")
	default:
		fail("Unknown OAuth provider: " + provider)
	}
}

// answer finishes the login waiting for this input.
func (f *fakeLogins) answer(send func(string), id, value string, cancelled bool) {
	if f.pending == "" || id != f.input {
		return
	}
	login := f.pending
	f.pending, f.input = "", ""
	if cancelled || value != "code-123" {
		send(fmt.Sprintf(`{"type":"response","id":%q,"command":"login","success":false,"error":"Invalid authorization code"}`, login))
		return
	}
	accounts := f.stored()
	next := int64(1)
	for _, a := range accounts {
		next = max(next, a.CredentialID+1)
	}
	f.save(append(accounts, fakeAccount{CredentialID: next, Provider: "alpha", Label: fmt.Sprintf("user%d@example.test", next), Detail: "Pro plan", Type: "oauth", Active: true}))
	send(fmt.Sprintf(`{"type":"response","id":%q,"command":"login","success":true,"data":{"providerId":"alpha"}}`, login))
}

// fakeConfig answers omp config get and set for tools.approvalMode, and for
// update.auto, hideThinkingBlock and thinkingTitles (fakeBoolSetting); and config list --json,
// with jevify off and, in the "work" profile, every magic keyword off. The
// mode in PIPA_FAKE_PROJECT_MODE stands for a project config over the
// profile's; PIPA_FAKE_OLD_OMP fails as an omp without the settings would,
// PIPA_FAKE_CRASH as one that dies of an error.
func fakeConfig(dir string, args []string) int {
	if os.Getenv("PIPA_FAKE_CONFIG_UI") != "" {
		return fakeConfigUI(dir, args)
	}
	profile := os.Getenv("OMP_PROFILE")
	cwd, _ := os.Getwd()
	if f, err := os.OpenFile(filepath.Join(dir, "config-calls"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644); err == nil {
		fmt.Fprintf(f, "%q %q %q\n", profile, cwd, args)
		f.Close()
	}
	if os.Getenv("PIPA_FAKE_CRASH") != "" {
		fmt.Fprint(os.Stderr, bunCrash)
		return 1
	}
	key := ""
	if len(args) >= 2 {
		key = args[1]
	}
	if len(args) == 2 && args[0] == "list" && args[1] == "--json" {
		fmt.Printf(`{
  "hideThinkingBlock": {"value": true, "type": "boolean", "description": ""},
  "providers.secret": {"redacted": true, "type": "string", "description": ""},
  "magicKeywords.enabled": {"value": %t, "type": "boolean", "description": ""},
  "magicKeywords.ultrathink": {"value": true, "type": "boolean", "description": ""},
  "magicKeywords.jevify": {"value": false, "type": "boolean", "description": ""}%s
}
`, profile != "work", os.Getenv("PIPA_FAKE_CONFIG"))
		return 0
	}
	if os.Getenv("PIPA_FAKE_OLD_OMP") == "" && slices.Equal(args, []string{"list", "--json", "--scope", "project"}) {
		fakeProjectConfig()
		return 0
	}
	if key == "disabledProviders" {
		fmt.Println("{\n  \"key\": \"disabledProviders\",\n  \"value\": [\"a\", \"ollama\", {\"path\": \"/x\", \"providers\": [\"z\"]}]\n}")
		return 0
	}
	if key == "tools.approval" {
		policies := os.Getenv("PIPA_FAKE_POLICIES")
		if policies == "" {
			policies = "{}"
		}
		fmt.Printf(`{"key":"tools.approval","value":%s,"type":"record"}`+"\n", policies)
		return 0
	}
	if key == "--" && len(args) >= 3 {
		args = append([]string{args[0]}, args[2:]...)
		key = args[1]
	}
	if os.Getenv("PIPA_FAKE_OLD_OMP") == "" && (key == modelRolesKey || key == agentModelsKey) {
		return fakeRecord(dir, profile, key, args)
	}
	if os.Getenv("PIPA_FAKE_OLD_OMP") == "" && (key == "update.auto" || key == hideThinkingKey || key == thinkingTitlesKey) {
		return fakeBoolSetting(dir, profile, key, args)
	}
	if os.Getenv("PIPA_FAKE_OLD_OMP") != "" || key != "tools.approvalMode" {
		fmt.Fprintln(os.Stderr, "Error: Unknown setting: "+key)
		return 1
	}
	return fakeApprovalMode(dir, profile, args)
}

// fakeProjectConfig is the project's own: the models of the kinds of subagent
// in PIPA_FAKE_PROJECT_AGENTS, else those of the roles in PIPA_FAKE_PROJECT_ROLES.
func fakeProjectConfig() {
	if agents := os.Getenv("PIPA_FAKE_PROJECT_AGENTS"); agents != "" {
		fmt.Printf(`{"task.agentModelOverrides": {"value": %s, "type": "record", "description": ""}}`+"\n", agents)
		return
	}
	roles := os.Getenv("PIPA_FAKE_PROJECT_ROLES")
	if roles == "" {
		fmt.Println("{}")
		return
	}
	fmt.Printf(`{"modelRoles": {"value": %s, "type": "record", "description": ""}}`+"\n", roles)
}

// fakeApprovalMode answers config get and set of tools.approvalMode.
func fakeApprovalMode(dir, profile string, args []string) int {
	file := filepath.Join(dir, "config-"+profile+".yml")
	switch args[0] {
	case "get":
		value := "yolo"
		if b, err := os.ReadFile(file); err == nil {
			value = string(b)
		}
		if p := os.Getenv("PIPA_FAKE_PROJECT_MODE"); p != "" {
			value = p
		}
		fmt.Printf(`{"key":"tools.approvalMode","value":%q,"type":"enum"}`+"\n", value)
	case "set":
		if len(args) < 3 || !ValidApprovalMode(args[2]) {
			fmt.Fprintln(os.Stderr, "Error: Invalid value")
			return 1
		}
		_ = os.WriteFile(file, []byte(args[2]), 0o644)
		fmt.Println("✓ Set tools.approvalMode = " + args[2])
	}
	return 0
}

// goalActive reports whether a session's last mode change left a goal
// running, as omp reads it when it opens the session.
func goalActive(file string) bool {
	b, err := os.ReadFile(file)
	if err != nil {
		return false
	}
	active := false
	for line := range strings.SplitSeq(string(b), "\n") {
		var e struct {
			Type string `json:"type"`
			Mode string `json:"mode"`
		}
		if json.Unmarshal([]byte(line), &e) == nil && e.Type == "mode_change" {
			active = e.Mode == "goal"
		}
	}
	return active
}

type event struct {
	kind       string // restarting, restarted, closed, moved, session-moved, slept, woke
	attempt    int
	max        int
	reason     string
	state      string
	changed    bool
	newSession bool
	planLost   string
	moveLost   string
}

// testSink collects what a tab reports.
type testSink struct {
	events chan event
	frames chan string
}

func newTestSink() *testSink {
	return &testSink{events: make(chan event, 32), frames: make(chan string, 256)}
}

func (s *testSink) Frames(_ string, frames []json.RawMessage) {
	for _, f := range frames {
		s.frames <- string(f)
	}
}

func (s *testSink) Restarting(_ string, attempt, max int, reason string) {
	s.events <- event{kind: "restarting", attempt: attempt, max: max, reason: reason}
}

func (s *testSink) Restarted(_ string, state json.RawMessage, newSession bool, planLost, moveLost string) {
	s.events <- event{kind: "restarted", state: string(state), newSession: newSession, planLost: planLost, moveLost: moveLost}
}

func (s *testSink) Slept(string) { s.events <- event{kind: "slept"} }

func (s *testSink) Woke(_ string, state json.RawMessage, changed, newSession bool, planLost string) {
	s.events <- event{kind: "woke", state: string(state), changed: changed, newSession: newSession, planLost: planLost}
}

func (s *testSink) Closed(_ string, reason string) {
	s.events <- event{kind: "closed", reason: reason}
}

func (s *testSink) Moved(_, cwd string) { s.events <- event{kind: "moved", state: cwd} }

func (s *testSink) SessionMoved(_, from, to string) {
	s.events <- event{kind: "session-moved", state: from + " > " + to}
}

func (s *testSink) next(t *testing.T, kind string) event {
	t.Helper()
	select {
	case e := <-s.events:
		if e.kind != kind {
			t.Fatalf("want %s, got %+v", kind, e)
		}
		return e
	case <-time.After(10 * time.Second):
		t.Fatalf("no %s event", kind)
	}
	return event{}
}

func (s *testSink) none(t *testing.T) {
	t.Helper()
	select {
	case e := <-s.events:
		t.Fatalf("unexpected event %+v", e)
	case <-time.After(300 * time.Millisecond):
	}
}

func (s *testSink) frame(t *testing.T, substr string) {
	t.Helper()
	timeout := time.After(10 * time.Second)
	for {
		select {
		case f := <-s.frames:
			if strings.Contains(f, substr) {
				return
			}
		case <-timeout:
			t.Fatalf("no frame with %q", substr)
		}
	}
}

// fastRestarts shortens the restart delays for one test.
func fastRestarts(t *testing.T, delays ...time.Duration) {
	old := restartDelays
	restartDelays = delays
	t.Cleanup(func() { restartDelays = old })
}

// startFake opens a tab on the fake omp with plan; env is added to the fake's.
func startFake(t *testing.T, plan string, env ...string) (*Tab, *testSink, string) {
	t.Helper()
	dir := t.TempDir()
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	sink := newTestSink()
	tab, err := Start(context.Background(), Options{
		ID:         "tab-1",
		Cwd:        dir,
		Executable: exe,
		Env:        append([]string{"PIPA_FAKE_OMP=" + plan, "PIPA_FAKE_OMP_DIR=" + dir}, env...),
		RecordDir:  filepath.Join(dir, "rec"),
	}, sink)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(tab.Close)
	return tab, sink, dir
}

func launches(t *testing.T, dir string) int {
	t.Helper()
	files, err := filepath.Glob(filepath.Join(dir, "launch-*"))
	if err != nil {
		t.Fatal(err)
	}
	return len(files)
}

// crash makes the fake omp exit with status 3.
func crash(t *testing.T, tab *Tab) {
	t.Helper()
	if _, err := tab.Call(context.Background(), "crash", nil); err == nil {
		t.Fatal("crash got a response")
	}
}

func TestRestartAfterCrash(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	session := filepath.Join(t.TempDir(), "session.jsonl")
	if err := os.WriteFile(session, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tab, sink, dir := startFake(t, "ok", "PIPA_FAKE_SESSION="+session)
	ctx := context.Background()
	if _, err := tab.Call(ctx, "get_state", nil); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)

	e := sink.next(t, "restarting")
	if e.attempt != 1 || e.max != 3 || !strings.Contains(e.reason, "exit status 3") || !strings.Contains(e.reason, "fake omp: boom") {
		t.Fatalf("restarting: %+v", e)
	}
	e = sink.next(t, "restarted")
	if e.newSession || !strings.Contains(e.state, "session.jsonl") {
		t.Fatalf("restarted: %+v", e)
	}
	// omp resumes it as it starts: what it closes of a turn cut short is there for /retry.
	if got, want := launchedProfile(t, dir, 2), rpcArgs("--resume", session); !strings.HasSuffix(got, want) {
		t.Fatalf("the new process: %s, want %s", got, want)
	}
	if _, err := os.Stat(filepath.Join(dir, "switch-2")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("switch_session on a resumed session: %v", err)
	}
	// Calls and frames reach the new process.
	if _, err := tab.Call(ctx, "ping", nil); err != nil {
		t.Fatal(err)
	}
	sink.frame(t, "pong")

	tab.Close()
	sink.none(t)
	if n := launches(t, dir); n != 2 {
		t.Fatalf("want 2 launches, got %d", n)
	}

	// One recording across both processes, with the crash and the restart.
	files, _ := filepath.Glob(filepath.Join(dir, "rec", "*.ndjson"))
	if len(files) != 1 {
		t.Fatalf("want one recording, got %v", files)
	}
	b, err := os.ReadFile(files[0])
	if err != nil {
		t.Fatal(err)
	}
	var marks []string
	for line := range strings.SplitSeq(strings.TrimSpace(string(b)), "\n") {
		var m struct {
			Pipa    string `json:"pipa"`
			Command string `json:"command"`
		}
		if json.Unmarshal([]byte(line), &m) == nil && m.Pipa != "" && m.Pipa != "sent" && m.Pipa != "response" {
			marks = append(marks, m.Pipa)
		}
	}
	if got := strings.Join(marks, " "); got != "start crash restarting restarted closed" {
		t.Fatalf("marks: %s", got)
	}
}

// A resume would pause it.
func TestRestartGoesOnWithAGoal(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond)
	for mode, goes := range map[string]bool{"goal": true, "goal_paused": false, "none": false} {
		session := filepath.Join(t.TempDir(), "session.jsonl")
		// The words of a message are not the mode.
		lines := `{"type":"mode_change","mode":"goal"}` + "\n" + `{"type":"mode_change","mode":"` + mode + `"}` + "\n" +
			`{"type":"message","message":{"role":"user","content":"\"type\":\"mode_change\",\"mode\":\"goal\""}}` + "\n"
		if err := os.WriteFile(session, []byte(lines), 0o644); err != nil {
			t.Fatal(err)
		}
		tab, sink, dir := startFake(t, "ok", "PIPA_FAKE_SESSION="+session)
		if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
			t.Fatal(err)
		}
		crash(t, tab)
		sink.next(t, "restarting")
		if e := sink.next(t, "restarted"); e.newSession || !strings.Contains(e.state, "session.jsonl") {
			t.Fatalf("%s: %+v", mode, e)
		}
		if _, err := os.Stat(filepath.Join(dir, "goal-turn-2")); (err == nil) != goes {
			t.Errorf("%s: went on: %v", mode, err == nil)
		}
	}
}

func TestRestartStartsNewSessionWithoutFile(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	missing := filepath.Join(t.TempDir(), "not-saved-yet.jsonl")
	tab, sink, dir := startFake(t, "ok", "PIPA_FAKE_SESSION="+missing)
	if _, err := tab.Call(context.Background(), "get_state", nil); err != nil {
		t.Fatal(err)
	}
	crash(t, tab)
	sink.next(t, "restarting")
	if e := sink.next(t, "restarted"); !e.newSession {
		t.Fatalf("want a new session: %+v", e)
	}
	if _, err := os.Stat(filepath.Join(dir, "switch-2")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("switch_session sent for a session without a file: %v", err)
	}
}

func TestRestartGivesUpThenRestartsOnRequest(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok,dead,dead,dead,ok")
	crash(t, tab)

	if e := sink.next(t, "restarting"); e.attempt != 1 || !strings.Contains(e.reason, "exit status 3") {
		t.Fatalf("attempt 1: %+v", e)
	}
	for attempt := 2; attempt <= 3; attempt++ {
		if e := sink.next(t, "restarting"); e.attempt != attempt || !strings.Contains(e.reason, "fake omp: cannot start") {
			t.Fatalf("attempt %d: %+v", attempt, e)
		}
	}
	if e := sink.next(t, "closed"); !strings.Contains(e.reason, "fake omp: cannot start") {
		t.Fatalf("closed: %+v", e)
	}
	if n := launches(t, dir); n != 4 {
		t.Fatalf("want 4 launches, got %d", n)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); !errors.Is(err, ErrStopped) {
		t.Fatalf("call on a stopped tab: %v", err)
	}

	// Reopen: the same tab restarts at once, through the same events.
	if err := tab.Restart(); err != nil {
		t.Fatal(err)
	}
	if e := sink.next(t, "restarting"); e.attempt != 1 || e.reason != "" {
		t.Fatalf("manual restart: %+v", e)
	}
	sink.next(t, "restarted")
	if _, err := tab.Call(context.Background(), "ping", nil); err != nil {
		t.Fatal(err)
	}
	if err := tab.Restart(); err == nil {
		t.Fatal("Restart on a running tab should fail")
	}
}

func TestCrashRightAfterRestartCountsAsFailure(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok,crashsoon")
	crash(t, tab)
	for attempt := 1; attempt <= 3; attempt++ {
		if e := sink.next(t, "restarting"); e.attempt != attempt {
			t.Fatalf("want attempt %d, got %+v", attempt, e)
		}
		sink.next(t, "restarted")
	}
	if e := sink.next(t, "closed"); !strings.Contains(e.reason, "exit status 4") || !strings.Contains(e.reason, "crashed again") {
		t.Fatalf("closed: %+v", e)
	}
	if n := launches(t, dir); n != 4 {
		t.Fatalf("want 4 launches, got %d", n)
	}
}

func TestCloseDuringBackoffCancelsRestart(t *testing.T) {
	fastRestarts(t, time.Minute, time.Minute, time.Minute)
	tab, sink, dir := startFake(t, "ok")
	crash(t, tab)
	sink.next(t, "restarting")

	begin := time.Now()
	if _, err := tab.Call(context.Background(), "get_state", nil); !errors.Is(err, ErrRestarting) {
		t.Fatalf("call while restarting: %v", err)
	}
	if d := time.Since(begin); d > time.Second {
		t.Fatalf("call while restarting took %v", d)
	}

	begin = time.Now()
	tab.Close()
	if d := time.Since(begin); d > 5*time.Second {
		t.Fatalf("Close took %v", d)
	}
	sink.none(t)
	if n := launches(t, dir); n != 1 {
		t.Fatalf("want 1 launch, got %d", n)
	}
	if _, err := tab.Call(context.Background(), "get_state", nil); !errors.Is(err, ErrTabClosed) {
		t.Fatalf("call after Close: %v", err)
	}
}

func TestCloseDuringRestartKillsNewProcess(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok,slow")
	crash(t, tab)
	sink.next(t, "restarting")

	// Wait for the restarted omp, which never gets ready.
	var pid int
	for deadline := time.Now().Add(10 * time.Second); pid == 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("omp was not restarted")
		}
		b, err := os.ReadFile(filepath.Join(dir, "launch-2"))
		if err == nil && len(b) > 0 {
			pid, _ = strconv.Atoi(string(b))
		}
	}
	tab.Close()
	sink.none(t)
	if processAlive(pid) {
		t.Fatalf("restarted omp (pid %d) outlived Close", pid)
	}
}

func TestCloseDoesNotRestart(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	tab, sink, dir := startFake(t, "ok")
	tab.Close()
	sink.none(t)
	if n := launches(t, dir); n != 1 {
		t.Fatalf("want 1 launch, got %d", n)
	}
}

func TestTabPassesConfigOverlayAndResume(t *testing.T) {
	overlay := filepath.Join(t.TempDir(), "overlay.yml")
	session := filepath.Join(t.TempDir(), "session.jsonl")
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	start := func(plan string) (*Tab, *testSink, string) {
		dir := t.TempDir()
		sink := newTestSink()
		tab, err := Start(context.Background(), Options{
			ID: "tab-1", Cwd: dir, Executable: exe, ConfigOverlay: overlay, Resume: session,
			Env: []string{"PIPA_FAKE_OMP=" + plan, "PIPA_FAKE_OMP_DIR=" + dir},
		}, sink)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(tab.Close)
		return tab, sink, dir
	}
	args := func(a ...string) string {
		return fmt.Sprintf("%q", append([]string{"--mode", "rpc-ui", "--no-title"}, a...))
	}

	_, _, dir := start("ok")
	if got, want := launchedProfile(t, dir, 1), args("--config", overlay, "--resume", session); !strings.HasSuffix(got, want) {
		t.Errorf("fake omp saw %s, want %s", got, want)
	}

	// An omp that will not start with the overlay opens the tab without it,
	// and its restarts do not try it again; they switch to the session
	// rather than resume it.
	fastRestarts(t, time.Millisecond)
	tab, sink, dir := start("noconfig")
	if n := launches(t, dir); n != 2 {
		t.Fatalf("want a launch with the overlay and one without, got %d", n)
	}
	if got, want := launchedProfile(t, dir, 2), args("--resume", session); !strings.HasSuffix(got, want) {
		t.Errorf("second launch: %s, want %s", got, want)
	}
	crash(t, tab)
	sink.next(t, "restarting")
	sink.next(t, "restarted")
	if got, want := launchedProfile(t, dir, 3), args(); !strings.HasSuffix(got, want) {
		t.Errorf("restart: %s, want %s", got, want)
	}
}

// A session to resume that omp would read as one of its options (here one
// that writes a shell alias) starts nothing.
func TestTabRefusesAResumeThatIsAnOption(t *testing.T) {
	opts, dir := fakeOptions(t)
	opts.ID, opts.Cwd, opts.Resume = "tab-1", dir, "--alias=evil"
	if tab, err := Start(context.Background(), opts, newTestSink()); err == nil {
		tab.Close()
		t.Fatal("started")
	}
	if n := launches(t, dir); n != 0 {
		t.Fatalf("omp ran %d times", n)
	}
}

// omp says only in its log that it gave up on output nobody read.
func TestCrashSaysThatTheOutputWasNotRead(t *testing.T) {
	fastRestarts(t, 10*time.Millisecond, 10*time.Millisecond, 10*time.Millisecond)
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	tab, sink, _ := startFake(t, "unread,ok")
	crash(t, tab)
	if e := sink.next(t, "restarting"); !strings.Contains(e.reason, "exit status 1\nRPC output spool limit of 134217728 undelivered bytes exceeded") {
		t.Fatalf("reason: %q", e.reason)
	}
	sink.next(t, "restarted")
	// Another process's log, or one from before this process, says nothing of it.
	if why := deliveryFailure("", os.Getpid(), time.Time{}); why != "" {
		t.Errorf("another process: %q", why)
	}
	logs, _ := filepath.Glob(filepath.Join(home, ".omp", "logs", "omp.*.log"))
	if len(logs) != 1 {
		t.Fatalf("logs: %v", logs)
	}
	var pid int
	_, _ = fmt.Sscanf(filepath.Base(logs[0]), "omp.2026-01-01.%d.log", &pid)
	if why := deliveryFailure("", pid, time.Now().Add(time.Hour)); why != "" {
		t.Errorf("an older log: %q", why)
	}
}
