<h1><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/logo-dark.svg">
  <img src="docs/logo-light.svg" alt="pipa" height="64">
</picture></h1>

A desktop GUI for [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`), built in Go with [Wails v3](https://v3.wails.io). Each tab runs its own `omp --mode rpc-ui` process and talks to it over omp's official RPC protocol.

> [!NOTE]
> **Just for fun / an experiment.** This is a personal side project: no stability guarantees, no promise of maintenance, and it may break whenever omp changes. Issues and PRs are welcome, but they may take a while, or never get answered.
>
> pipa is an **unofficial** client. It is not affiliated with or endorsed by the oh-my-pi project.

Platforms: Linux is the main platform. Windows support is experimental: CI builds and tests it, but it gets less use.

## Features

- Multiple conversations open at once, each backed by its own `omp` process.
- Browse and resume sessions saved by omp, filtered by folder (like `omp --resume`); the list follows changes on disk.
- Search the messages of saved conversations from the list's filter.
- Streaming chat with reasoning and Markdown with syntax highlighting.
- Tool cards: shell output, edit diffs, written files, searches, and more.
- Subagent panel: live list of agents spawned by the `task` tool, their transcripts in real time, steering and cancellation.
- Tool approvals, `ask` forms, and extension dialogs.
- Model picker with roles, reasoning level, context usage, and cost.
- Steer the agent mid-response or queue messages for later.
- Attach images by pasting, dropping or picking them; large ones are scaled down before sending.
- `/` commands with autocomplete, `@` to mention files and `^` to tag a model for subagents.
- English and Brazilian Portuguese UI, following the system locale and switchable from the sidebar.

## Requirements

- `omp` on your `PATH`, or set `PIPA_OMP=/path/to/omp`. If it isn't on the `PATH`, the app also looks in the usual install locations:
  - Linux: `~/.bun/bin`, `~/.local/bin`, `~/.npm-global/bin` and `~/.omp/bin`.
  - Windows: the `install.ps1` location (`%PI_INSTALL_DIR%` or `%LOCALAPPDATA%\omp`), `~\.bun\bin` and `%APPDATA%\npm`.
- To build: Go 1.27+, Node 22.12+ and the Wails CLI: `go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`
- On Linux, also a C compiler with `pkg-config` (Wails uses cgo) and the GTK 4 and WebKitGTK 6 development libraries:

```sh
# Ubuntu 24.04+ / Debian 13+
sudo apt install build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev
# Fedora
sudo dnf install gcc pkgconf-pkg-config gtk4-devel webkitgtk6.0-devel
# Arch
sudo pacman -S --needed base-devel gtk4 webkitgtk-6.0
```

- On Windows, nothing else: Wails uses the WebView2 runtime that ships with Windows 10 and 11.

## Running

```sh
wails3 build              # produces bin/pipa (bin\pipa.exe on Windows)
./bin/pipa             # opens the start screen
./bin/pipa ~/src/proj  # opens a conversation in that folder
```

For development with hot reload: `wails3 dev`. On a fresh clone, run `wails3 task common:generate:bindings` so editors and `svelte-check` can find the generated types before the first build.

### Installing for your user

```sh
wails3 task linux:install:local      # ~/.local/bin/pipa, icon and application menu entry
wails3 task windows:install:local    # %LOCALAPPDATA%\Programs\pipa\pipa.exe and a Start menu shortcut
```

Both build pipa first and need no admin rights; run them again to update. On Windows the update works while pipa is open, and the new build starts next time. `linux:uninstall:local` and `windows:uninstall:local` remove what they installed, leaving pipa's settings.

### Shortcuts

| Shortcut | Action |
|---|---|
| Ctrl+O | Open folder |
| Ctrl+T | New conversation in the current folder |
| Ctrl+W | Close conversation |
| Ctrl+1..9 | Switch conversation |
| Ctrl+B | Toggle sidebar |
| Ctrl+J | Toggle subagent panel |
| Ctrl+F | Find in the conversation (in the subagent panel when it has the focus); Enter / Shift+Enter for the next / previous match |
| Enter / Shift+Enter | Send / new line |
| Enter during a response | Steer the agent now |
| Alt+Enter during a response | Queue for later |
| Esc | Clear the message being typed; with it empty, stop (returns the queue to the editor) |
| 1..9 | Answer an approval |
| F2 / Del on a saved conversation | Rename / delete it |

Renaming goes through omp, so the new title shows in `omp --resume` too. Deleting removes the conversation's files (every branch the row stands for) with their subagent transcripts; unlike omp's picker, it leaves the conversation's prompts in omp's prompt history and its usage in `omp stats`.

## Testing without a real model

`tools/fakemodel` is an OpenAI-compatible chat server that replies with scripted responses, letting you exercise the whole UI, subagents included, without an API key:

```sh
go run ./tools/fakemodel -agent-dir /tmp/omp-dev/agent &
PI_CODING_AGENT_DIR=/tmp/omp-dev/agent PIPA_OMP_ARGS="--model fake/fake-model" ./bin/pipa /tmp/some-project
```

Recognized messages include `subagents`, `run <command>`, `write <file>`, `edit <file>`, `read <file>`, `eval py|js <code>` and `ask`; anything else gets a Markdown reply, with streamed reasoning when the message contains `think`. `slowly` in a message streams slowly.

`PI_CODING_AGENT_DIR` only moves omp's default profile: pipa still lists your named profiles from `~/.omp/profiles` and their conversations. Open the tab with the default profile to stay in `/tmp/omp-dev`.

## omp profiles

Each tab runs one [omp profile](https://github.com/can1357/oh-my-pi/blob/main/docs/config-usage.md#profiles): the default one or a folder in `~/.omp/profiles/<name>/agent`. With more than one profile, opening a folder or starting a new conversation asks which profile to use, suggesting the one last used in that folder (or the current tab's). The tab header, the open tabs and the conversation list show a colored badge with the profile's name, and the list can be filtered by profile. A saved conversation reopens in the profile that saved it.

## Environment variables

| Variable | Purpose |
|---|---|
| `PIPA_OMP` | Path to the omp binary |
| `PIPA_OMP_ARGS` | Extra arguments for each omp process (e.g. `--model ...`). A `--profile` here wins over the profile chosen in pipa for every tab |
| `PI_CODING_AGENT_DIR` | State directory of omp's default profile (default `~/.omp/agent`), passed through to omp; named profiles ignore it |
| `PIPA_RECORD` | Folder where each tab records its traffic with omp (`<tab>-<time>.ndjson`), for test fixtures; see [CONTRIBUTING](CONTRIBUTING.md#recording-a-test-scenario) |

## Architecture

```
frontend (Svelte 5, webview)  <-- batched events --  Go (Wails)  <-- NDJSON stdio -->  omp --mode rpc-ui
                              --  RPC commands   -->
```

The Go side manages one omp process per tab and forwards RPC commands from the UI; the Svelte frontend rebuilds the conversation from the event stream. Protocol reference: [oh-my-pi docs/rpc.md](https://github.com/can1357/oh-my-pi/blob/main/docs/rpc.md).

## Tests

```sh
go test ./...
cd frontend && npm run check && npm test
```

The frontend tests replay conversations recorded from real omp sessions (`frontend/src/lib/__fixtures__`) through the transcript reducer and the tab state.

## License

[MIT](LICENSE). Bundled and third-party components are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
