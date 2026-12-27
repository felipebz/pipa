import { describe, expect, it, vi } from 'vitest'
import { askOutcome, editPaths, editPreview, evalCells, findResult, firstChange, newLineAt, parseDiff, parsePartialJson, pathListing, resultImages, selectorLine, shellSteps, splitCommand, toolArgs, toolSummary, withoutSelector } from './tools'
import { parseUnified } from './changes'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key, tn: (key: string) => key, has: () => false }))

describe('parsePartialJson', () => {
  it('reads arguments the model is still writing', () => {
    const full = JSON.stringify({ input: '@@:open a.cs\n@@:find\n\tvar s = "x\\"y";\n', i: 2, tasks: [{ name: 'A', task: 'go' }] })
    // Every prefix parses, to an object that grows towards the whole.
    let last: unknown = {}
    for (let n = 1; n <= full.length; n++) {
      const got = parsePartialJson(full.slice(0, n))
      expect(got, full.slice(0, n)).toBeTypeOf('object')
      last = got
    }
    expect(last).toEqual(JSON.parse(full))
  })

  it('drops a member whose value has not begun, and keeps the string written so far', () => {
    expect(parsePartialJson('{"input":"@@:open a\\n@@:fi')).toEqual({ input: '@@:open a\n@@:fi' })
    expect(parsePartialJson('{"input":"x","pa')).toEqual({ input: 'x' })
    expect(parsePartialJson('{"input":"x","path":')).toEqual({ input: 'x' })
    expect(parsePartialJson('{"input":"a\\')).toEqual({ input: 'a' })
    expect(parsePartialJson('{"input":"a\\u00')).toEqual({ input: 'a' })
    expect(parsePartialJson('{"ok":tr')).toEqual({})
    expect(parsePartialJson('{"tasks":[{"name":"x","ta')).toEqual({ tasks: [{ name: 'x' }] })
  })
})

describe('editPreview', () => {
  it('shows an edit as a diff before omp applies it', () => {
    const input = [
      '@@:open src/a.ts',
      '@@:find',
      'const a = 1',
      '@@:rep',
      'const a = 2',
      '\\@@:open literal',
      '@@:find',
      'anchor()',
      '@@:before',
      'first()',
      '@@:open src/b.ts',
      '@@:find',
      'old()',
      '@@:rep',
      '',
    ].join('\n')
    expect(editPreview(input).map((l) => l.kind + l.text)).toEqual([
      '@src/a.ts',
      '-const a = 1',
      '+const a = 2',
      '+@@:open literal',
      '+first()',
      ' anchor()',
      '@src/b.ts',
      '-old()',
    ])
  })
})

describe('evalCells', () => {
  it('takes the cells omp reported, with output, failure and duration', () => {
    const details = {
      language: 'python',
      cells: [
        { index: 0, code: 'print(1)', language: 'python', title: 'one', output: '1\n', status: 'complete', exitCode: 0, durationMs: 12 },
        { index: 1, code: 'raise X', language: 'python', output: 'Traceback…', status: 'error', exitCode: 1, durationMs: 801 },
      ],
    }
    expect(evalCells({ code: 'ignored' }, details, 'combined')).toEqual([
      { code: 'print(1)', language: 'python', title: 'one', output: '1\n', failed: false, running: false, ms: 12 },
      { code: 'raise X', language: 'python', title: undefined, output: 'Traceback…', failed: true, running: false, ms: 801 },
    ])
  })

  it('falls back to the arguments before omp reported the cells', () => {
    expect(evalCells({ code: 'await tab.goto(url)', language: 'js', title: 'Open the page' }, undefined, '')).toEqual([
      { code: 'await tab.goto(url)', language: 'js', title: 'Open the page', output: '', failed: false, running: false },
    ])
  })

  it('heads the card with the title, else the first line of code', () => {
    expect(toolSummary('eval', { language: 'js', code: 'x', title: 'Take a screenshot' })).toBe('Take a screenshot')
    expect(toolSummary('eval', { language: 'js', code: '\n  const tab = browser.tab("mmd");\nawait 1' })).toBe('const tab = browser.tab("mmd");')
  })
})

describe('a goal call', () => {
  it('heads the card with the objective in a line, else with what it does', () => {
    expect(toolSummary('goal', { op: 'create', objective: '## Objective\nShip the **parser**\n\n## Boundaries\nparser/' })).toBe('Ship the parser')
    expect(toolSummary('goal', { op: 'complete' })).toBe('complete')
  })
})

describe('resultImages', () => {
  it('takes the images of a tool result, as omp sends a read of an image file', () => {
    const image = { type: 'image', mimeType: 'image/webp', data: 'UklGRg==' }
    const result = { content: [{ type: 'text', text: 'Read image file [image/png] (displayed as image/webp)' }, image] }
    expect(resultImages(result)).toEqual([image])
  })

  it('skips blocks that cannot be shown and results without content', () => {
    const result = { content: [{ type: 'image', mimeType: 'image/png', data: '' }, { type: 'image', data: 'x' }, null, 'text'] }
    expect(resultImages(result)).toEqual([])
    expect(resultImages(undefined)).toEqual([])
    expect(resultImages({ content: 'plain text' })).toEqual([])
  })
})

describe('findResult', () => {
  const stats = { listed: 59, judged: 59, filesRead: 20, filesVerified: 2, requests: 2, inputTokens: 19000, outputTokens: 1000, cost: 0.0004, apiMs: 638 }
  const hit = (rel: string, ranges: { start: number; end: number; p: number; snippet: string }[], truncated = false) => ({ rel, contentScore: 0.96, nameScore: 0.2, ranges, linesSeen: 914, truncated })

  it('lists the files, inside the folder searched, with their passages', () => {
    const r = findResult({
      cwd: 'D:\\work\\app',
      scopePath: 'src/',
      coverage: 'complete',
      stats,
      hits: [hit('src/pack/tela.pkb', [{ start: 1, end: 747, p: 0.96, snippet: 'PACKAGE BODY PACK_TELA IS' }, { start: 800, end: 800, p: 0.5, snippet: 'END;' }], true), hit('docs/a.md', [])],
      lexicalFallback: [{ rel: 'src/b.ts', line: 12, snippet: 'const x' }],
    })!
    expect(r.hits.map((h) => [h.path, h.dir, h.file, h.seen, h.partial])).toEqual([
      ['src/pack/tela.pkb', 'pack/', 'tela.pkb', 914, true],
      ['docs/a.md', 'docs/', 'a.md', 914, false],
    ])
    expect(r.hits[0].ranges).toEqual([
      { start: 1, lines: '1-747', snippet: 'PACKAGE BODY PACK_TELA IS' },
      { start: 800, lines: '800', snippet: 'END;' },
    ])
    expect(r.literal).toEqual([{ path: 'src/b.ts', dir: '', file: 'b.ts', line: 12, snippet: 'const x' }])
    expect(r.incomplete).toBeUndefined()
    expect([r.cwd, r.scope, r.listed, r.read, r.requests, r.tokens]).toEqual(['D:\\work\\app', 'src/', 59, 20, 2, 20000])
  })

  it('says how far a search went when it may have missed files', () => {
    expect(findResult({ coverage: 'complete', stats: { ...stats, filesVerified: 0 }, hits: [] })!.incomplete).toEqual({ kind: 'unverified', verified: 0, listed: 59 })
    expect(findResult({ coverage: 'complete', stats: { ...stats, filesVerified: 59 }, hits: [] })!.incomplete).toBeUndefined()
    expect(findResult({ coverage: 'partial', stats, hits: [hit('a', [])] })!.incomplete).toEqual({ kind: 'requests' })
    expect(findResult({ coverage: 'partial', timeout: { verified: 3, passages: 8 }, stats, hits: [hit('a', [])] })!.incomplete).toEqual({ kind: 'timeout', verified: 3, passages: 8 })
  })

  it('leaves to the text the searches that judged nothing', () => {
    expect(findResult({ coverage: 'unavailable', stats, hits: [] })).toBeUndefined()
    expect(findResult({ timeout: { verified: 0, passages: 4 }, stats, hits: [] })).toBeUndefined()
    expect(findResult({ stats: { ...stats, listed: 0 }, hits: [] })).toBeUndefined()
    expect(findResult(undefined)).toBeUndefined()
  })
})

describe('toolArgs', () => {
  it('leaves out what the header shows and what is unset', () => {
    const args = { case: true, gitignore: true, path: 'D:/src/a;D:/src/b', pattern: 'class A|class B', skip: null, limit: 0 }
    expect(toolArgs('grep', args)).toEqual([
      { key: 'case', value: '' },
      { key: 'gitignore', value: '' },
      { key: 'limit', value: '0' },
    ])
    expect(toolArgs('read', { path: 'D:/src/a.resx:10-20,40-42' })).toEqual([])
  })

  it('shows a list of strings as a list and anything else as JSON', () => {
    const args = { items: null, list: null, op: 'done', phase: null, task: ['CT01 — configuração', 'CT02 — matriz'] }
    expect(toolArgs('todo', args)).toEqual([
      { key: 'op', value: 'done' },
      { key: 'task', value: ['CT01 — configuração', 'CT02 — matriz'] },
    ])
    expect(toolArgs('todo', { op: 'init', list: [{ phase: 'Fix', items: ['a'] }] })).toEqual([
      { key: 'op', value: 'init' },
      { key: 'list', value: JSON.stringify([{ phase: 'Fix', items: ['a'] }], null, 2) },
    ])
  })

  it('leaves out the first string of an unknown tool, which its header shows', () => {
    expect(toolArgs('mcp__docs_search', { question: 'how', technologies: ['React'], limit: 5 })).toEqual([
      { key: 'technologies', value: ['React'] },
      { key: 'limit', value: '5' },
    ])
  })
})

describe('withoutSelector', () => {
  it('drops the lines read takes, keeping a Windows drive', () => {
    expect(withoutSelector('D:/src/Mensagem.resx:2053-2056,2161-2183')).toBe('D:/src/Mensagem.resx')
    expect(withoutSelector('a.ts:50')).toBe('a.ts')
    expect(withoutSelector('a.ts:-60')).toBe('a.ts')
    expect(withoutSelector('a.ts:50+150')).toBe('a.ts')
    expect(withoutSelector('a.ts:2-4:raw')).toBe('a.ts')
    expect(withoutSelector('a.ts:raw')).toBe('a.ts')
    expect(withoutSelector('a.ts:raw:2-4')).toBe('a.ts')
    expect(withoutSelector('C:/src/a.ts')).toBe('C:/src/a.ts')
  })
})

describe('pathListing', () => {
  it('reads a grep: folders, files, their lines and the gaps', () => {
    const text = [
      '# D:/src/Patio/',
      '## Tests/',
      '',
      '### Controller/Standard/',
      '#### CancelamentoTest.cs',
      '*28|        public void Preparar()',
      '...',
      ' 43|        [Test]',
      '*44|        public void Cancelar()',
      '',
      '### Lib/',
      '#### ConsultaTest.cs',
      '*20|        [Test]',
      '...',
      '',
      'More than 10 matches in Tests/Lib/ConsultaTest.cs; grep keeps the first 10 per file.',
    ].join('\n')
    expect(pathListing(text)).toEqual({
      groups: [
        {
          root: 'D:/src/Patio/',
          files: [
            {
              path: 'D:/src/Patio/Tests/Controller/Standard/CancelamentoTest.cs',
              dir: 'Tests/Controller/Standard/',
              file: 'CancelamentoTest.cs',
              lines: [
                { num: '28', text: '        public void Preparar()', match: true },
                null,
                { num: '43', text: '        [Test]', match: false },
                { num: '44', text: '        public void Cancelar()', match: true },
              ],
            },
            { path: 'D:/src/Patio/Tests/Lib/ConsultaTest.cs', dir: 'Tests/Lib/', file: 'ConsultaTest.cs', lines: [{ num: '20', text: '        [Test]', match: true }] },
          ],
        },
      ],
      notes: ['More than 10 matches in Tests/Lib/ConsultaTest.cs; grep keeps the first 10 per file.'],
    })
  })

  it('reads a glob: file names under their folders, in several roots', () => {
    const text = '# D:/src/Balanca/\n## View/\nTelaLogin.resx\nTelaLogin.cs\n## Tests/\nBalanca.Tests.csproj\n# D:/other/\nREADME.md\n\nShowing files 1-20 of 43. Use skip=20 for the next page.'
    const got = pathListing(text)!
    expect(got.groups.map((g) => [g.root, g.files.map((f) => f.dir + f.file)])).toEqual([
      ['D:/src/Balanca/', ['View/TelaLogin.resx', 'View/TelaLogin.cs', 'Tests/Balanca.Tests.csproj']],
      ['D:/other/', ['README.md']],
    ])
    expect(got.groups[0].files[0].path).toBe('D:/src/Balanca/View/TelaLogin.resx')
    expect(got.notes).toEqual(['Showing files 1-20 of 43. Use skip=20 for the next page.'])
  })

  it('takes the box-drawing bar too, and a relative root', () => {
    const got = pathListing('# Driver/\n## Sessao.cs\n *59│        login = Esperar();\n    │...\n*103│            return x;')!
    expect(got.groups[0].files[0]).toEqual({
      path: 'Driver/Sessao.cs',
      dir: '',
      file: 'Sessao.cs',
      lines: [{ num: '59', text: '        login = Esperar();', match: true }, null, { num: '103', text: '            return x;', match: true }],
    })
  })

  it('leaves a text without files as it is', () => {
    expect(pathListing('No matches found')).toBeUndefined()
    expect(pathListing('Path not found: D:/src/a.cs')).toBeUndefined()
  })
})

describe('the line a file opens at', () => {
  it('starts a read where its selector does', () => {
    expect(selectorLine('D:/src/Mensagem.resx:2053-2056,2161-2183')).toBe(2053)
    expect(selectorLine('a.ts:50+150')).toBe(50)
    expect(selectorLine('a.ts:12')).toBe(12)
    expect(selectorLine('a.ts:2-4:raw')).toBe(2)
    expect(selectorLine('a.ts:-60')).toBeUndefined()
    expect(selectorLine('a.ts:raw')).toBeUndefined()
    expect(selectorLine('C:/src/a.ts')).toBeUndefined()
  })

  it('takes a diff line to its place in the new file', () => {
    // omp's edit diff: removed lines keep the old numbers
    const lines = parseDiff([' 2|a', ' 3|b', '-4|old', '-5|old2', '+4|new', ' 5|c', '-9|gone'].join('\n'))
    expect(lines.map((_, i) => newLineAt(lines, i))).toEqual([2, 3, 4, 4, 4, 5, 6])
    expect(firstChange(lines)).toBe(4)
    expect(firstChange(parseDiff(' 1|a\n 2|b'))).toBeUndefined()
    // an edit not applied yet has no numbers
    expect(firstChange(editPreview('@@:open a.go\n@@:find\nx\n@@:rep\ny\n'))).toBeUndefined()
  })

  it('stops at a hunk header', () => {
    const lines = parseUnified('@@ -1,2 +1,1 @@\n a\n-b\n@@ -10,1 +9,1 @@\n z\n')
    const removed = lines.findIndex((l) => l.kind === '-')
    expect(newLineAt(lines, removed)).toBe(2)
  })
})

describe('a command that opens a heredoc', () => {
  // omp's trace for `python3 - <<'EOF' … EOF` then `cd .. && echo done | cat`: the pipeline's range ends with its first line.
  const script = "python3 - <<'EOF'\nprint('hi')\nx = 1\nEOF\ncd .. && echo done | cat"
  const timed = { state: 'ok', at: 1000, end_ns: 3000 }
  const trace = {
    script,
    units: [
      { at: 0, bytes: 39, nodes: [{ k: 'and_or', lo: 0, hi: 17, state: 'ok' }, { k: 'pipeline', lo: 0, hi: 17, state: 'ok' }, { k: 'simple', lo: 0, hi: 17, ...timed }] },
      {
        at: 40,
        bytes: 24,
        nodes: [
          { k: 'and_or', lo: 0, hi: 24, state: 'ok' },
          { k: 'pipeline', lo: 0, hi: 5, state: 'ok' },
          { k: 'simple', lo: 0, hi: 5, ...timed },
          { k: 'pipeline', lo: 9, hi: 24, state: 'ok' },
          { k: 'simple', lo: 9, hi: 18, ...timed },
          { k: 'simple', lo: 21, hi: 24, ...timed },
        ],
      },
    ],
  }

  it("shows the heredoc's body as part of its step, with the steps after it as they were", () => {
    const steps = shellSteps(trace, false)!
    expect(steps.map((s) => [s.text, s.joiner])).toEqual([
      ["python3 - <<'EOF'\nprint('hi')\nx = 1\nEOF", ''],
      ['cd ..', '&&'],
      ['echo done | cat', ''],
    ])
    expect(steps[0].ms).toBeCloseTo(0.002)
  })

  it('does the same without a trace', () => {
    expect(splitCommand(script)!.map((s) => s.text)).toEqual(["python3 - <<'EOF'\nprint('hi')\nx = 1\nEOF", 'cd ..', 'echo done | cat'])
  })

  it('counts bytes, not characters, in a body with accents', () => {
    const s = "cat <<EOF\nação ✓\nEOF\necho ok"
    const enc = new TextEncoder()
    const first = enc.encode("cat <<EOF\nação ✓\nEOF").length
    const t = {
      script: s,
      units: [
        { at: 0, bytes: first, nodes: [{ k: 'and_or', lo: 0, hi: 9, state: 'ok' }, { k: 'pipeline', lo: 0, hi: 9, state: 'ok' }] },
        { at: first + 1, bytes: 7, nodes: [{ k: 'and_or', lo: 0, hi: 7, state: 'ok' }, { k: 'pipeline', lo: 0, hi: 7, state: 'ok' }] },
      ],
    }
    expect(shellSteps(t, false)!.map((x) => x.text)).toEqual(['cat <<EOF\nação ✓\nEOF', 'echo ok'])
  })

  it('takes a tab-indented closing line for <<-, a quoted tag, and leaves here-strings, unclosed heredocs and ones that share their line alone', () => {
    const one = (script: string, hi: number) => shellSteps({ script, units: [{ at: 0, bytes: new TextEncoder().encode(script).length, nodes: [{ k: 'and_or', lo: 0, hi, state: 'ok' }, { k: 'pipeline', lo: 0, hi, state: 'ok' }] }] }, false)![0].text
    expect(one('cat <<-"END"\n\ta\n\tEND\n', 12)).toBe('cat <<-"END"\n\ta\n\tEND')
    expect(one('cat <<< hi\nnext', 10)).toBe('cat <<< hi')
    expect(one('cat <<EOF\nnever closed', 9)).toBe('cat <<EOF')
    expect(one('cat <<EOF && echo x\nbody\nEOF', 9)).toBe('cat <<EOF')
  })
})

describe('the file an edit names', () => {
  const hashline = '[frontend/src/lib/tools.ts#EDCF]\nPUT 1.=1:\n+x\n[docs/readme.md#3C4D]\nPUT >2:\n+- task\n'
  it('is read from whichever form the edit mode takes', () => {
    expect(editPaths({ input: '@@:open src/a.go\n@@:find\nx\n@@:rep\ny\n@@:open src/b.go\n' })).toEqual(['src/a.go', 'src/b.go'])
    expect(editPaths({ input: hashline })).toEqual(['frontend/src/lib/tools.ts', 'docs/readme.md'])
    expect(editPaths({ input: '*** Begin Patch\n*** Update File: src/a.go\n@@\n-x\n+y\n*** Add File: src/new file.go\n+z\n*** End Patch' })).toEqual(['src/a.go', 'src/new file.go'])
    expect(editPaths({ path: 'src/a.go', op: 'replace' })).toEqual(['src/a.go'])
  })

  it('is the one the card header shows, also from a hashline edit, and is not taken from the text being written', () => {
    expect(toolSummary('edit', { input: hashline })).toBe('frontend/src/lib/tools.ts')
    expect(toolSummary('edit', { input: '@@:open src/a.go\n@@:find\nx\n' })).toBe('src/a.go')
    // A bracketed line that is not a header (no tag), and a path the edit writes in a body line.
    expect(editPaths({ input: '[a list]\n+[b#1234] mentioned\n' })).toEqual([])
    expect(toolSummary('edit', { input: '' })).toBe('')
    expect(toolSummary('edit', {})).toBe('')
  })
})

describe('how a question to the user ended', () => {
  const result = (text: string, details?: unknown) => ({ content: [{ type: 'text', text }], details })
  it.each([
    ['waiting', 'running', undefined],
    ['answered', 'done', result('User answers:\n{}', { answers: [{ name: 'a', answer: 'x' }] })],
    // A form with an answer left blank was still answered.
    ['answered', 'done', result('User answers:\n{}', { answers: [] })],
    ['timedOut', 'done', result('The ask timed out before the user answered its required fields; no answer was given.', { answers: [], timedOut: true })],
    ['timedOutSent', 'done', result("No answer before the timeout; submitted the form's current values:\n{}", { answers: [{ name: 'a', answer: 'x' }], timedOut: true })],
    ['canceled', 'error', result('Ask tool was cancelled by the user')],
    ['interrupted', 'error', result('Ask input was cancelled')],
    // The conversation ended, or was opened again, with the question on screen.
    ['interrupted', 'error', undefined],
    ['interrupted', 'done', undefined],
    ['byMessage', 'error', result('Ask interrupted by message')],
    ['byMessagePartly', 'error', result('Ask interrupted by message. Answers the user gave before it:\n{}')],
    ['failed', 'error', result('Error: ask takes one `html` string holding a <form>.', { answers: [] })],
    // Forms omp refuses come back as a result.
    ['failed', 'done', result('Error: the form has no named controls.', { answers: [] })],
  ] as const)('%s: %s, %j', (how, status, r) => {
    expect(askOutcome({ status, result: r })).toBe(how)
  })
})
