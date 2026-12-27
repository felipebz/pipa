<h1><img src="docs/logo-light.svg" alt="pipa" height="64"></h1>

A desktop app for [oh-my-pi](https://github.com/can1357/oh-my-pi) (`omp`), the coding agent, on Linux and Windows, and experimentally on macOS. It runs omp itself, one per tab, so your models, tools, extensions, profiles and settings work as they do in the terminal.

![A conversation in pipa: the agent read a file, edited it and ran its tests](docs/screenshot.png)

> [!NOTE]
> **A personal side project.** No stability guarantees and no promise of maintenance: it may break when omp changes. Issues and PRs are welcome, though they may take a while.
>
> pipa is an **unofficial** client, not affiliated with or endorsed by the oh-my-pi project.

## Installing

pipa needs [omp](https://github.com/can1357/oh-my-pi) installed, and follows its latest version: keep omp up to date (pipa tells you when an update is out). It finds `omp` on your `PATH` or where omp's installers put it:

- Linux and macOS: `~/.bun/bin`, `~/.local/bin`, `~/.npm-global/bin` and `~/.omp/bin`.
- Windows: the `install.ps1` location (`%PI_INSTALL_DIR%` or `%LOCALAPPDATA%\omp`), `~\.bun\bin` and `%APPDATA%\npm`.

Anywhere else, point pipa at it with **Locate omp…**.

Then download pipa from the [releases page](https://github.com/felipebz/pipa/releases):

| System | File | |
|---|---|---|
| Linux with glibc 2.38+ (Ubuntu 24.04, Debian 13, Fedora 39 or newer) | `pipa-<version>-x86_64.AppImage` | `chmod +x` it and run it. It bundles GTK and WebKitGTK, and needs FUSE (`fusermount`) to mount itself; without it, run it with `--appimage-extract-and-run` |
| Ubuntu 24.04+ / Debian 13+ | `pipa_<version>_amd64.deb` | `sudo apt install ./pipa_<version>_amd64.deb` |
| Fedora | `pipa-<version>-1.x86_64.rpm` | `sudo dnf install ./pipa-<version>-1.x86_64.rpm` |
| Arch Linux | `pipa-<version>-1-x86_64.pkg.tar.zst` | `sudo pacman -U ./pipa-<version>-1-x86_64.pkg.tar.zst` |
| Windows 10 / 11 | `pipa-<version>-windows-amd64-setup.exe` | Installs for your user, no admin rights needed |
| Windows, portable | `pipa-<version>-windows-amd64-portable.zip` | `pipa.exe`, to run from any folder |
| macOS 12+, Intel and Apple Silicon (experimental) | `pipa-<version>-macos-universal.zip` | Unzip it and move `pipa.app` to Applications |

The deb, rpm and Arch package use the system's GTK 4 and WebKitGTK 6.

pipa asks GitHub once a day whether a new version of itself is out and tells you, without installing it; **Settings > About** turns that off.

To check that a download was built by this repository's release workflow, from this source, use the [GitHub CLI](https://cli.github.com):

```sh
gh attestation verify pipa-<version>-x86_64.AppImage --repo felipebz/pipa
```

Without `gh`, `SHA256SUMS` on the release lists each file's checksum.

> [!WARNING]
> The Windows files are not signed, so SmartScreen warns that it "protected your PC" the first time. Click **More info**, then **Run anyway**.
>
> The macOS app is not signed by an Apple developer either, so macOS refuses to open it the first time. Click **Done**, not **Move to Trash**, then **Open Anyway** under **System Settings > Privacy & Security**.

## On another machine

**On another machine…**, under **Open folder…**, opens a folder on a machine you reach with `ssh`: go on with a conversation it has there, or start a new one. It uses your `~/.ssh/config`, and omp has to be installed there.

- **Accounts**: that machine's, or, on Linux, this machine's, without sending any credential there. For this machine's, its `sshd` has to allow remote forwarding.
- **Reconnect** goes on from where a lost connection stopped.
- Not available yet: changes, `@` mentions and opening files.

## Shortcuts

| Shortcut | Action |
|---|---|
| Ctrl+O | Open folder |
| Ctrl+T | New conversation in the current folder |
| Ctrl+W | Close conversation |
| Ctrl+1..9 | Switch conversation |
| Ctrl+B | Toggle sidebar |
| Ctrl+J | Toggle subagent panel |
| Drag the border of the sidebar or a side panel (or the arrows, Home and End while it has the focus) | Resize it; double-click or Enter puts the usual width back |
| Ctrl+F | Find in the conversation (in the subagent panel when it has the focus); Enter / Shift+Enter for the next / previous match |
| Enter / Shift+Enter | Send / new line |
| Enter during a response | Steer the agent now |
| Alt+Enter during a response | Queue for later |
| Esc | Clear the message being typed (Ctrl+Z brings it back); with it empty, stop (returns the queue to the editor) |
| 1..9 | Answer an approval; an answer that saves a permission for later sessions takes a click, or Tab and Enter |
| F2 / Del on a saved conversation | Rename it / move it to the trash |

## Building from source

You need Go 1.27+, Node 22.12+ and the Wails CLI (`go install github.com/wailsapp/wails/v3/cmd/wails3@v3.2.0`). On Linux, also a C compiler with `pkg-config` and the GTK 4 and WebKitGTK 6 development libraries:

```sh
# Ubuntu 24.04+ / Debian 13+
sudo apt install build-essential pkg-config libgtk-4-dev libwebkitgtk-6.0-dev
# Fedora
sudo dnf install gcc pkgconf-pkg-config gtk4-devel webkitgtk6.0-devel
# Arch
sudo pacman -S --needed base-devel gtk4 webkitgtk-6.0
```

On Windows, nothing else: pipa uses the WebView2 runtime that ships with Windows 10 and 11. Nor on macOS.

```sh
wails3 build             # produces bin/pipa (bin\pipa.exe on Windows)
./bin/pipa               # reopens the tabs open at exit, or the start screen
./bin/pipa ~/src/proj    # also opens a conversation in that folder
                         # with pipa already open, it opens there

wails3 task linux:install:local      # ~/.local/bin/pipa, with an icon and a menu entry
wails3 task windows:install:local    # %LOCALAPPDATA%\Programs\pipa, with a Start menu shortcut
wails3 task darwin:package           # bin/pipa.app, on any system
```

The install tasks need no admin rights; run them again to update, and `linux:uninstall:local` or `windows:uninstall:local` to remove pipa (its settings stay).

Hot reload, the checks CI runs, and a fake model for trying the UI without an API key: [CONTRIBUTING](CONTRIBUTING.md).

## Environment variables

| Variable | Purpose |
|---|---|
| `PIPA_OMP` | Path to the omp binary. pipa then neither checks for nor installs omp updates, taking it for a development build |
| `PIPA_OMP_ARGS` | Extra arguments for each omp process (e.g. `--model ...`). A `--profile` here wins over the profile chosen in pipa for every tab |
| `PI_CODING_AGENT_DIR` | State directory of omp's default profile (default `~/.omp/agent`), passed through to omp; named profiles ignore it |
| `PIPA_RECORD` | Folder where each tab records its traffic with omp (`<tab>-<time>.ndjson`), for test fixtures; see [CONTRIBUTING](CONTRIBUTING.md#recording-a-test-scenario) |

## License

[MIT](LICENSE). Bundled and third-party components are listed in [THIRD_PARTY.md](THIRD_PARTY.md).
