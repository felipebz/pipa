import { describe, expect, it, vi } from 'vitest'
import { frames } from './__fixtures__/recordings'
import composite from './__fixtures__/bash-trace.json'
import { shellSteps, splitCommand, type ShellTrace, type TraceNode } from './tools'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key, tn: (key: string) => key, has: () => false }))

/** A unit of the script at byte offset at, holding one command that spans it. */
function unit(at: number, bytes: number, command: Partial<TraceNode>) {
  const span = { lo: 0, hi: bytes, state: command.state }
  return {
    at,
    bytes,
    nodes: [{ k: 'and_or', ...span }, { k: 'pipeline', ...span }, { k: 'simple', ...span, ...command }, { k: 'word', lo: 0, hi: 1, state: 'skipped' }],
  }
}

describe('shellSteps', () => {
  it('splits the recorded `echo hello world && ls` into its two commands', () => {
    const end = frames('bash').find((f) => f.type === 'tool_execution_end') as { result: { details: { trace: ShellTrace } } }
    const steps = shellSteps(end.result.details.trace, false)
    expect(steps?.map((s) => [s.text, s.joiner, s.state])).toEqual([
      ['echo hello world', '&&', 'ok'],
      ['ls', '', 'ok'],
    ])
    expect(steps?.every((s) => typeof s.ms === 'number' && s.ms > 0)).toBe(true)
  })

  it('splits a unit holding several lists, keeping loops and pipelines whole', () => {
    // Recorded from omp on Windows: the whole script came as one unit.
    const steps = shellSteps(composite as ShellTrace, false)
    expect(steps?.map((s) => [s.text, s.joiner, s.state, s.code])).toEqual([
      ['echo start', '&&', 'ok', undefined],
      ['sleep 2', '', 'ok', undefined],
      ['git status --short | grep -v "^??"', '', 'fail', 128],
      ['false', '&&', 'fail', 1],
      ['echo never', '', 'skipped', undefined],
      ['for i in $(seq 1 40); do echo "line $i"; done', '', 'ok', undefined],
      [`python -c "print('done')"`, '', 'ok', undefined],
    ])
    expect(Math.round(steps![1].ms! / 100)).toBe(20)
  })

  it('marks failed, skipped and pending units and keeps the failure code', () => {
    const trace: ShellTrace = {
      script: 'make test && deploy; echo done | tail -1',
      units: [
        unit(0, 9, { state: 'fail', st: 2, at: 0, end_ns: 1_500_000_000 }),
        unit(13, 6, { state: 'skipped' }),
        unit(21, 19, { state: 'pending' }),
      ],
    }
    expect(shellSteps(trace, true)).toEqual([
      { text: 'make test', joiner: '&&', state: 'fail', code: 2, ms: 1500 },
      { text: 'deploy', joiner: '', state: 'skipped' },
      { text: 'echo done | tail -1', joiner: '', state: 'pending' },
    ])
    // Once the call ended, a command that never started did not run.
    expect(shellSteps(trace, false)?.[2].state).toBe('skipped')
  })

  it('reads offsets as UTF-8 bytes and joins line continuations', () => {
    const script = 'echo "ação" || \\\nfalse'
    const first = new TextEncoder().encode('echo "ação"').length
    const trace: ShellTrace = { script, units: [unit(0, first, { state: 'ok' }), unit(first + 6, 5, { state: 'ok' })] }
    expect(shellSteps(trace, false)?.map((s) => [s.text, s.joiner])).toEqual([
      ['echo "ação"', '||'],
      ['false', ''],
    ])
  })

  it('is null without a trace or before omp parsed the script', () => {
    expect(shellSteps(undefined, true)).toBeNull()
    expect(shellSteps({ script: 'ls', units: [] }, true)).toBeNull()
    // Units outside the script text (a function body) are not commands of it.
    expect(shellSteps({ script: 'f', units: [{ at: null, bytes: 3, nodes: [] }] }, false)).toBeNull()
  })
})

describe('splitCommand', () => {
  const texts = (script: string) => splitCommand(script)?.map((s) => (s.joiner ? `${s.text} ${s.joiner}` : s.text))

  it('splits a long one-liner into its pipelines, not inside quotes or substitutions', () => {
    const script =
      ". ./env; dotnet build App.sln 2>&1 | grep -E ' error |ok' | sort -u; pwsh -c 'if (x) { exit 1 }' || exit 1; d=$(ls -td out/*/ | head -1); echo $d; jq -r '.a | \"\\(.b)s; \"' \"$d/r.json\" | sed -n '1,9p'"
    expect(texts(script)).toEqual([
      '. ./env',
      "dotnet build App.sln 2>&1 | grep -E ' error |ok' | sort -u",
      "pwsh -c 'if (x) { exit 1 }' ||",
      'exit 1',
      'd=$(ls -td out/*/ | head -1)',
      'echo $d',
      `jq -r '.a | "\\(.b)s; "' "$d/r.json" | sed -n '1,9p'`,
    ])
  })

  it('keeps loops, groups and heredocs whole and leaves comments out', () => {
    const script = [
      '# build first',
      'make && echo done',
      'for f in *.go; do gofmt -l "$f" | wc -l; done',
      '{ a; b; } > log &',
      'cat <<-EOF > x.txt',
      '\tline; with | ops',
      '\tEOF',
      'if [ -f x ]; then rm x; fi',
    ].join('\n')
    expect(texts(script)).toEqual([
      'make &&',
      'echo done',
      'for f in *.go; do gofmt -l "$f" | wc -l; done',
      '{ a; b; } > log &',
      'cat <<-EOF > x.txt\n\tline; with | ops\n\tEOF',
      'if [ -f x ]; then rm x; fi',
    ])
  })

  it('leaves a single command alone', () => {
    expect(splitCommand('git log --format="%h | %s" -n 3 2>&1')).toBeNull()
    expect(splitCommand('echo "a; b" # c && d')).toBeNull()
  })
})
