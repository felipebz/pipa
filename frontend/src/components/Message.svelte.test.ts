// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { flushSync, mount, unmount } from 'svelte'

vi.mock('../lib/i18n.svelte', () => ({
  t: (key: string, params?: Record<string, unknown>) => (/^message\.(rate|took)/.test(key) ? `${key} ${Object.values(params ?? {}).join(' ')}` : key),
  tn: (key: string) => key,
  has: () => false,
  i18n: { locale: 'en' },
}))
vi.mock('../lib/bridge', () => ({ call: vi.fn(), svc: { ExistingFiles: async () => [] }, errorText: String }))

import Message from './Message.svelte'
import { svc } from '../lib/bridge'
import { addShell, applyEvent, fromHistory, newTranscript, settleShell, type Msg } from '../lib/transcript'
import { SessionTree } from '../lib/branches'
import type { TabState } from '../lib/tab.svelte'

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
})

function typing(content: unknown[], streaming = true) {
  const msg: Msg = { key: 'a1', role: 'assistant', streaming, content }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  return document.querySelector('.typing') !== null
}

test('a reply still thinking without text, after the tools it called, shows it is working', () => {
  const tool = { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: 'a.go' } }
  expect(typing([{ type: 'thinking', thinking: '', thinkingSignature: 'enc' }])).toBe(true)
  unmount(app!)
  expect(typing([{ type: 'text', text: 'Reading.' }, tool, { type: 'thinking', thinking: '' }])).toBe(true)
  unmount(app!)
  expect(typing([{ type: 'text', text: '' }])).toBe(true)
  unmount(app!)
  expect(typing([])).toBe(true)
})

test('no indicator once the last block shows something, or the reply ended', () => {
  expect(typing([{ type: 'thinking', thinking: 'The user wants' }])).toBe(false)
  unmount(app!)
  expect(typing([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'Done' }])).toBe(false)
  unmount(app!)
  expect(typing([{ type: 'toolCall', id: 'c1', name: 'read', partialJson: '{"pa' }])).toBe(false)
  unmount(app!)
  expect(typing([{ type: 'thinking', thinking: '' }], false)).toBe(false)
})

// A request passed from /btw: a bubble of its own on the user's side, which
// starts a turn as a prompt does (retry, fork, branches) but is not edited.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8Dwn4GBgeE/AwMAG/sE/MH+itMAAAAASUVORK5CYII='
function request(content: unknown, tab?: Partial<TabState>) {
  const msg: Msg = { key: 'c1', role: 'custom', customType: 'btw-inject', attribution: 'user', display: true, timestamp: 3000, streaming: false, content }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab: tab as TabState } })
  flushSync()
}
const tree = new SessionTree(
  [
    { id: 'u1', type: 'message', time: '1', role: 'user', msgTime: 1000, attribution: 'user' },
    { id: 'a1', parentId: 'u1', type: 'message', time: '2', role: 'assistant', msgTime: 2000 },
    { id: 'c1', parentId: 'a1', type: 'custom_message', time: '3', role: 'custom', msgTime: 3000, attribution: 'user', customType: 'btw-inject' },
    { id: 'u2', parentId: 'a1', type: 'message', time: '4', role: 'user', msgTime: 4000, attribution: 'user' },
  ],
  'c1',
)

test('a request from /btw shows its label and Markdown, never as a notice', () => {
  request('Check `src/app.go` and **then** the tests.')
  expect(document.querySelector('.sys')).toBeNull()
  expect(document.querySelector('.prompt.btw .from')?.textContent).toContain('btw.fromAside')
  expect(document.querySelector('.prompt.btw strong')?.textContent).toBe('then')
  expect(document.querySelector('.prompt.btw .shots')).toBeNull()
})

test('its images show below the text, as a prompt’s do', () => {
  request([
    { type: 'text', text: 'Look at this' },
    { type: 'image', data: PNG, mimeType: 'image/png' },
  ])
  expect(document.querySelector('.prompt.btw .md')?.textContent?.trim()).toBe('Look at this')
  const img = document.querySelector<HTMLImageElement>('.prompt.btw .shots.below img')
  expect(img?.src).toBe(`data:image/png;base64,${PNG}`)
})

test('in a tab: the label opens the /btw panel, and it retries, forks and switches branches without an edit', () => {
  const tab = { tree, branchBlock: null, sideRequest: null, retry: vi.fn(), switchBranch: vi.fn() } as unknown as TabState
  request('Pause and check the tests', tab)
  ;(document.querySelector('.prompt.btw button.from') as HTMLElement).click()
  expect(tab.sideRequest).toBe('btw')
  const actions = [...document.querySelectorAll('.uactions .hover button')].map((b) => b.textContent)
  expect(actions).toEqual(['branch.retry', 'branch.fork'])
  ;(document.querySelectorAll('.uactions .hover button')[0] as HTMLElement).click()
  expect(tab.retry).toHaveBeenCalledOnce()
  // The retried prompt is the other branch at the same reply.
  expect(document.querySelector('.sibs')?.textContent).toContain('1/2')
  ;(document.querySelector('.sibs button[aria-label="branch.next"]') as HTMLElement).click()
  expect(tab.switchBranch).toHaveBeenCalledWith('u2')
})

test('a reply cut short offers to try again in its note alone, not while omp works', () => {
  const tab = $state({ tree, branchBlock: null, retryNote: 'n1', busy: false, retryTurn: vi.fn() }) as unknown as TabState
  const msg: Msg = { key: 'n1', role: 'error', streaming: false, content: 'cut short' }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab } })
  const again = () => document.querySelector<HTMLButtonElement>('.note button')
  expect(again()?.textContent).toBe('cut.retry')
  again()!.click()
  expect(tab.retryTurn).toHaveBeenCalledOnce()
  tab.busy = true
  flushSync()
  expect(again()).toBeNull()
  tab.busy = false
  tab.retryNote = 'n2'
  flushSync()
  expect(again()).toBeNull()
})

test('copy says "copied" only once the clipboard has the text, and says it failed when not', async () => {
  let finish: (ok: boolean) => void = () => {}
  const writeText = vi.fn(() => new Promise<void>((resolve, reject) => (finish = (ok) => (ok ? resolve() : reject(new Error('denied'))))))
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const msg: Msg = { key: 'a1', role: 'assistant', streaming: false, stopReason: 'stop', content: [{ type: 'text', text: 'the answer' }] }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  const button = () => document.querySelector<HTMLButtonElement>('.meta .chip')!

  button().click()
  flushSync()
  expect(writeText).toHaveBeenCalledWith('the answer')
  expect(button().textContent).toBe('button.copy')
  finish(true)
  await Promise.resolve()
  await Promise.resolve()
  flushSync()
  expect(button().textContent).toBe('button.copied')

  button().click()
  finish(false)
  await Promise.resolve()
  await Promise.resolve()
  flushSync()
  expect(button().textContent).toBe('button.copyFailed')
  expect(button().title).toBe('denied')
})

// A / command omp ran itself: the command as the user's, its output under it as Markdown.
// (happy-dom's DOMPurify drops the tag of the first element: the outputs start with text.)
function command(msg: Partial<Msg>) {
  const full: Msg = { key: 'n1', role: 'command', streaming: false, content: '', ...msg }
  app = mount(Message, { target: document.body, props: { msg: full, transcript: newTranscript() } })
  flushSync()
}

test('a command omp ran shows what was typed, in mono, over its output as Markdown; only code blocks stay mono', () => {
  command({ command: '/changelog last', content: 'Changelog\n## [19.8.4]\n- `edit` keeps blank lines\n\n```sh\nomp update\n```' })
  expect(document.querySelector('.user .prompt.slash.mono')?.textContent).toBe('/changelog last')
  const out = document.querySelector('.note.command.out.linked')!
  expect(out.classList.contains('mono')).toBe(false)
  expect(out.querySelector('h2')?.textContent).toBe('[19.8.4]')
  expect(out.querySelector('li code')?.textContent).toBe('edit')
  expect(out.querySelector('pre code')?.textContent).toBe('omp update')
  expect(out.querySelector('.more')).toBeNull()
})

test('a command without output shows alone; an output nobody typed a command for shows alone, its lines kept', () => {
  command({ command: '/fast' })
  expect(document.querySelector('.prompt.slash')?.textContent).toBe('/fast')
  expect(document.querySelector('.note.command')).toBeNull()
  unmount(app!)
  command({ content: 'Session: 01a\nTitle: demo\nCWD: /tmp' })
  expect(document.querySelector('.prompt.slash')).toBeNull()
  expect(document.querySelector('.note.command.out')?.classList.contains('linked')).toBe(false)
  // Each line of the output stays a line.
  expect(document.querySelectorAll('.note.command.out br')).toHaveLength(2)
})

test('a long output starts folded, the start showing; "show all" unfolds it and holds when it comes back', () => {
  const content = ['Tools', ...Array.from({ length: 40 }, (_, i) => `- tool${i}`)].join('\n')
  const transcript = newTranscript()
  const msg: Msg = { key: 'n2', role: 'command', command: '/tools', streaming: false, content }
  app = mount(Message, { target: document.body, props: { msg, transcript } })
  flushSync()
  const out = () => document.querySelector('.note.command.out')!
  const more = () => out().querySelector<HTMLButtonElement>('.more')!
  expect(out().classList.contains('folded')).toBe(true)
  expect(out().textContent).toContain('tool0')
  expect(more().textContent).toBe('message.showAll')
  more().click()
  flushSync()
  expect(out().classList.contains('folded')).toBe(false)
  expect(more().textContent).toBe('message.showLess')
  unmount(app)
  app = mount(Message, { target: document.body, props: { msg, transcript } })
  flushSync()
  expect(out().classList.contains('folded')).toBe(false)
})

test('a skill the user invoked shows as "Skill: <name>", folded, not as a notice', () => {
  const msg: Msg = { key: 's1', role: 'custom', customType: 'skill-prompt', skill: 'release-notes', attribution: 'user', streaming: false, content: '[IMPORTANT: User invoked the "release-notes" skill]' }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  const d = document.querySelector('details.sys.skill')!
  expect(d.querySelector('summary')?.textContent).toBe('message.skill')
  expect(d.hasAttribute('open')).toBe(false)
})

test('a prompt marks the magic keywords omp applied to it, where they stand as prose; not one it sent no notice for', () => {
  const text = 'ultrathink this; `ultrathink` is code and chillax was off'
  const shown = (keywords?: string[]) => {
    const msg: Msg = { key: 'u1', role: 'user', attribution: 'user', streaming: false, content: [{ type: 'text', text }], keywords }
    app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
    flushSync()
    const out = [document.querySelector('.prompt')!.textContent, ...[...document.querySelectorAll('.prompt .magic')].map((m) => `${m.textContent} ${m.getAttribute('title')}`)]
    unmount(app)
    app = null
    return out
  }
  expect(shown(['ultrathink'])).toEqual(['ultrathink this; ultrathink is code and chillax was off', 'ultrathink magic.applied'])
  expect(shown()).toEqual(['ultrathink this; ultrathink is code and chillax was off'])
})

test('an advisor card: a line per note, the severity as a badge, the blocker standing out, the advisor named and the age of a late note', () => {
  const msg: Msg = {
    key: 'v1',
    role: 'custom',
    customType: 'advisor',
    display: true,
    streaming: false,
    content: '<advisory severity="blocker">hidden from the card</advisory>',
    advisor: [
      { note: 'The retry loop has no cap: **bound it**.', severity: 'blocker', advisor: 'reliability' },
      { note: 'Consider a table for the cases.', severity: 'concern', turnsAgo: 2 },
      { note: 'Rename it.', severity: 'nit' },
      { note: 'A note with no severity.' },
    ],
  }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  const notes = [...document.querySelectorAll('.advisor .adv-note')]
  expect(notes.map((n) => [...n.classList].filter((c) => c !== 'adv-note' && !c.startsWith('svelte-'))[0])).toEqual(['blocker', 'concern', 'nit', 'none'])
  expect(notes.map((n) => n.querySelector('.sev')?.textContent ?? null)).toEqual(['advisor.severity.blocker', 'advisor.severity.concern', 'advisor.severity.nit', null])
  expect(notes[0].querySelector('.adv-who')?.textContent).toBe('reliability')
  expect(notes[1].querySelector('.adv-meta')?.textContent).toContain('advisor.turnsAgo')
  // The text is Markdown; what is for the model is not shown.
  expect(notes[0].querySelector('.adv-text strong')?.textContent).toBe('bound it')
  expect(document.querySelector('.advisor')?.textContent).not.toContain('hidden from the card')
  // The header counts them, the blockers apart.
  expect(document.querySelector('.adv-head')?.textContent).toContain('advisor.notes')
  expect(document.querySelector('.adv-head .sev.blocker')?.textContent).toBe('advisor.blockers')
  // It is not the generic fold of a system notice.
  expect(document.querySelector('details.sys')).toBeNull()
})

test('an advisor card with only nits has no blocker count', () => {
  const msg: Msg = { key: 'v2', role: 'custom', customType: 'advisor', display: true, streaming: false, content: '', advisor: [{ note: 'Rename it.', severity: 'nit' }] }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  expect(document.querySelector('.adv-head .sev')).toBeNull()
})

// A shell command of the user's (! in the composer): the same card live and when the conversation reopens.
function shellCard(msg: Msg, tab?: Partial<TabState>) {
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab: tab as TabState } })
  flushSync()
  return document.body.innerHTML
}

test('a shell command shows its command, output, exit code and the out-of-context mark', () => {
  const t = newTranscript()
  const key = addShell(t, 'make build', true)
  settleShell(t, key, { output: 'boom\n', exitCode: 2, cancelled: false, truncated: true })
  const html = shellCard(t.messages[0])
  expect(document.querySelector('.shell .cmd')?.textContent).toBe('make build')
  expect(document.querySelector('.shell-out')?.textContent).toBe('boom')
  expect(html).toContain('tool.exitCode')
  expect(html).toContain('shell.truncated')
  expect(html).toContain('shell.excluded')
  expect(html).not.toContain('shell.cancelled')
  expect(html).not.toContain('shell.noOutput')
})

test('a shell command that printed nothing says so, and has nothing to copy', () => {
  const t = newTranscript()
  settleShell(t, addShell(t, 'true', false), { output: '\n', exitCode: 0, cancelled: false, truncated: false })
  const html = shellCard(t.messages[0])
  expect(html).toContain('shell.noOutput')
  expect(document.querySelector('.shell .ok')).not.toBeNull()
  expect(html).not.toContain('button.copy')
})

test('the web addresses a shell command prints are links; Copy takes the output as it is', async () => {
  const writeText = vi.fn(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  try {
    const t = newTranscript()
    settleShell(t, addShell(t, 'git push', false), { output: 'Sign in: https://ex.com/a?b=c&d=e.\n  done\n', exitCode: 0, cancelled: false, truncated: false })
    shellCard(t.messages[0])
    expect(document.querySelector('.shell-out a')?.getAttribute('href')).toBe('https://ex.com/a?b=c&d=e')
    expect(document.querySelector('.shell-out')?.textContent).toBe('Sign in: https://ex.com/a?b=c&d=e.\n  done')
    ;[...document.querySelectorAll('button')].find((b) => b.textContent === 'message.copy')!.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('Sign in: https://ex.com/a?b=c&d=e.\n  done'))
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a running shell command counts its time, and says after a while that the output comes at the end; then how long it took', () => {
  vi.useFakeTimers()
  try {
    const t = newTranscript()
    const key = addShell(t, 'sleep 5', false)
    shellCard(t.messages[0])
    expect(document.querySelector('.live')?.textContent).toBe('0s')
    expect(document.body.innerHTML).not.toContain('shell.outputLater')
    vi.advanceTimersByTime(4000)
    flushSync()
    expect(document.querySelector('.live')?.textContent).toBe('4s')
    expect(document.body.innerHTML).toContain('shell.outputLater')
    unmount(app!)
    vi.advanceTimersByTime(1000)
    settleShell(t, key, { output: 'x', exitCode: 0, cancelled: false, truncated: false })
    shellCard(t.messages[0])
    expect(document.querySelector('.time')?.textContent).toBe('5.0s')
  } finally {
    vi.useRealTimers()
  }
})

test('a shell command omp stopped at its time limit does not read as cancelled by the user', () => {
  const t = newTranscript()
  settleShell(t, addShell(t, 'npm run dev', false), { output: '', cancelled: true, timedOut: true, truncated: false })
  const html = shellCard(t.messages[0])
  expect(html).toContain('shell.timedOut')
  expect(html).not.toContain('shell.cancelled')
})

test('a shell command reopened from the session looks as it did live, but for the time it took, which omp does not record', () => {
  const result = { output: 'a\nb\n', exitCode: 1, cancelled: false, truncated: false }
  const live = newTranscript()
  settleShell(live, addShell(live, 'false', false), result)
  const saved = fromHistory([{ role: 'bashExecution', command: 'false', ...result, timestamp: 1 }])
  const render = (m: Msg) => {
    const out = shellCard({ ...m, key: 'x', timestamp: undefined })
    unmount(app!)
    app = null
    return out.replace(/<span class="time[^>]*>[^<]*<\/span>/, '')
  }
  expect(render(saved.messages[0])).toBe(render(live.messages[0]))
})

test('a running shell command offers Cancel, which asks omp to abort it; a cancelled one says so', () => {
  const abortShell = vi.fn()
  const t = newTranscript()
  const key = addShell(t, 'sleep 60', false)
  shellCard(t.messages[0], { abortShell })
  const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent === 'shell.cancel')!
  cancel.click()
  expect(abortShell).toHaveBeenCalledOnce()
  unmount(app!)
  app = null
  settleShell(t, key, { output: '', cancelled: true, truncated: false })
  const html = shellCard(t.messages[0], { abortShell })
  expect(html).toContain('shell.cancelled')
  expect(html).not.toContain('shell.cancel<')
})

// The speed of a reply, after its tokens: from what omp's message says of it.
const answer = (over: Record<string, unknown> = {}) => ({
  role: 'assistant', content: [{ type: 'text', text: 'the answer' }], model: 'm', timestamp: 1000, stopReason: 'stop',
  usage: { input: 10, output: 820 }, duration: 13_200, ttft: 800, ...over,
})
function speed(msg: Msg) {
  if (app) unmount(app)
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript() } })
  flushSync()
  return document.querySelector<HTMLElement>('.facts .rate')
}
const reopened = (over?: Record<string, unknown>) => speed(fromHistory([answer(over)]).messages[0])

test('a reply shows its speed right after its tokens once it ended, live and reopened alike', () => {
  const live = newTranscript()
  applyEvent(live, { type: 'message_start', messageId: 'a', message: { ...answer(), content: [] } })
  applyEvent(live, { type: 'message_update', messageId: 'a', message: answer() }, true)
  expect(speed(live.messages[0])).toBeNull()
  applyEvent(live, { type: 'message_end', messageId: 'a', message: answer() })
  for (const el of [speed(live.messages[0]), reopened()]) {
    expect(el?.textContent).toBe('· message.rate 62')
    expect(el?.title).toBe('message.tookFirst 13s 800ms')
    expect(el?.previousElementSibling?.textContent).toBe('· message.tokens')
  }
})

test('without the time to its first token, the hint gives the duration alone', () => {
  expect(reopened({ ttft: undefined })?.title).toBe('message.took 13s')
})

test.each([
  ['without a duration', { duration: undefined }],
  ['too short to tell', { duration: 99 }],
  ['without tokens', { usage: { output: 0 } }],
  ['interrupted', { stopReason: 'aborted' }],
  ['ended by an error', { stopReason: 'error' }],
])('a reply %s shows no speed, and keeps the rest of its line', (_name, over) => {
  expect(reopened(over)).toBeNull()
  expect(document.querySelector('.facts .model')?.textContent).toBe('m')
  expect(document.querySelector('.facts time')).not.toBeNull()
})

test('a prompt shows when it was sent, live and reopened, before its actions; one without a time shows none', () => {
  const sent = new Date(2025, 0, 3, 8, 5).getTime()
  const prompt = { role: 'user', content: 'question', timestamp: sent }
  const live = newTranscript()
  applyEvent(live, { type: 'message_start', messageId: 'u', message: prompt })
  applyEvent(live, { type: 'message_end', messageId: 'u', message: prompt })
  const tab = { tree: { entryOf: () => 'e1', siblings: () => null, label: () => undefined }, branchBlock: null } as unknown as TabState
  const show = (msg: Msg, tab?: TabState) => {
    if (app) unmount(app)
    app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab } })
    flushSync()
    return document.querySelector<HTMLTimeElement>('.uactions time')
  }
  for (const msg of [live.messages[0], fromHistory([prompt]).messages[0]]) {
    const time = show(msg, tab)
    expect(time?.dateTime).toBe(new Date(sent).toISOString())
    expect(time?.textContent).toContain('2025')
    expect(time?.title).toBe(new Date(sent).toLocaleString('en'))
    expect(time?.nextElementSibling?.textContent).toBe('branch.edit')
  }
  // In a subagent's transcript, or before its entry is known: the time alone.
  expect(show(fromHistory([prompt]).messages[0])).not.toBeNull()
  expect(document.querySelector('.uactions button')).toBeNull()
  expect(show(fromHistory([{ role: 'user', content: 'question' }]).messages[0], tab)).toBeNull()
  expect(document.querySelectorAll('.uactions button')).toHaveLength(3)
})

test('a pull request mentioned shows its number, and its title once known: then a click opens its page', () => {
  const opened: string[] = []
  vi.mocked(svc).OpenURL = (async (url: string) => void opened.push(url)) as never
  const item = (url: string) => (url === 'pr://12' ? { title: 'Fix <b>it</b>', url: 'https://github.com/o/r/pull/12' } : undefined)
  const text = 'see pr://12 and issue://7'
  const msg: Msg = { key: 'u9', role: 'user', streaming: false, content: text, mentions: [{ url: 'pr://12', name: '#12' }, { url: 'issue://7', name: '#7' }] }
  app = mount(Message, { target: document.body, props: { msg, transcript: newTranscript(), tab: { tree, forge: { item } } as unknown as TabState } })
  flushSync()
  const [known, other] = document.querySelectorAll<HTMLElement>('.mdl')
  expect([known.textContent, known.getAttribute('role'), other.textContent, other.getAttribute('role'), other.title]).toEqual(['#12', 'link', '#7', null, '#7'])
  known.click()
  other.click()
  expect(opened).toEqual(['https://github.com/o/r/pull/12'])
})
