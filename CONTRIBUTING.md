# Contributing

pipa is an experimental personal project. Contributions are welcome, but reviews may be slow and there is no roadmap or stability promise. For anything non-trivial, open an issue first.

Install the requirements listed in the [README](README.md). `wails3 dev` runs pipa with hot reload; `wails3 task check` runs everything CI checks, regenerating `frontend/bindings` (generated from the Go services, not in git) first.

## Architecture

```mermaid
flowchart LR
  ui["frontend<br>(Svelte 5, webview)"]
  go["Go (Wails v3)"]
  omp["omp --mode rpc-ui<br>(one per tab)"]
  ui -->|RPC commands| go
  go -->|batched events| ui
  go <-->|NDJSON over stdio| omp
```

The Go side runs one `omp --mode rpc-ui` process per tab and forwards the UI's commands to it over omp's RPC protocol ([oh-my-pi docs/rpc.md](https://github.com/can1357/oh-my-pi/blob/main/docs/rpc.md)); the Svelte frontend rebuilds the conversation from the event stream.

## Testing without a real model

`tools/fakemodel` replies with scripted responses, so no API key is needed; `go doc ./tools/fakemodel` lists the messages it understands.

```sh
go run ./tools/fakemodel -agent-dir /tmp/omp-dev/agent &
XDG_CONFIG_HOME=/tmp/omp-dev/config PI_CODING_AGENT_DIR=/tmp/omp-dev/agent PIPA_OMP_ARGS="--model fake/fake-model" ./bin/pipa /tmp/some-project
```

`XDG_CONFIG_HOME` (`APPDATA` on Windows) keeps pipa's own settings apart: it saves the open tabs there. Without it, `./bin/pipa` only brings up the pipa you have open: only one runs for each settings folder. The exception is `wails3 dev`, which runs beside it and shares its saved tabs unless you set this too.

With named omp profiles, open the tab with the default one: `PI_CODING_AGENT_DIR` moves only that one.

Reproduce a problem with the fake model in a throwaway folder, adding a message it understands when none fits. Only when that cannot show it, look at a real conversation: copy it with `node frontend/scripts/copy-session.mjs <session.jsonl> <agent dir> <throwaway folder>`, never by hand. omp leases a session by its id across the machine, whatever the agent folder: while a plain copy is open, the omp that has the original open moves the real conversation to a new file.

## Recording a test scenario

The frontend tests replay recordings of real omp sessions (`frontend/src/lib/__fixtures__`). To add one:

1. Run pipa against the fake model as above, adding `PIPA_RECORD=/tmp/pipa-rec/out`, in a throwaway project folder. For a scenario that needs omp settings (tool approvals, say), write them to `config.yml` in the agent folder first.
2. Play the scenario in one tab and close it. The tab's traffic is in `/tmp/pipa-rec/out/<tab>-<time>.ndjson`.
3. `cd frontend && node scripts/sanitize-recording.mjs <recording> <name>` writes `src/lib/__fixtures__/<name>.ndjson`, or refuses while anything personal is left.
4. Assert what the scenario is for in `src/lib/transcript.test.ts` or `src/lib/tab.test.ts`; without that, the fixture only gets the generic replay checks.

`frontend/scripts/long-session.mjs` writes large sessions for checking that long conversations and many saved sessions stay fast (usage in its header; 2000 sessions take about 3 GB).
