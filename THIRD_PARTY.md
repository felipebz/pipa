# Third-party components

## Bundled assets

| Component | License | Notes |
|---|---|---|
| [Symbols Nerd Font](https://github.com/ryanoasis/nerd-fonts) | MIT | Embedded in `frontend/src/assets/fonts/SymbolsNerdFont.woff2`; full text in [`SymbolsNerdFont-LICENSE`](frontend/src/assets/fonts/SymbolsNerdFont-LICENSE). Copyright (c) 2014 Ryan L McIntyre. |

## Main dependencies

Exact versions are pinned in `go.mod` and `frontend/package-lock.json`.

### Go

| Module | License |
|---|---|
| [github.com/wailsapp/wails/v3](https://github.com/wailsapp/wails) | MIT |
| [github.com/can1357/oh-my-pi/sdk/go/omp-rpc](https://github.com/can1357/oh-my-pi) | MIT |
| [github.com/fsnotify/fsnotify](https://github.com/fsnotify/fsnotify) | BSD-3-Clause |
| [github.com/coder/websocket](https://github.com/coder/websocket) | ISC |
| [github.com/ebitengine/purego](https://github.com/ebitengine/purego) | Apache-2.0 |
| [github.com/go-ole/go-ole](https://github.com/go-ole/go-ole) | MIT |
| [github.com/godbus/dbus/v5](https://github.com/godbus/dbus) | BSD-2-Clause |
| [git.sr.ht/~jackmordaunt/go-toast/v2](https://git.sr.ht/~jackmordaunt/go-toast) | Unlicense OR MIT |
| [golang.org/x/sys](https://pkg.go.dev/golang.org/x/sys), [golang.org/x/image](https://pkg.go.dev/golang.org/x/image), [golang.org/x/text](https://pkg.go.dev/golang.org/x/text), [golang.org/x/term](https://pkg.go.dev/golang.org/x/term) | BSD-3-Clause |

### Frontend (bundled into the app)

| Package | License |
|---|---|
| [@wailsio/runtime](https://www.npmjs.com/package/@wailsio/runtime) | MIT |
| [svelte](https://github.com/sveltejs/svelte) | MIT |
| [marked](https://github.com/markedjs/marked) | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | MPL-2.0 OR Apache-2.0 |
| [highlight.js](https://github.com/highlightjs/highlight.js) | BSD-3-Clause |
| [mermaid](https://github.com/mermaid-js/mermaid) | MIT |

Build-only tools (Vite, svelte-check, TypeScript) are not shipped in the binary.

### Fonts (bundled into the app)

Installed from [Fontsource](https://fontsource.org) packages; each package ships its license.

| Font | Package | License |
|---|---|---|
| [IBM Plex Sans](https://github.com/IBM/plex) (Latin and a few signs, 400, 400 italic, 500, 600) | `@fontsource/ibm-plex-sans` | OFL-1.1 |
| [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) (variable) | `@fontsource-variable/jetbrains-mono` | OFL-1.1 |
