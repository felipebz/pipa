<h1><img src="docs/logo-light.svg" alt="pipa" height="64"></h1>

A desktop GUI for [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`), built in Go with [Wails v3](https://v3.wails.io). Each tab runs its own `omp --mode rpc-ui` process and talks to it over omp's official RPC protocol.

> [!NOTE]
> **Just for fun / an experiment.** This is a personal side project: no stability guarantees, no promise of maintenance, and it may break whenever omp changes. Issues and PRs are welcome, but they may take a while, or never get answered.
>
> pipa is an **unofficial** client. It is not affiliated with or endorsed by the oh-my-pi project.

Platforms: Linux is the main platform. Windows support is experimental: CI builds and tests it, but it gets less use.

## Features

- Multiple conversations open at once, each backed by its own `omp` process.
- Reopens the tabs from the last run.
- Files the conversation names (tool cards, diffs, inline code, compiler errors) open in your editor at their line.
- Browse and resume sessions saved by omp, filtered by folder (like `omp --resume`); the list follows changes on disk.
- Search the messages of saved conversations from the list's filter.
- Streaming chat with reasoning and Markdown with syntax highlighting.
- Tool cards: shell output, edit diffs, written files, searches, and more.
- Subagent panel: live list of agents spawned by the `task` tool, with the model and reasoning level each runs on and its task, their transcripts in real time, steering and cancellation.
- Tool approvals show what they approve (an edit's diff, the file a write makes, the whole shell command, the code a nested call runs in, the subagents a task starts, which then run without asking) and mark the waiting tool card; `ask` forms and extension dialogs too.
- The tab's tool approval mode in the header, with Yolo flagged; change it for that tab only or as the profile's default, and forget what "Ask and remember" remembered. A mode chosen for a tab stays with its conversation: reopening it (from the list, at a start, with Ctrl+Shift+T) or forking it keeps the mode.
- Model picker with roles, reasoning level, context usage, and cost.
- Log in and out of the providers' accounts (OAuth) from the settings, per omp profile.
- Context menu on the usage meter: compact (with omp's modes), shake, hand off or clear the context, with a divider in the conversation showing the tokens before and after.
- Goal mode: set an objective (with an optional token budget) the agent keeps working toward over turns of its own; pause, resume or drop it from the bar above the composer, with dividers in the conversation when it is set, completed, out of budget or dropped.
- Side questions (`/btw`) in a side panel: ask about the conversation without interrupting it, even mid-reply, in topics with follow-ups; the answer can draft an instruction to send to the conversation.
- Steer the agent mid-response or queue messages for later.
- Attach images by pasting, dropping or picking them; large ones are scaled down before sending.
- `/` commands with autocomplete, `@` to mention files and `^` to tag a model for subagents.
- Keeps omp up to date: as pipa starts (at most every 6 hours) it checks for a new omp and offers it, or installs it with omp's `update.auto` on; open tabs move to the new version once idle. The settings' About section shows the last check and turns `update.auto` on and off.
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
./bin/pipa             # reopens the tabs open at exit, or the start screen
./bin/pipa ~/src/proj  # also opens a conversation in that folder
```

Development (hot reload, checks, a fake model for trying the UI without an API key): [CONTRIBUTING](CONTRIBUTING.md).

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

## omp profiles

Each tab runs one [omp profile](https://github.com/can1357/oh-my-pi/blob/main/docs/config-usage.md#profiles): the default one or a folder in `~/.omp/profiles/<name>/agent`. With more than one profile, opening a folder or starting a new conversation asks which profile to use, suggesting the one last used in that folder (or the current tab's). The tab header, the open tabs and the conversation list show a colored badge with the profile's name, and the list can be filtered by profile. A saved conversation reopens in the profile that saved it.

## Goals

In pipa, an active goal always continues on its own between turns: your `goal.continuationModes` setting does not apply. With an omp too old for that, the goal stops at the end of each turn until you send a message.

## Environment variables

| Variable | Purpose |
|---|---|
| `PIPA_OMP` | Path to the omp binary. pipa then neither checks for nor installs omp updates, taking it for a development build |
| `PIPA_OMP_ARGS` | Extra arguments for each omp process (e.g. `--model ...`). A `--profile` here wins over the profile chosen in pipa for every tab |
| `PI_CODING_AGENT_DIR` | State directory of omp's default profile (default `~/.omp/agent`), passed through to omp; named profiles ignore it |
| `PIPA_RECORD` | Folder where each tab records its traffic with omp (`<tab>-<time>.ndjson`), for test fixtures; see [CONTRIBUTING](CONTRIBUTING.md#recording-a-test-scenario) |

## Architecture

```mermaid
flowchart LR
  ui["frontend<br>(Svelte 5, webview)"]
  go["Go (Wails)"]
  omp["omp --mode rpc-ui<br>(one per tab)"]
  ui -->|RPC commands| go
  go -->|batched events| ui
  go <-->|NDJSON over stdio| omp
```

The Go side manages one omp process per tab and forwards RPC commands from the UI; the Svelte frontend rebuilds the conversation from the event stream. Protocol reference: [oh-my-pi docs/rpc.md](https://github.com/can1357/oh-my-pi/blob/main/docs/rpc.md).

## License

[MIT](LICENSE). Bundled and third-party components are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
