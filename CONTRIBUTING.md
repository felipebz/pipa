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

## UI strings

Every user-visible string goes through `t('key')`. Add each new key to both `frontend/src/lib/locales/en.ts` (the reference) and `frontend/src/lib/locales/pt-BR.ts`; `svelte-check` reports missing keys.

## Before opening a PR

```sh
go vet ./...
go test ./...
cd frontend && npm run check
```
