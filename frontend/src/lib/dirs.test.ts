import { beforeEach, describe, expect, test, vi } from 'vitest'
import { call, svc } from './bridge'
import { changeNote, dirCommand, parseDirs } from './dirs'
import { TabState } from './tab.svelte'

vi.mock('./bridge', () => ({
  call: vi.fn(),
  svc: new Proxy({ Changes: async () => null, IndexDirs: async () => {} }, { get: (o, k) => Reflect.get(o, k) ?? (async () => null) }),
  errorText: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}))
vi.mock('./i18n.svelte', () => ({ t: (key: string) => key, tn: (key: string) => key, has: () => true, i18n: { locale: 'en' } }))

const listed = (...extra: string[]) => ['Workspace directories:', '  /work/app (working directory)', ...extra.map((d) => `  ${d}`)].join('\n')

describe("omp's list of folders", () => {
  test('the working directory alone, or with others after it, as they are written', () => {
    expect(parseDirs(listed())).toEqual({ main: '/work/app', extra: [] })
    // Spaces at the ends and in the middle, quotes, a backslash, and a name that reads as the mark of the first.
    const odd = ['/work/my lib', '/work/ edge ', '/work/a"b', '/work/c\\d', '/work/x (working directory)', 'C:\\src\\lib']
    expect(parseDirs(listed(...odd))).toEqual({ main: '/work/app', extra: odd })
    expect(parseDirs(listed('/work/lib') + '\n')?.extra).toEqual(['/work/lib'])
  })

  test('under what a change says of itself, which is told apart', () => {
    const text = `Added /work/lib.\n${listed('/work/lib')}`
    expect(parseDirs(text)?.extra).toEqual(['/work/lib'])
    expect(changeNote(text)).toBe('Added /work/lib.')
    expect(changeNote('Directory does not exist: /nope')).toBe('Directory does not exist: /nope')
  })

  test('any other text is no list', () => {
    for (const text of [
      '',
      'Workspace directories:',
      'Unknown command: /dirs',
      'Workspace directories:\n  /work/app',
      'Workspace directories:\n/work/app (working directory)',
      `${listed('/work/lib')}\nand something more`,
      `${listed()}\n  `,
      `one\ntwo\n${listed()}`,
    ])
      expect(parseDirs(text), JSON.stringify(text)).toBeNull()
  })
})

/** How omp reads the path of /add-dir and /remove-dir (shellPathArg). */
function ompReads(line: string): string {
  const arg = line.replace(/^\/\S+ /, '').trim()
  const quote = arg[0]
  if ((quote === '"' || quote === "'") && arg.length > 1 && arg.endsWith(quote)) return arg.slice(1, -1)
  return arg.replace(/\\(.)/g, '$1')
}

test.each(['/work/lib', '/work/my lib', '/work/ edge ', '/work/a"b', '/work/"all"', "/work/it's", '/work/c\\d', '/work/end\\', '/work/$HOME `x`', 'C:\\Program Files\\x'])(
  'the path goes in double quotes, and omp reads it back as it is: %s',
  (path) => {
    expect(dirCommand('add', path)).toBe(`/add-dir "${path}"`)
    expect(ompReads(dirCommand('add', path))).toBe(path)
    expect(ompReads(dirCommand('remove', path))).toBe(path)
  },
)

describe('the folders of a tab', () => {
  const COMMANDS = ['dirs', 'add-dir', 'remove-dir', 'handoff'].map((name) => ({ name, source: 'builtin' }))
  /** omp's side: its session, its folders, and what it answers a command with */
  let omp: { session: string; extra: string[]; answer: (line: string) => string }
  let tab: TabState
  const sent = () => vi.mocked(call).mock.calls.filter((c) => c[1] === 'prompt').map((c) => (c[2] as { message: string }).message)
  const settle = () => new Promise((r) => setTimeout(r, 30))
  const toasts = () => tab.toasts.map((x) => [x.level, x.text])

  beforeEach(() => {
    vi.clearAllMocks()
    omp = {
      session: 's1',
      extra: [],
      answer(line) {
        const path = ompReads(line)
        if (line === '/dirs') return listed(...this.extra)
        if (line.startsWith('/add-dir')) {
          if (path === '/nope') return 'Directory does not exist: /nope'
          this.extra = [...this.extra, path]
          return `Added ${path}.\n${listed(...this.extra)}`
        }
        this.extra = this.extra.filter((d) => d !== path)
        return `Removed ${path}.\n${listed(...this.extra)}`
      },
    }
    vi.mocked(call).mockImplementation((async (_id: string, command: string, params?: { message: string }) => {
      if (command === 'get_state') return { sessionId: omp.session, isSettled: true }
      if (command !== 'prompt') return null
      // The frames come in batches: behind the command's answer.
      const text = omp.answer(params!.message)
      setTimeout(() => tab.handle({ type: 'command_output', text }), 5)
      return { agentInvoked: false }
    }) as typeof call)
    tab = new TabState('t', '/work/app', {})
  })
  const opened = async () => {
    tab.handle({ type: 'available_commands_update', commands: COMMANDS })
    await tab.refresh(true)
    await settle()
  }

  test('are read once for the session, whichever comes first, it or the commands; and out of the conversation', async () => {
    omp.extra = ['/work/lib']
    await tab.refresh(true)
    await settle()
    // Not before the commands are known: an omp without /dirs would take it as a prompt.
    expect(sent()).toEqual([])
    tab.handle({ type: 'available_commands_update', commands: [{ name: 'plan' }] })
    expect(sent()).toEqual([])
    tab.handle({ type: 'available_commands_update', commands: COMMANDS })
    await tab.refresh()
    await settle()
    expect(sent()).toEqual(['/dirs'])
    expect(tab.dirs.list).toEqual({ main: '/work/app', extra: ['/work/lib'] })
    expect(tab.dirs.offered).toBe(true)
    expect(tab.transcript.messages).toEqual([])
  })

  test('are read again for another session, and for an omp that started again', async () => {
    omp.extra = ['/work/lib']
    await opened()
    omp.session = 's2'
    omp.extra = []
    await tab.refresh()
    await settle()
    expect(tab.dirs.extra).toEqual([])
    tab.onRestarting(1, 3, 'omp exited')
    expect(tab.dirs.list).toBeNull()
    expect(tab.dirs.block).toBe('goal.closed')
    omp.extra = ['/work/other']
    await tab.onRestarted({}, false)
    await settle()
    expect(tab.dirs.extra).toEqual(['/work/other'])
    expect(sent()).toEqual(['/dirs', '/dirs', '/dirs'])
  })

  test('stay as they are when the conversation moves, until omp says them again', async () => {
    omp.extra = ['/work/lib', '/work/wt']
    await opened()
    omp.extra = ['/work/lib']
    tab.handle({ type: 'message_start', message: { role: 'custom', customType: 'session-move', details: { fromCwd: '/work/app', cwd: '/work/wt' }, timestamp: 1 } })
    expect(tab.dirs.extra).toEqual(['/work/lib', '/work/wt'])
    // What the command that did it still has to say is not the folders'.
    tab.handle({ type: 'command_output', text: 'Moved to /work/wt.' })
    tab.handle({ type: 'command_output', text: 'Warning: a hook failed' })
    await settle()
    expect(tab.dirs.extra).toEqual(['/work/lib'])
    expect(tab.transcript.messages.map((m) => m.content).filter(Boolean)).toEqual(['Warning: a hook failed'])
  })

  test('an answer that is not the list shows nothing, neither folders nor a way to add one, nor the text', async () => {
    omp.answer = () => 'Something else'
    await opened()
    expect(tab.dirs.list).toBeNull()
    expect(tab.dirs.offered).toBe(false)
    expect(tab.transcript.messages).toEqual([])
    expect(toasts()).toEqual([])
  })

  test('one is added and removed, its path in quotes; omp\'s answer is a toast, without its list, and the folders are read again', async () => {
    await opened()
    await tab.dirs.add('/work/my lib')
    expect(tab.dirs.extra).toEqual(['/work/my lib'])
    await tab.dirs.remove('/work/my lib')
    expect(tab.dirs.extra).toEqual([])
    expect(sent()).toEqual(['/dirs', '/add-dir "/work/my lib"', '/dirs', '/remove-dir "/work/my lib"', '/dirs'])
    expect(toasts()).toEqual([
      ['info', 'Added /work/my lib.'],
      ['info', 'Removed /work/my lib.'],
    ])
    expect(tab.transcript.messages).toEqual([])
  })

  test('the changes are read again once the folders are others, and with them; not for a list that says the same', async () => {
    const refresh = vi.spyOn(tab.changes, 'refresh')
    await opened()
    expect(refresh).not.toHaveBeenCalled()
    const index = vi.spyOn(svc, 'IndexDirs')
    await tab.dirs.add('/work/lib')
    expect(refresh).toHaveBeenCalledOnce()
    // Its files are listed for @ mentions, and forgotten with it.
    expect(index).toHaveBeenLastCalledWith('t', ['/work/lib'])
    await tab.dirs.add('/nope')
    expect(refresh).toHaveBeenCalledOnce()
    const read = vi.spyOn(svc, 'Changes')
    await tab.changes.read()
    expect(read).toHaveBeenLastCalledWith('t', ['/work/lib'])
    await tab.dirs.remove('/work/lib')
    expect(refresh).toHaveBeenCalledTimes(2)
    expect(index).toHaveBeenLastCalledWith('t', [])
  })

  test("a refusal is a toast in omp's words, and the folders stay", async () => {
    omp.extra = ['/work/lib']
    await opened()
    await tab.dirs.add('/nope')
    expect(toasts()).toEqual([['warning', 'Directory does not exist: /nope']])
    expect(tab.dirs.extra).toEqual(['/work/lib'])
    expect(tab.dirs.changing).toBe(false)
  })

  test('one change at a time; during a reply none is offered, with the reason', async () => {
    await opened()
    expect(tab.dirs.block).toBeNull()
    const adding = tab.dirs.add('/work/a')
    expect(tab.dirs.changing).toBe(true)
    await tab.dirs.add('/work/b')
    await adding
    expect(tab.dirs.extra).toEqual(['/work/a'])
    tab.busy = true
    expect(tab.dirs.block).toBe('dirs.busy')
  })

  test('a command typed in the composer changes them too, and its output stays in the conversation', async () => {
    await opened()
    tab.handle({ type: 'command_output', text: `Added /work/lib.\n${listed('/work/lib')}` })
    expect(tab.dirs.extra).toEqual(['/work/lib'])
    expect(tab.transcript.messages).toHaveLength(1)
  })

  test("the output of a typed command that comes first is not taken for /dirs' own", async () => {
    // A typed command that starts another session: the tab asks for its folders while that command's output is still to come.
    await opened()
    let end!: (r: unknown) => void
    vi.mocked(call).mockImplementation(((_id: string, command: string, params?: { message: string }) => {
      if (command === 'get_state') return Promise.resolve({ sessionId: 's2', isSettled: true })
      if (command !== 'prompt') return Promise.resolve(null)
      return params!.message === '/dirs' ? Promise.resolve({ agentInvoked: false }) : new Promise((r) => (end = r))
    }) as typeof call)
    const typed = tab.send('/handoff')
    await tab.refresh()
    expect(sent()).toEqual(['/dirs', '/handoff', '/dirs'])
    tab.handle({ type: 'command_output', text: 'Handed off.' })
    tab.handle({ type: 'command_output', text: listed('/work/lib') })
    end({ agentInvoked: false })
    await typed
    await settle()
    expect(tab.dirs.extra).toEqual(['/work/lib'])
    expect(JSON.stringify(tab.transcript.messages)).toContain('Handed off.')
    expect(JSON.stringify(tab.transcript.messages)).not.toContain('Workspace directories')
  })
})
