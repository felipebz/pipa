// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
const svc = vi.hoisted(() => ({ ExistingFiles: async () => [], OpenInEditor: vi.fn(async () => {}), OpenURL: vi.fn(async () => {}) }))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc, errorText: String }))

import ApprovalPreview from './ApprovalPreview.svelte'
import Dialogs from './Dialogs.svelte'
import ToolCard from './ToolCard.svelte'
import { frames } from '../lib/__fixtures__/recordings'
import { approvalWaits } from '../lib/permission'
import type { ToolRun } from '../lib/transcript'
import type { TabState, UiRequest } from '../lib/tab.svelte'

/** The recorded calls and approval requests, by tool name. */
const starts = frames('approvals').filter((f) => f.type === 'tool_execution_start')
const requests = frames('approvals').filter((f) => f.type === 'extension_ui_request' && f.method === 'select') as unknown as UiRequest[]
function call(name: string): ToolRun {
  const f = starts.find((s) => s.toolName === name)!
  return { id: String(f.toolCallId), name, args: f.args, status: 'pending' }
}

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})
function show(component: any, props: Record<string, unknown>, context?: Map<unknown, unknown>) {
  app = mount(component, { target: document.body, props, context })
  flushSync()
  return (sel: string) => document.querySelector(sel)?.textContent ?? null
}

describe('approval preview', () => {
  test('edit: the diff the card shows', () => {
    const text = show(ApprovalPreview, { run: call('edit'), tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(text('.file')).toBe('notes.txt')
    expect(text('.dl.d .tx')).toContain('return "hello"')
    expect(text('.dl.a .tx')).toContain('return "hello, world"')
  })

  test('edit: the file and its lines open in the editor', () => {
    show(ApprovalPreview, { run: call('edit'), tab: { id: 'tab-1', host: '' }, cwd: '/work', onFail: () => {} })
    document.querySelector<HTMLButtonElement>('.file .open')!.click()
    expect(svc.OpenInEditor).toHaveBeenCalledWith('tab-1', '/work', 'notes.txt', 1, 0)
  })

  test("edit: one of omp's own places is plain text, as where its file is is not known yet", () => {
    const run: ToolRun = { id: 'e', name: 'edit', status: 'pending', args: { input: '[local://plan.md#A1B2]\nPUT 3.=3:\n+new\n' } }
    const text = show(ApprovalPreview, { run, tab: { id: 'tab-1', host: '' }, cwd: '/work', onFail: () => {} })
    expect(text('.file')).toBe('local://plan.md')
    expect(document.querySelector('.diff')).not.toBeNull()
    expect(document.querySelector('button')).toBeNull()
  })

  test('write: the path and the content', () => {
    const text = show(ApprovalPreview, { run: call('write'), tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(text('.file')).toBe('notes.txt')
    expect(text('pre.code')).toContain('func hello() string {')
  })

  test('bash: the whole command, wrapped, and where it runs', () => {
    const text = show(ApprovalPreview, { run: call('bash'), tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(text('.file')).toBe('permission.in {"dir":"/work"}')
    expect(text('pre.code.wrap')).toBe('$ ls -la && echo done')
  })

  test('a call inside eval: the request first, then the code it runs in', () => {
    const nested = requests.find((r) => r.parentToolCallId)!
    const text = show(ApprovalPreview, { run: call('eval'), nested: nested.title, tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(text('.asked pre')).toBe('Allow tool: write\nPath: inner.txt\nContent:\nfrom eval\n')
    expect(text('.asked + .label')).toBe('permission.inside {"tool":"eval"}')
    expect(text('pre.code')).toContain('await tool.write(')
  })

  test('task: a warning, then each subagent and its task as Markdown', () => {
    const text = show(ApprovalPreview, { run: call('task'), tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(text('.warn')).toBe('permission.taskWarning')
    expect(text('.label')).toBe('permission.taskContext')
    expect(text('.prose .md')?.trim()).toBe('Sample project for testing the GUI.')
    const tasks = [...document.querySelectorAll('.task')]
    expect(tasks).toHaveLength(1)
    expect(tasks[0].querySelector('.file')!.textContent!.replace(/\s+/g, ' ').trim()).toBe('ShellStep · task · permission.taskIn {"dir":"/work"}')
    expect(tasks[0].querySelector('.md')!.textContent!.trim()).toBe('run echo from-subagent')
    expect(document.querySelector('pre.code')).toBeNull()
  })

  test("task: a subagent's agent, model, effort and isolation, and its steps", () => {
    const run: ToolRun = {
      id: 't',
      name: 'task',
      status: 'pending',
      args: { tasks: [{ name: 'Fix', agent: 'implementer', model: 'fast', effort: 'hi', isolated: true, steps: ['Read **main.go**', 'Fix it'] }] },
    }
    show(ApprovalPreview, { run, tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(document.querySelector('.task .file')!.textContent!.replace(/\s+/g, ' ').trim()).toBe(
      'Fix · implementer · fast · permission.taskEffort {"effort":"hi"} · permission.taskIsolated',
    )
    // Rendered, not raw: the bold markers are gone. (happy-dom's sanitizer keeps only the text.)
    expect(document.querySelector('.task .md')!.textContent).toMatch(/Read main\.go\s+Fix it/)
  })

  test('other tools: their arguments', () => {
    const text = show(ApprovalPreview, { run: { id: 'r', name: 'browser', status: 'pending', args: { url: 'https://example.com' } }, tab: { id: 'tab-1', host: '' }, cwd: '/work' })
    expect(JSON.parse(text('pre.code')!)).toEqual({ url: 'https://example.com' })
  })
})

describe('approval dialog', () => {
  const tab = (req: UiRequest, run: ToolRun | null) =>
    ({
      ui: [req],
      title: 'My tab',
      tab: { id: 'tab-1', host: '' }, cwd: '/work',
      approvalTargetOf: () => (run ? { run, nested: false } : null),
      answer: vi.fn(),
      requestDrafts: new Map(),
    }) as unknown as TabState

  test('shows the preview above the same options, wider; answers as before', () => {
    const t = tab(requests[0], call('write'))
    const text = show(Dialogs, { tab: t })
    expect(document.querySelector('.dialog.wide .preview')).not.toBeNull()
    expect(text('.from')).toBe('permission.fromTab {"tab":"My tab"}')
    expect(text('.text')).toBe('Allow tool: write')
    const opts = [...document.querySelectorAll<HTMLButtonElement>('.opt span:not(.desc)')].map((s) => s.textContent)
    // omp's options, translated; the answer still sends its text.
    expect(requests[0].options).toEqual(['Approve', 'Approve write for this session', 'Deny'])
    expect(opts).toEqual(['dialog.opt.approve', 'dialog.opt.session {"what":"write"}', 'dialog.opt.deny'])
    document.querySelectorAll<HTMLButtonElement>('.opt')[2].click()
    expect(t.answer).toHaveBeenCalledWith(requests[0].id, { value: 'Deny' })
  })

  test('without a known call, as today', () => {
    const text = show(Dialogs, { tab: tab(requests[0], null) })
    expect(document.querySelector('.preview')).toBeNull()
    expect(document.querySelector('.dialog.wide')).toBeNull()
    expect(text('.text')).toBe(requests[0].title)
  })
})

describe('tool card', () => {
  test('points to the request that waits on it instead of showing the call again', () => {
    const run = call('bash')
    let waiting = true
    const reach = vi.fn()
    const text = show(ToolCard, { run }, new Map([[approvalWaits, { has: (id: string) => waiting && id === run.id, asking: () => false, reach, paused: () => false }]]))
    expect(text('.wait')).toBe('tool.awaitingApproval ↓')
    expect(document.querySelector('.tool.waiting')).not.toBeNull()
    expect(document.querySelector('.tool .kite.flying')).toBeNull()
    expect(document.querySelector('.tool .body')).toBeNull()
    document.querySelector<HTMLButtonElement>('.wait')!.click()
    expect(reach).toHaveBeenCalledOnce()
    unmount(app!)
    waiting = false
    app = null
    document.body.innerHTML = ''
    show(ToolCard, { run }, new Map([[approvalWaits, { has: () => waiting, asking: () => false, reach, paused: () => false }]]))
    expect(document.querySelector('.wait')).toBeNull()
  })
})
