// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, tick, unmount } from 'svelte'

// FileDiff answers when the test says: each call waits for its file's diff.
const go = vi.hoisted(() => {
  const pending = new Map<string, (d: { text: string; binary: boolean; tooLarge: boolean; print?: string }) => void>()
  /** each patch copied, as the files it holds */
  const copies: string[][] = []
  const svc = {
    FileDiff: vi.fn((_tab: string, _repo: string, path: string) => new Promise((resolve) => pending.set(path, resolve))),
    ExistingFiles: async () => [],
    CopyPatch: vi.fn(async (_tab: string, files: { repo: string; paths: string[] }[]) => void copies.push(files.flatMap((f) => f.paths))),
    Changes: vi.fn(),
    RevertFile: vi.fn(async () => {}),
  }
  return { pending, copies, svc }
})
vi.mock('../lib/bridge', () => ({ svc: go.svc, errorText: String }))
vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string, n: number) => `${key} ${n}`,
  has: () => false,
  i18n: { locale: 'en' },
}))

import ChangesPanel from './ChangesPanel.svelte'
import type { TabState } from '../lib/tab.svelte'
import { changesTab, type ChangesPanelTab } from '../lib/__fixtures__/changesTab'
import { mergeRepos, type ChangedFile, type ChangeList } from '../lib/changes'
import { ChangeTracker } from '../lib/changes.svelte'
import { newTranscript } from '../lib/transcript'

const mountPanel = (tab: ChangesPanelTab) => mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, listWidth: 220, diffWidth: 320, onClose: () => {} } })

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  go.pending.clear()
})

async function settle() {
  for (let i = 0; i < 5; i++) {
    await tick()
    await new Promise((r) => setTimeout(r, 0))
  }
  flushSync()
}

const file = (path: string): ChangedFile => ({ path, status: 'modified', staged: false, unstaged: true, binary: false, stamp: '1', added: 1, deleted: 1 })
const unified = (path: string, before: string, after: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-${before}\n+${after}\n`

test('a file chosen next shows nothing of the one before, until its own diff is read', async () => {
  const files = [file('a.go'), file('b.py')]
  const tab = changesTab({ changes: { status: { repo: true, root: '/w', prefix: '', files }, shown: files } })
  app = mountPanel(tab)
  flushSync()
  const pick = (name: string) => [...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes(name))!.click()
  const view = () => document.querySelector('.view')!

  pick('a.go')
  await settle()
  go.pending.get('a.go')!({ text: unified('a.go', 'func old() {}', 'func run() {}'), binary: false, tooLarge: false })
  await settle()
  expect(view().querySelector('.diff')?.textContent).toContain('func run() {}')
  expect(view().querySelector('.diff .hljs-keyword')?.textContent).toBe('func')

  pick('b.py')
  await settle()
  // b.py's diff is still on its way: a.go's is not shown under b.py's name.
  expect(view().querySelector('header')?.textContent).toContain('b.py')
  expect(view().querySelector('.diff')).toBeNull()
  expect(view().querySelector('.loading')).not.toBeNull()

  go.pending.get('b.py')!({ text: unified('b.py', 'x = 1', 'def run(): pass'), binary: false, tooLarge: false })
  await settle()
  expect(view().querySelector('.diff')?.textContent).toContain('def run(): pass')
  expect(view().querySelector('.diff')?.textContent).not.toContain('func')
  expect(view().querySelector('.diff .hljs-keyword')?.textContent).toBe('def')
})

test('the file and its diff open come back with the tab', async () => {
  const files = [file('a.go'), file('b.py')]
  const tab = changesTab({ changes: { status: { repo: true, root: '/w', prefix: '', files }, shown: files } })
  app = mountPanel(tab)
  flushSync()
  ;[...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes('b.py'))!.click()
  flushSync()
  go.pending.get('b.py')!({ text: unified('b.py', 'x = 1', 'x = 2'), binary: false, tooLarge: false })
  await settle()
  // Another tab shows, then this one again: a new panel on the same tab.
  unmount(app)
  app = mountPanel(tab)
  await settle()
  go.pending.get('b.py')?.({ text: unified('b.py', 'x = 1', 'x = 2'), binary: false, tooLarge: false })
  await settle()
  expect(document.querySelector('.file.on')?.textContent).toContain('b.py')
  expect(document.querySelector('.diff')?.textContent).toContain('x = 2')
})

const noRepoTab = (status: NonNullable<ChangesPanelTab['changes']['status']>) => changesTab({ changes: { status } })

test('git unavailable and no repository say different things; the first offers its error and a retry', async () => {
  const broken = noRepoTab({ repo: false, root: '', prefix: '', files: [], gitError: 'exec: "git": executable file not found in $PATH' })
  app = mountPanel(broken)
  flushSync()
  const note = document.querySelector('.git-error')!
  expect(note.textContent).toContain('changes.noGit')
  expect(note.textContent).not.toContain('changes.noRepo')
  expect(note.querySelector('details pre')?.textContent).toBe('exec: "git": executable file not found in $PATH')
  note.querySelector<HTMLButtonElement>('.link')!.click()
  expect(broken.changes.read).toHaveBeenCalledOnce()
  unmount(app)

  app = mountPanel(noRepoTab({ repo: false, root: '', prefix: '', files: [] }))
  flushSync()
  expect(document.querySelector('.git-error')).toBeNull()
  expect(document.querySelector('.note')?.textContent).toBe('changes.noRepo')
})

test("a repository whose own config runs commands lists them and trusts what it listed; one under the folder, clean, is listed for it", async () => {
  const commands = ['core.fsmonitor=./hook', 'filter.x.clean=./clean']
  const tab = changesTab({ changes: { status: { repo: true, root: '/w', prefix: '', files: [], untrusted: commands } } })
  app = mountPanel(tab)
  flushSync()
  const note = () => document.querySelector('.untrusted')
  expect([...note()!.querySelectorAll('li')].map((l) => l.textContent)).toEqual(commands)
  note()!.querySelector<HTMLButtonElement>('button')!.click()
  await settle()
  expect(tab.changes.trust).toHaveBeenCalledWith('', commands)
  unmount(app)

  const list = mergeRepos({ repo: false, root: '', prefix: '', files: [], repos: [{ dir: 'vendor/x', root: '/w/vendor/x', branch: 'main', files: [], untrusted: commands }] }, '/w')
  const nestedTab = changesTab({ changes: { status: list, shown: list.files } })
  app = mountPanel(nestedTab)
  flushSync()
  expect(document.querySelector('.list .section .sname')?.textContent).toBe('vendor/x')
  note()!.querySelector<HTMLButtonElement>('button')!.click()
  await settle()
  expect(nestedTab.changes.trust).toHaveBeenCalledWith('vendor/x', commands)
})

test('with the filter on: a file named by a write and one changed during a bash run are listed, the bash one with its command; one changed outside any tool stays apart, and is copied only when chosen', async () => {
  go.copies.length = 0
  const files = [file('gen.go'), file('notes.md')]
  const tab = $state(
    changesTab({
      changes: {
        status: { repo: true, root: '/w', prefix: '', files: [...files, file('user.txt')] },
        shown: files,
        during: [file('user.txt')],
        touched: new Set(['notes.md']),
        toolWritten: new Map([['gen.go', 'go generate ./...']]),
        replyWritten: new Set(['user.txt']),
        touchedOnly: true,
      },
    }),
  )
  app = mountPanel(tab)
  flushSync()
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes(name))
  const copy = () => document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!
  const include = () => document.querySelector<HTMLInputElement>('.others-group input[type="checkbox"]')!

  expect(row('notes.md')?.querySelector('.agent')).not.toBeNull()
  expect(row('gen.go')?.querySelector('.by-tool')?.getAttribute('title')).toBe('changes.byTool {"tool":"go generate ./..."}')
  // Outside any tool: not listed, only counted under the list.
  expect(row('user.txt')).toBeUndefined()
  const others = document.querySelector<HTMLButtonElement>('.others')!
  expect(others.textContent).toContain('changes.others 1')
  expect(copy().textContent?.trim()).toBe('changes.copyListed 2')

  // Shown, it stands apart with its hollow mark, and the patch still leaves it out.
  others.click()
  flushSync()
  expect(document.querySelector('.others-group')?.contains(row('user.txt')!)).toBe(true)
  expect(row('user.txt')?.querySelector('.during')).not.toBeNull()
  expect(include().checked).toBe(false)
  expect(copy().textContent?.trim()).toBe('changes.copyListed 2')
  // Chosen, the button counts it; left out again, it does not.
  include().click()
  flushSync()
  expect(copy().textContent?.trim()).toBe('changes.copyListed 3')
  include().click()
  flushSync()
  copy().click()
  await settle()
  expect(go.copies.at(-1)).toEqual(['gen.go', 'notes.md'])

  include().click()
  flushSync()
  copy().click()
  await settle()
  expect(go.copies.at(-1)).toEqual(['gen.go', 'notes.md', 'user.txt'])
})

test('the count beside the title is what the patch copies; the legend says what the marks mean; a file changed during a run or the reply says so beside its name and when reverting', async () => {
  go.copies.length = 0
  const files = [file('gen.go'), file('notes.md')]
  const tab = $state(
    changesTab({
      changes: {
        status: { repo: true, root: '/w', prefix: '', files: [...files, file('user.txt')] },
        shown: files,
        during: [file('user.txt')],
        touched: new Set(['notes.md']),
        toolWritten: new Map([['gen.go', 'go generate ./...']]),
        replyWritten: new Set(['user.txt']),
        touchedOnly: true,
      },
    }),
  )
  app = mountPanel(tab)
  flushSync()
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes(name))!
  const count = () => document.querySelector('.side header .small')?.textContent
  const label = () => document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!.textContent?.trim()
  const others = () => document.querySelector<HTMLButtonElement>('.others')!
  const include = () => document.querySelector<HTMLInputElement>('.others-group input[type="checkbox"]')!
  const click = (e: HTMLElement) => (e.click(), flushSync())

  expect([count(), label()]).toEqual(['2', 'changes.copyListed 2'])
  click(others())
  click(include())
  expect([count(), label()]).toEqual(['3', 'changes.copyListed 3'])
  // Folded away, the others leave the patch, and the count with them.
  click(others())
  expect([count(), label()]).toEqual(['2', 'changes.copyListed 2'])
  click(others())
  expect([count(), label()]).toEqual(['3', 'changes.copyListed 3'])
  // What the button copies is what the count said.
  click(document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!)
  await settle()
  expect(go.copies.at(-1)).toEqual(['gen.go', 'notes.md', 'user.txt'])

  // Each mark, with what it means in words, without hovering.
  const legend = [...document.querySelectorAll('.legend > span')].map((s) => [s.querySelector('.from')?.classList[1], s.textContent?.trim()])
  expect(legend).toEqual([
    ['agent', 'changes.legendTouched'],
    ['by-tool', 'changes.legendTool'],
    ['during', 'changes.legendDuring'],
  ])

  const origin = () => document.querySelector('.view .origin')?.textContent?.trim()
  const revertNote = () => {
    click(document.querySelector<HTMLButtonElement>('.view button[aria-label="changes.revert"]')!)
    const note = document.querySelector('.confirm .confirm-note')?.textContent?.trim()
    click([...document.querySelectorAll<HTMLButtonElement>('.confirm .btn')].find((b) => b.textContent === 'changes.cancel')!)
    return note
  }
  click(row('gen.go'))
  expect(origin()).toBe('changes.byTool {"tool":"go generate ./..."}')
  expect(revertNote()).toBe('changes.revertNoteTool {"tool":"go generate ./..."}')
  click(row('user.txt'))
  expect(origin()).toBe('changes.duringShort')
  expect(revertNote()).toBe('changes.revertNoteDuring')
  // Named by a tool call: nothing to warn about.
  click(row('notes.md'))
  expect(origin()).toBeUndefined()
  expect(revertNote()).toBeUndefined()
})

describe('a folder of several repositories', () => {
  const nested = (): ChangeList =>
    mergeRepos(
      {
        repo: false,
        root: '',
        prefix: '',
        files: [],
        repos: [
          { dir: 'tools/cli', root: '/w/tools/cli', branch: 'feature/x', files: [file('src/Main.kt')] },
          { dir: 'site', root: '/w/site', branch: 'main', files: [] },
          { dir: 'zpa', root: '/w/zpa', branch: 'main', files: [file('src/A.kt'), file('build.gradle.kts')] },
        ],
      },
      '/w',
    )
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('.list .file')]
  const row = (name: string) => rows().find((b) => b.querySelector('.fname')?.textContent === name)!
  const sections = () =>
    [...document.querySelectorAll<HTMLButtonElement>('.list .section')].map((s) => [s.querySelector('.sname')?.textContent, s.querySelector('.branch')?.textContent ?? '', s.querySelector('.count')?.textContent])
  const headerCount = () => document.querySelector('.side header .small')?.textContent

  test('lists a group per repository with changes, with its folder, branch and count, then the agent\'s edits outside them; a clean one is left out', async () => {
    const status = nested()
    const tab = $state(changesTab({ changes: { status, shown: status.files, agentFiles: new Map([['/w/notes.md', [{ kind: '+', num: '1', text: 'x' }]]]) } }))
    app = mountPanel(tab)
    flushSync()

    expect(sections()).toEqual([
      ['tools/cli', 'feature/x', '1'],
      ['zpa', 'main', '2'],
      ['changes.outside', '', '1'],
    ])
    // Folders read from the repository's top.
    expect([...document.querySelectorAll('.list .dir')].map((d) => d.textContent)).toEqual(['src/', 'src/'])
    expect(headerCount()).toBe('4')
    expect(rows()).toHaveLength(4)

    // Folded, a group keeps its header and hides its files.
    const zpa = document.querySelectorAll<HTMLButtonElement>('.list .section')[1]
    zpa.click()
    flushSync()
    expect(zpa.getAttribute('aria-expanded')).toBe('false')
    expect(rows().map((r) => r.querySelector('.fname')?.textContent)).toEqual(['Main.kt', 'notes.md'])
    zpa.click()
    flushSync()

    // A repository's file is read and copied through its own git.
    row('A.kt').click()
    await settle()
    expect(go.svc.FileDiff).toHaveBeenLastCalledWith('tab-1', 'zpa', 'src/A.kt')
    document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!.click()
    await settle()
    expect(go.svc.CopyPatch).toHaveBeenLastCalledWith('tab-1', [
      { repo: 'tools/cli', paths: ['src/Main.kt'] },
      { repo: 'zpa', paths: ['build.gradle.kts', 'src/A.kt'] },
    ])

    // The agent's edit outside them shows its own diff, with nothing to copy or revert.
    row('notes.md').click()
    await settle()
    expect(document.querySelector('.view .diff')?.textContent).toContain('x')
    expect(document.querySelector('.view button[aria-label="changes.revert"]')).toBeNull()
    expect(document.querySelector('.view button[aria-label="changes.copyFilePatch"]')).toBeNull()
  })

  test('a repository of its own inside one is one entry, the folder, with nothing to diff, copy or revert', async () => {
    const status = mergeRepos(
      { repo: false, root: '', prefix: '', files: [], repos: [{ dir: 'atlas', root: '/w/atlas', branch: 'main', files: [file('AGENTS.md'), { ...file('readers/inner'), status: 'untracked', nested: true, added: 0, deleted: 0 }] }] },
      '/w',
    )
    const tab = $state(changesTab({ changes: { status, shown: status.files } }))
    app = mountPanel(tab)
    flushSync()
    const inner = row('inner/')
    expect(inner.textContent).toContain('changes.innerRepo')
    go.svc.FileDiff.mockClear()
    inner.click()
    await settle()
    expect(go.svc.FileDiff).not.toHaveBeenCalled()
    expect(document.querySelector('.view .body')?.textContent).toContain('changes.innerRepoNote')
    expect(document.querySelector('.view button[aria-label="changes.revert"]')).toBeNull()
    expect(document.querySelector('.view button[aria-label="changes.copyFilePatch"]')).toBeNull()
    document.querySelector<HTMLButtonElement>('button[title="changes.copyAllHint"]')!.click()
    await settle()
    expect(go.svc.CopyPatch).toHaveBeenLastCalledWith('tab-1', [{ repo: 'atlas', paths: ['AGENTS.md'] }])
  })

  test('the header counts what the panel lists: git\'s files in the repositories, and the agent\'s edits outside them only', async () => {
    const tr = newTranscript()
    const edit = (id: string, path: string) => (tr.tools[id] = { id, name: 'write', args: { path, content: 'x\n' }, status: 'done', result: { details: { resolvedPath: path } } })
    // Committed already: git shows nothing for it, nor does the panel.
    edit('a', '/w/zpa/src/Old.kt')
    edit('b', '/w/notes.md')
    // omp's own places are not files.
    edit('c', 'proc://bg_1/kill')
    go.svc.Changes.mockResolvedValue({
      repo: false,
      root: '',
      prefix: '',
      files: [],
      repos: [
        { dir: 'zpa', root: '/w/zpa', branch: 'main', files: [file('src/A.kt')] },
        { dir: 'site', root: '/w/site', branch: 'main', files: [] },
      ],
    })
    const changes = new ChangeTracker({ id: 'tab-1', cwd: () => '/w', working: () => false, dormant: () => false, transcripts: () => [tr], dirs: () => [] })
    await changes.read()
    const tab = { ...changesTab(), changes } as unknown as ChangesPanelTab
    app = mountPanel(tab)
    flushSync()

    expect(rows().map((r) => r.querySelector('.fname')?.textContent)).toEqual(['A.kt', 'notes.md'])
    expect(changes.count).toBe(2)
    expect(headerCount()).toBe('2')

    // Reverting goes to the file's repository.
    row('A.kt').click()
    await settle()
    document.querySelector<HTMLButtonElement>('.view button[aria-label="changes.revert"]')!.click()
    flushSync()
    go.pending.get('src/A.kt')!({ text: unified('src/A.kt', 'a', 'b'), binary: false, tooLarge: false, print: 'p-zpa' })
    await settle()
    ;[...document.querySelectorAll<HTMLButtonElement>('.confirm .btn')].find((b) => b.textContent === 'changes.revert')!.click()
    await settle()
    expect(go.svc.RevertFile).toHaveBeenCalledWith('tab-1', 'zpa', 'src/A.kt', 'p-zpa')
  })
})

describe('with folders added to the conversation', () => {
  const LIB = '/home/me/libs/core'
  const status = (over: Partial<ChangeList> = {}): ChangeList =>
    mergeRepos(
      {
        repo: true,
        root: '/home/me/app',
        branch: 'main',
        prefix: '',
        files: [file('src/a.go')],
        repos: [
          { dir: LIB, outside: true, root: LIB, branch: 'dev', files: [file('src/b.go'), file('src/c.go')] },
          { dir: '/srv/clean', outside: true, root: '/srv/clean', branch: 'main', files: [] },
        ],
        ...over,
      },
      '/home/me/app',
    )
  const show = (tab: ChangesPanelTab) => {
    app = mount(ChangesPanel, { target: document.body, props: { tab: { ...tab, cwd: '/home/me/app' } as unknown as TabState, home: '/home/me', listWidth: 220, diffWidth: 320, onClose: () => {} } })
    flushSync()
  }
  const names = () => [...document.querySelectorAll('.list .section')].map((s) => (s.querySelector('.sdir')?.textContent ?? '') + s.querySelector('.sname')?.textContent + ' ' + (s.querySelector('.branch')?.textContent ?? '') + ' ' + s.querySelector('.count')?.textContent)
  const row = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.list .file')].find((b) => b.querySelector('.fname')?.textContent === name)!
  const copyAll = () => document.querySelector<HTMLButtonElement>('.side header button[title="changes.copyOwnHint"]')
  const copyOf = (section: number) => document.querySelectorAll('.list .section-row')[section].querySelector<HTMLButtonElement>('.btn')

  test("each repository has its group, the tab's own first; the list's patch is the tab's, and each other has its own", async () => {
    const list = status()
    show(changesTab({ changes: { status: list, shown: list.files, agentFiles: new Map([['/tmp/x.sh', [{ kind: '+', num: '1', text: 'ls' }]]]) } }))
    expect(names()).toEqual(['~/app main 1', '~/libs/core dev 2', 'changes.outside  1'])
    // Folders from each repository's top; one of the agent's own edits, in full.
    expect([...document.querySelectorAll('.list .dir')].map((d) => d.textContent)).toEqual(['src/', 'src/', '/tmp/'])
    expect(document.querySelector('.side header .small')?.textContent).toBe('4')

    expect(copyAll()?.textContent?.trim()).toBe('changes.copyListed 1')
    copyAll()!.click()
    await settle()
    expect(go.svc.CopyPatch).toHaveBeenLastCalledWith('tab-1', [{ repo: '', paths: ['src/a.go'] }])
    expect([copyOf(0), copyOf(2)]).toEqual([null, null])
    expect(copyOf(1)?.title).toContain(`"dir":"${LIB}"`)
    copyOf(1)!.click()
    await settle()
    expect(go.svc.CopyPatch).toHaveBeenLastCalledWith('tab-1', [{ repo: LIB, paths: ['src/b.go', 'src/c.go'] }])

    row('b.go').click()
    await settle()
    expect(go.svc.FileDiff).toHaveBeenLastCalledWith('tab-1', LIB, 'src/b.go')
    document.querySelector<HTMLButtonElement>('.view button[aria-label="changes.copyFilePatch"]')!.click()
    await settle()
    expect(go.svc.CopyPatch).toHaveBeenLastCalledWith('tab-1', [{ repo: LIB, paths: ['src/b.go'] }])
  })

  test("the filter keeps the agent's files of the added folders too, with their marks; the others are apart, and join their repository's patch only when chosen", async () => {
    const list = status()
    const [a, b, c] = [`${LIB}/src/b.go`, `${LIB}/src/c.go`, 'src/a.go'].map((p) => list.files.find((f) => f.path === p)!)
    const tab = $state(
      changesTab({
        changes: { status: list, shown: [a], during: [b, c], toolWritten: new Map([[a.path, 'make gen']]), replyWritten: new Set([b.path, c.path]), touchedOnly: true, showDuring: true },
      }),
    )
    show(tab)
    expect(names()).toEqual(['~/libs/core dev 1'])
    expect(row('b.go').querySelector('.by-tool')?.getAttribute('title')).toBe('changes.byTool {"tool":"make gen"}')
    expect(copyAll()).toBeNull()
    expect(copyOf(0)?.getAttribute('aria-label')).toBe('changes.copyListed 1')
    document.querySelector<HTMLInputElement>('.others-group input[type="checkbox"]')!.click()
    flushSync()
    expect(copyOf(0)?.getAttribute('aria-label')).toBe('changes.copyListed 2')
    expect(copyAll()?.textContent?.trim()).toBe('changes.copyListed 1')
  })

  test('a repository whose config runs commands is trusted by its key, the tab\'s own by none', async () => {
    const list = status({ untrusted: ['core.fsmonitor=./own'], repos: [{ dir: LIB, outside: true, root: LIB, branch: 'dev', files: [], untrusted: ['core.fsmonitor=./lib'] }] })
    const tab = changesTab({ changes: { status: list, shown: list.files } })
    show(tab)
    const notes = [...document.querySelectorAll('.untrusted')]
    expect(notes.map((n) => n.querySelector('li')?.textContent)).toEqual(['core.fsmonitor=./own', 'core.fsmonitor=./lib'])
    for (const n of notes) n.querySelector<HTMLButtonElement>('button')!.click()
    await settle()
    expect(vi.mocked(tab.changes.trust).mock.calls).toEqual([
      ['', ['core.fsmonitor=./own']],
      [LIB, ['core.fsmonitor=./lib']],
    ])
  })

  test("without one, an edit outside the repository joins the list as a group, with its own diff, and the repository's files stay as they were", async () => {
    const tr = newTranscript()
    const write = (id: string, path: string) => (tr.tools[id] = { id, name: 'write', args: { path, content: 'x\n' }, status: 'done', result: { details: { resolvedPath: path } } })
    write('in', '/home/me/app/src/a.go')
    // Committed since: git tells nothing of it, and it is git's to tell.
    write('done', '/home/me/app/old.go')
    write('out', '/home/me/notes.md')
    go.svc.Changes.mockResolvedValue({ repo: true, root: '/home/me/app', branch: 'main', prefix: '', files: [file('src/a.go')] })
    const changes = new ChangeTracker({ id: 'tab-1', cwd: () => '/home/me/app', working: () => false, dormant: () => false, transcripts: () => [tr], dirs: () => [] })
    await changes.read()
    show({ ...changesTab(), changes } as unknown as ChangesPanelTab)
    expect(names()).toEqual(['changes.outside  1'])
    expect([...document.querySelectorAll('.list .fname')].map((f) => f.textContent)).toEqual(['a.go', 'notes.md'])
    expect(row('a.go').closest('.group')).toBeNull()
    expect(changes.count).toBe(2)
    row('notes.md').click()
    await settle()
    expect(document.querySelector('.view .diff')?.textContent).toContain('x')
    expect(document.querySelector('.view button[aria-label="changes.revert"]')).toBeNull()
  })
})

describe('reverting what was shown', () => {
  const confirmButton = () => [...document.querySelectorAll<HTMLButtonElement>('.confirm .btn')].find((b) => b.textContent === 'changes.revert')!

  test('a file that changed since its diff was shown is not reverted: the diff is read again, the note says so and the confirmation stays', async () => {
    go.svc.Changes.mockResolvedValue({ repo: true, root: '/w', prefix: '', files: [file('a.go')], repos: [] })
    const changes = new ChangeTracker({ id: 'tab-1', cwd: () => '/w', working: () => false, dormant: () => false, transcripts: () => [newTranscript()], dirs: () => [] })
    await changes.read()
    app = mountPanel({ ...changesTab(), changes } as unknown as ChangesPanelTab)
    flushSync()
    ;[...document.querySelectorAll<HTMLElement>('.file')].find((b) => b.textContent?.includes('a.go'))!.click()
    await settle()
    go.pending.get('a.go')!({ text: unified('a.go', 'one', 'two'), binary: false, tooLarge: false, print: 'first' })
    await settle()
    document.querySelector<HTMLButtonElement>('.view button[aria-label="changes.revert"]')!.click()
    flushSync()
    expect(document.querySelector('.confirm')?.textContent).toContain('changes.confirmKeep')

    go.svc.RevertFile.mockRejectedValueOnce(new Error('the file changed since its diff was shown'))
    go.pending.clear()
    confirmButton().click()
    await settle()
    expect(go.svc.RevertFile).toHaveBeenLastCalledWith('tab-1', '', 'a.go', 'first')
    expect(document.querySelector('.view [role="alert"]')?.textContent).toBe('changes.revertStale')
    expect(document.querySelector('.confirm')).not.toBeNull()
    // Its diff was asked for again; the next revert is of what that one shows.
    expect(go.pending.has('a.go')).toBe(true)
    go.pending.get('a.go')!({ text: unified('a.go', 'one', 'three'), binary: false, tooLarge: false, print: 'second' })
    await settle()
    confirmButton().click()
    await settle()
    expect(go.svc.RevertFile).toHaveBeenLastCalledWith('tab-1', '', 'a.go', 'second')
    expect(document.querySelector('.confirm')).toBeNull()
  })

  /** The panel with the diff of a file, whose Revert button was pressed. */
  async function ask(diff: Partial<{ text: string; binary: boolean; tooLarge: boolean }>, over: Partial<ChangedFile> = {}) {
    const files = [{ ...file('a.go'), ...over }]
    app = mountPanel(changesTab({ changes: { status: { repo: true, root: '/w', prefix: '', files }, shown: files } }))
    flushSync()
    document.querySelector<HTMLElement>('.file')!.click()
    await settle()
    go.pending.get('a.go')!({ text: '', binary: false, tooLarge: false, print: 'p', ...diff })
    await settle()
    document.querySelector<HTMLButtonElement>('.view button[aria-label="changes.revert"]')!.click()
    flushSync()
  }

  test.each([
    ['modified', { text: unified('a.go', 'one', 'two') }, 'changes.confirmRevert'],
    ['modified', { binary: true }, 'changes.confirmRevertUnseen'],
    ['modified', { tooLarge: true }, 'changes.confirmRevertUnseen'],
    ['untracked', { text: unified('a.go', '', 'two') }, 'changes.confirmTrash'],
    ['untracked', { binary: true }, 'changes.confirmTrashUnseen'],
  ] as const)('a file %s, its diff %j: %s', async (status, diff, text) => {
    await ask(diff, { status })
    expect(document.querySelector('.confirm-text')?.textContent?.trim().split(' ')[0]).toBe(text)
  })
})

test('the commit button shows when a commit can be asked for, and is off while it cannot', async () => {
  const files = [file('a.go')]
  const changes = { status: { repo: true, root: '/w', prefix: '', files }, shown: files }
  const button = () => document.querySelector<HTMLButtonElement>('.side header button[aria-label="changes.commit"]')
  app = mountPanel(changesTab({ changes }))
  flushSync()
  expect(button()).toBeNull()
  unmount(app)
  app = mountPanel(changesTab({ changes, commitOffered: true, canCommit: false }))
  flushSync()
  expect(button()!.disabled).toBe(true)
  unmount(app)
})

describe('the commit asked for in the panel', () => {
  const press = (b: HTMLElement) => (b.focus(), b.click(), flushSync())
  const head = (name: string) => document.querySelector<HTMLButtonElement>(`.side > header button[aria-label^="${name}"]`)!
  const strip = () => document.querySelector('.confirm')
  const act = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('.confirm .btn')].find((b) => b.textContent === text)!
  const sends = (tab: ChangesPanelTab) => vi.mocked(tab.commit).mock.calls.length
  const files = [file('a.go'), file('b.go')]
  function show() {
    const tab = $state(changesTab({ changes: { status: { repo: true, root: '/w', prefix: '', files }, shown: files }, commitOffered: true }))
    app = mountPanel(tab)
    flushSync()
    press(head('changes.commit'))
    return tab
  }

  test('waits for a yes, with Cancel in focus, then is sent once', () => {
    const tab = show()
    expect([sends(tab), document.querySelector('.confirm-text')?.textContent, document.activeElement?.textContent]).toEqual([0, 'changes.confirmCommit', 'changes.cancel'])
    const yes = act('changes.commitYes')
    yes.click()
    yes.click()
    flushSync()
    expect([sends(tab), strip()]).toEqual([1, null])
  })

  test.each([
    ['Cancel', () => act('changes.cancel').click()],
    ['Esc', () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))],
  ])('%s sends nothing, and the focus goes back to the button', (_, cancel) => {
    const tab = show()
    cancel()
    flushSync()
    expect([strip(), sends(tab), document.activeElement]).toEqual([null, 0, head('changes.commit')])
  })

  test('the copy button copies, and the question goes', async () => {
    const tab = show()
    go.copies.length = 0
    press(head('changes.copyListed'))
    await settle()
    expect([go.copies, strip(), sends(tab)]).toEqual([[['a.go', 'b.go']], null, 0])
  })

  test.each<[string, (tab: ChangesPanelTab) => void, (tab: ChangesPanelTab) => void]>([
    ['the agent starts to work', (tab) => (tab.canCommit = false), (tab) => (tab.canCommit = true)],
    ['nothing is left to commit', (tab) => (tab.commitOffered = false), (tab) => (tab.commitOffered = true)],
    ['another conversation takes the place of this one', (tab) => (tab.transcript = newTranscript()), () => {}],
  ])('when %s the question goes, and does not come back', (_, change, back) => {
    const tab = show()
    change(tab)
    flushSync()
    expect(strip()).toBeNull()
    back(tab)
    flushSync()
    expect([strip(), sends(tab)]).toEqual([null, 0])
  })

  test('closed and shown again, as with another tab, the panel asks nothing', () => {
    const tab = show()
    unmount(app!)
    app = mountPanel(tab)
    flushSync()
    expect([strip(), sends(tab)]).toEqual([null, 0])
  })

  test('only one question at a time: of the commit, or of a file to revert', async () => {
    show()
    press([...document.querySelectorAll<HTMLElement>('.file')][0])
    await settle()
    go.pending.get('a.go')!({ text: unified('a.go', 'one', 'two'), binary: false, tooLarge: false, print: 'p' })
    await settle()
    const asked = () => [...document.querySelectorAll('.confirm')].map((c) => c.getAttribute('aria-labelledby'))
    press(document.querySelector<HTMLElement>('.view button[aria-label="changes.revert"]')!)
    expect(asked()).toEqual(['confirm-revert'])
    press(head('changes.commit'))
    expect([asked(), document.activeElement?.textContent]).toEqual([['confirm-commit'], 'changes.cancel'])
    press(document.querySelector<HTMLElement>('.view button[aria-label="changes.revert"]')!)
    expect([asked(), document.activeElement?.textContent]).toEqual([['confirm-revert'], 'changes.cancel'])
  })
})
