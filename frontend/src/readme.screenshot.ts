// The README's screenshot (docs/screenshot.png): the app as it opens on a
// conversation, replayed from a recording of the fake model's README scenario
// (tools/readme-scene) to the end of its turn: the file read, the edit, the
// tests run and the answer, with the composer whole. `npm run screenshot`
// checks the picture still matches; with `-u` (`npm run screenshot -- -u`) it
// writes it again. CI does both and opens a pull request when the picture
// changed (.github/workflows/screenshot.yml).
import { afterEach, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import './style.css'
import { recording, type Line } from './lib/__fixtures__/recordings'

const go = vi.hoisted(() => {
  const overrides: Record<string, (...args: any[]) => Promise<unknown>> = {}
  const svc = new Proxy(overrides, { get: (o, k: string) => (o[k] ??= async () => null) })
  const state = { call: async (_tab: string, _command: string): Promise<unknown> => null, frames: (_tab: string, _frames: unknown[]) => {} }
  return { overrides, svc, state }
})
vi.mock('./lib/bridge', () => {
  const off = () => () => {}
  return {
    svc: go.svc,
    call: (tab: string, command: string) => go.state.call(tab, command),
    respond: async () => {},
    onFrames: (fn: (tab: string, frames: unknown[]) => void) => {
      go.state.frames = fn
      return () => {}
    },
    onClosed: off,
    onSlept: () => () => {},
    onWoke: () => () => {},
    onRestarting: off,
    onRestarted: off,
    onCloseRequested: off,
    onActivateTab: off,
    onLaunched: off,
    onSessionsChanged: off,
    onSearch: off,
    onFocusChanged: off,
    onSSHQuestion: off,
    onHostSessions: off,
    onGateway: off,
    onSchedules: () => () => {},
    onFilesDropped: off,
    onOmpUpdate: off,
    errorText: String,
  }
})

import App from './App.svelte'

// The project folder of the recording under a name that says what it is, and
// the fake model under a neutral one.
const lines = JSON.parse(
  JSON.stringify(recording('readme'))
    .replaceAll('/work/proj', '/home/user/billing')
    .replaceAll('Fake Model', 'Example Model')
    .replaceAll('fake-model', 'example-model')
    .replaceAll('fake/', 'example/')
    .replaceAll('"fake"', '"example"'),
) as Line[]
// The whole turn; the approval requests, answered in it, are gone.
const answered = new Set(lines.filter((l) => l.pipa === 'sent' && l.command === 'extension_ui_response').map((l) => (l.params as { id?: string } | undefined)?.id))
const start = lines.find((l) => l.pipa === 'start') as Line & { cwd: string }

/** What omp last answered to a command. */
function answer(command: string): unknown {
  return lines.findLast((l) => l.pipa === 'response' && l.command === command)?.data ?? null
}

const SESSION = '/home/user/.omp/agent/sessions/--work-proj--/readme.jsonl'
/** The scene's clock, the same on every run: the times shown are measured from it. */
const NOW = new Date('2026-06-01T10:00:00Z').getTime()
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
/** Other saved conversations, so the list looks lived in. */
const SAVED = [
  ['Move the invoice export to a background job', 'billing', 95],
  ['Why does the webhook test flake on CI?', 'billing', 60 * 26],
  ['Add a dark theme to the status page', 'status-page', 60 * 50],
  ['Review the rate limiter before the release', 'gateway', 60 * 24 * 4],
].map(([title, folder, minutes], i) => ({
  id: `s${i}`,
  file: `/home/user/.omp/agent/sessions/${i}.jsonl`,
  cwd: folder === 'billing' ? start.cwd : `/work/${folder}`,
  title,
  preview: title,
  started: ago(Number(minutes) + 30),
  modified: ago(Number(minutes)),
  size: 40_000,
  model: 'example/example-model',
  profile: '',
  branches: 1,
}))

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  vi.useRealTimers()
})

async function settle() {
  for (let i = 0; i < 8; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}

test('the README screenshot', async () => {
  go.state.call = async (_tab, command) => (command === 'get_state' ? { ...(answer('get_state') as object), sessionFile: SESSION } : answer(command))
  Object.assign(go.overrides, {
    // No version of omp: one written here would soon look like the last one pipa works with.
    Info: async () => ({ ompVersion: '', ompFrom: 'path', locale: 'en_US.UTF-8', cwd: start.cwd, home: '/home/user', agentDir: '/home/user/.omp/agent' }),
    Preferences: async () => ({ reopenTabs: true, notify: { enabled: true, done: true, waiting: true, error: true }, editor: { preset: 'auto' }, uiScale: 100, codeScale: 100 }),
    RestoreTabs: async () => ({ tabs: [{ cwd: start.cwd, profile: '', session: SESSION, title: '' }], active: 0, dropped: [] }),
    StartupFolders: async () => [],
    CheckPipaUpdate: async () => ({ disabled: false, last: null, notice: '', url: '' }),
    OpenTab: async (cwd: string) => ({ id: 'tab-1', cwd, profile: '', state: answer('get_state') }),
    Messages: async () => [],
    Sessions: async () => SAVED,
    RecentProjects: async () => [],
    Profiles: async () => [],
    StartOmpUpdates: async () => ({ disabled: true, running: '', target: '', last: null }),
    ApprovalMode: async () => ({ profile: 'always-ask', own: '' }),
    Changes: async () => ({
      repo: true,
      root: start.cwd,
      prefix: '',
      files: [{ path: 'internal/retry/backoff.go', status: 'modified', staged: false, unstaged: true, binary: false, stamp: '1', added: 4, deleted: 2 }],
    }),
  })
  // Each frame comes 0.3s after the one before, so a tool's time is the same on every run.
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  await page.viewport(1440, 960)
  app = mount(App, { target: document.body })
  await settle()
  let at = NOW
  for (const frame of lines.filter((l) => !l.pipa && !(l.type === 'extension_ui_request' && answered.has(l.id as string)))) {
    vi.setSystemTime((at += 300))
    go.state.frames('tab-1', [frame])
  }
  await settle()
  // Fonts, highlighting and the scroll settle.
  await document.fonts.ready
  await new Promise((r) => setTimeout(r, 300))
  await settle()
  // The composer focused, as when the turn ends; its caret blinks, so it is not drawn.
  const composer = document.querySelector<HTMLTextAreaElement>('.box textarea')!
  composer.style.caretColor = 'transparent'
  composer.focus()
  await settle()
  await expect(page.elementLocator(document.body)).toMatchScreenshot('screenshot', {
    comparatorName: 'pixelmatch',
    // pixelmatch leaves antialiased pixels out; a few stray ones pass, a changed word does not.
    comparatorOptions: { threshold: 0.1, allowedMismatchedPixels: 50 },
  })
})
