<h1><img src="docs/logo-light.svg" alt="pipa" height="64"></h1>

A desktop GUI for [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`), built in Go with [Wails v3](https://v3.wails.io). Each tab runs its own `omp --mode rpc-ui` process and talks to it over omp's official RPC protocol.

> [!NOTE]
> **Just for fun / an experiment.** This is a personal side project: no stability guarantees, no promise of maintenance, and it may break whenever omp changes. Issues and PRs are welcome, but they may take a while, or never get answered.
>
> pipa is an **unofficial** client. It is not affiliated with or endorsed by the oh-my-pi project.

Platforms: Linux is the main platform. Windows support is experimental: CI builds and tests it, but it gets less use.

![A conversation in pipa: the agent read a file, edited it and ran its tests](docs/screenshot.png)

## Installing

pipa needs [omp](https://github.com/can1357/oh-my-pi) installed: tested with omp 19.8.4, older versions may lack features pipa uses. pipa finds `omp` on your `PATH` or in the usual install locations:

- Linux: `~/.bun/bin`, `~/.local/bin`, `~/.npm-global/bin` and `~/.omp/bin`.
- Windows: the `install.ps1` location (`%PI_INSTALL_DIR%` or `%LOCALAPPDATA%\omp`), `~\.bun\bin` and `%APPDATA%\npm`.

Elsewhere, set `PIPA_OMP=/path/to/omp` or pick it in pipa (**Locate omp…**).

Download pipa from the [releases page](https://github.com/felipebz/pipa/releases):

| System | File | |
|---|---|---|
| Linux with glibc 2.38+ (Ubuntu 24.04, Debian 13, Fedora 39 or newer) | `pipa-<version>-x86_64.AppImage` | `chmod +x` it and run it. It bundles GTK and WebKitGTK, and needs FUSE (`fusermount`) to mount itself; without it, run it with `--appimage-extract-and-run` |
| Ubuntu 24.04+ / Debian 13+ | `pipa_<version>_amd64.deb` | `sudo apt install ./pipa_<version>_amd64.deb` |
| Fedora | `pipa-<version>-1.x86_64.rpm` | `sudo dnf install ./pipa-<version>-1.x86_64.rpm` |
| Arch Linux | `pipa-<version>-1-x86_64.pkg.tar.zst` | `sudo pacman -U ./pipa-<version>-1-x86_64.pkg.tar.zst` |
| Windows 10 / 11 | `pipa-<version>-windows-amd64-setup.exe` | Installs for your user, no admin rights needed |
| Windows, portable | `pipa-<version>-windows-amd64-portable.zip` | `pipa.exe`, to run from any folder |

The deb, rpm and Arch package use the system's GTK 4 and WebKitGTK 6. `SHA256SUMS` on the release lists each file's checksum.

> [!WARNING]
> The Windows files are not signed, so SmartScreen warns that it "protected your PC" the first time. Click **More info**, then **Run anyway**.

## Building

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
