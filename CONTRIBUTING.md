# Contributing

pipa is an experimental personal project. Contributions are welcome, but reviews may be slow and there is no roadmap or stability promise. For anything non-trivial, open an issue first.

## Setup

Install the requirements listed in the [README](README.md), then:

```sh
wails3 task common:generate:bindings   # generate frontend/bindings (not in git)
wails3 dev                             # run with hot reload
```

`frontend/bindings` is generated from the Go services by `wails3 build`, `wails3 dev`, or the task above. Never edit or commit it; regenerate it after changing a Go method exposed to the frontend.

## Testing without a real model

`tools/fakemodel` replies with scripted responses, so no API key is needed:

```sh
go run ./tools/fakemodel -agent-dir /tmp/omp-dev/agent &
PI_CODING_AGENT_DIR=/tmp/omp-dev/agent PIPA_OMP_ARGS="--model fake/fake-model" ./bin/pipa /tmp/some-project
```

See `tools/fakemodel/main.go` for the messages it understands.

## Recording a test scenario

The frontend tests replay recordings of real omp sessions. To add one:

1. Build pipa (`wails3 build`) and start the fake model in an empty agent folder:

   ```sh
   go run ./tools/fakemodel -agent-dir /tmp/pipa-rec/agent &
   ```

   For a scenario that needs omp settings (for example tool approvals), write them to `/tmp/pipa-rec/agent/config.yml` before opening the tab, e.g. `tools:\n  approvalMode: always-ask`.

2. Run pipa with recording on, in a throwaway project folder:

   ```sh
   mkdir -p /tmp/pipa-rec/proj
   PI_CODING_AGENT_DIR=/tmp/pipa-rec/agent PIPA_RECORD=/tmp/pipa-rec/out \
     PIPA_OMP_ARGS="--model fake/fake-model" ./bin/pipa /tmp/pipa-rec/proj
   ```

3. Play the scenario in one tab, then close the tab (or pipa). Each tab writes `/tmp/pipa-rec/out/<tab>-<time>.ndjson`: one line per frame from omp, plus lines with a `pipa` field for the commands the UI sent and their responses.

4. Clean it into a fixture:

   ```sh
   cd frontend
   node scripts/sanitize-recording.mjs /tmp/pipa-rec/out/tab-1-….ndjson my-scenario
   ```

   This writes `src/lib/__fixtures__/my-scenario.ndjson`, with the project, agent and home folders replaced by `/work/proj`, `/home/user/.omp/agent` and `/home/user`, your user and host names replaced, named omp profiles renamed `profile-1`, `profile-2`… (in their folders and in text), the system prompt, tool dump, environment fields and your own skills and commands removed, timestamps shifted and random IDs renumbered.

   If you have named omp profiles, pick the default profile when pipa asks: `PI_CODING_AGENT_DIR` moves only that one.

5. Check that nothing personal is left before committing, for example:

   ```sh
   grep -il -e "$(whoami)" -e "$(hostname)" -e AppData -e ':\\\\Users' -e ':/Users' src/lib/__fixtures__/*.ndjson   # no output
   grep -oh '/home/[^"\\/ ]*' src/lib/__fixtures__/*.ndjson | sort -u   # only /home/user
   ```

6. Add assertions for it in `src/lib/transcript.test.ts` and `src/lib/tab.test.ts`. The streaming consistency tests pick up every fixture automatically.

## A long conversation

`frontend/scripts/long-session.mjs` writes a large, realistic session (by default 500 exchanges with shell output, edit diffs, big code blocks, Mermaid diagrams, images and subagents) for checking that long conversations stay fast:

```sh
go run ./tools/fakemodel -agent-dir /tmp/pipa-long/agent &
cd frontend && node scripts/long-session.mjs /tmp/pipa-long/agent /tmp/pipa-long/proj 500
PI_CODING_AGENT_DIR=/tmp/pipa-long/agent PIPA_OMP_ARGS="--model fake/fake-model" ./bin/pipa /tmp/pipa-long/proj
```

Its replies use the fake model, so the conversation reopens and can go on.

With `--sessions <n>` it writes many sessions instead (by default of 5 to 145 exchanges, without subagent transcripts, over five folders), for measuring the conversation list and the search across conversations:

```sh
cd frontend && node scripts/long-session.mjs /tmp/pipa-many/agent /tmp/pipa-many/proj --sessions 2000
```

Two thousand sessions of the default length take about 3 GB.

## UI strings

Every user-visible string goes through `t('key')`. Add each new key to both `frontend/src/lib/locales/en.ts` (the reference) and `frontend/src/lib/locales/pt-BR.ts`; `svelte-check` reports missing keys.

## Before opening a PR

```sh
go vet ./...
go test ./...
cd frontend && npm run check && npm test
```
