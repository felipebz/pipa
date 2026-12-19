// The changes panel's headers in a real browser, at the window and interface
// sizes and in the languages where a button used to cover the open file's
// name: nothing in a header may cross anything else, nor leave its header;
// the note on where a change came from never breaks word by word.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { page } from 'vitest/browser'
import { flushSync, mount, tick, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  svc: {
    FileDiff: async (_tab: string, path: string) => ({ text: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-old\n+new\n`, binary: false, tooLarge: false }),
    ExistingFiles: async () => [],
    CopyPatch: async () => {},
  },
  errorText: String,
}))

import ChangesPanel from './ChangesPanel.svelte'
import { setLocale, type Locale } from '../lib/i18n.svelte'
import { newTranscript } from '../lib/transcript'
import type { TabState } from '../lib/tab.svelte'

const OPEN = 'frontend/src/components/conversation/ApprovalPreviewDetails.svelte'
const file = (path: string) => ({ path, status: 'modified', staged: true, unstaged: true, binary: false, stamp: '1', added: 12, deleted: 3 })
const FILES = [OPEN, ...Array.from({ length: 11 }, (_, i) => `internal/service/handler_${i}.go`)].map(file)

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  document.documentElement.style.removeProperty('--ui-scale')
  setLocale('en')
})

async function settle() {
  for (let i = 0; i < 6; i++) {
    await tick()
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  }
  flushSync()
}

type Box = { name: string; r: DOMRect }
/** What a header shows: its title, count, path, notes and buttons; the open file's row and the note under it. */
const parts = (header: Element): Box[] =>
  [...header.children]
    .flatMap((e) => (e.classList.contains('head-row') ? [...e.children] : [e]))
    .filter((e) => !e.classList.contains('spacer'))
    .map((e) => ({ name: e.getAttribute('aria-label') || e.textContent!.trim(), r: e.getBoundingClientRect() }))
const cross = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5

describe.each([
  [1280, 860],
  [965, 625],
])('at %ix%i', (w, h) => {
  describe.each([100, 125])('at %i percent', (scale) => {
    test.each(['en', 'pt-BR'] as Locale[])('in %s, nothing in a header crosses anything else or leaves it', async (locale) => {
      setLocale(locale)
      document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
      await page.viewport(w, h)
      const tab = $state({
        id: 'tab-1',
        cwd: '/w',
        changes: { repo: true, root: '/w', prefix: '', files: FILES },
        shownChanges: FILES,
        duringChanges: [],
        touched: new Set<string>(),
        toolWritten: new Map([[OPEN, 'go generate ./...']]),
        replyWritten: new Set<string>(),
        transcript: newTranscript(),
        subagents: {},
        working: false,
        blocked: false,
        changesTouchedOnly: false,
        changesShowDuring: false,
        changesCopyDuring: false,
        toast: () => {},
        view: { changesFile: OPEN },
      })
      app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })
      await settle()
      await new Promise((r) => setTimeout(r, 50))
      await settle()

      const headers = [...document.querySelectorAll('header')]
      expect(headers.length, 'the list and the open diff').toBe(2)
      for (const header of headers) {
        const hr = header.getBoundingClientRect()
        const boxes = parts(header)
        for (const b of boxes) {
          expect(b.r.left >= hr.left - 0.5 && b.r.right <= hr.right + 0.5, `${b.name} inside its header`).toBe(true)
          expect(b.r.width, `${b.name} shows`).toBeGreaterThan(4)
        }
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(cross(boxes[i].r, boxes[j].r), `${boxes[i].name} × ${boxes[j].name}`).toBe(false)
      }
      // The two headers side by side do not cross either.
      expect(cross(headers[0].getBoundingClientRect(), headers[1].getBoundingClientRect())).toBe(false)
      // Each button keeps a name, as its label or, when it shows an icon, as aria-label and hint.
      for (const b of document.querySelectorAll<HTMLButtonElement>('header .btn')) {
        expect(b.getAttribute('aria-label') || b.textContent?.trim()).toBeTruthy()
        if (b.querySelector('svg')) expect(b.title).toContain(b.getAttribute('aria-label')!)
      }
    })
  })
})

describe.each([100, 125])('a narrow panel at %i percent', (scale) => {
  describe.each(['en', 'pt-BR'] as Locale[])('in %s', (locale) => {
    test.each([
      ['changed during a command', { toolWritten: new Map([[OPEN, 'npm run build --workspace frontend && go generate ./...']]), replyWritten: new Set<string>() }],
      ['changed during the reply', { toolWritten: new Map<string, string>(), replyWritten: new Set([OPEN]) }],
    ])('%s: the note is a whole line under the name, the folder cut short', async (_, marks) => {
      setLocale(locale)
      document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
      await page.viewport(720, 600)
      const tab = $state({
        id: 'tab-1',
        cwd: '/w',
        changes: { repo: true, root: '/w', prefix: '', files: FILES },
        shownChanges: FILES,
        duringChanges: [],
        touched: new Set<string>(),
        ...marks,
        transcript: newTranscript(),
        subagents: {},
        working: false,
        blocked: false,
        changesTouchedOnly: false,
        changesShowDuring: false,
        changesCopyDuring: false,
        toast: () => {},
        view: { changesFile: OPEN },
      })
      app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, onClose: () => {} } })
      await settle()
      await new Promise((r) => setTimeout(r, 50))
      await settle()

      const header = document.querySelector('.view > header')!
      const note = header.querySelector<HTMLElement>('.origin')!
      expect(note, 'the note shows').not.toBeNull()
      // One line, never a word per line.
      const text = document.createRange()
      text.selectNodeContents(note)
      expect(new Set([...text.getClientRects()].map((r) => Math.round(r.top))).size, 'one line').toBe(1)
      // No room beside the name: a line of its own, under it.
      expect(note.closest('.notes'), 'the note goes under the name').not.toBeNull()
      const path = header.querySelector('.path')!.getBoundingClientRect()
      expect(note.getBoundingClientRect().top).toBeGreaterThanOrEqual(path.bottom - 0.5)
      // The folder gives way first; the file's name is cut only once no folder is left to show.
      const dir = header.querySelector<HTMLElement>('.path .folder')!
      const base = header.querySelector<HTMLElement>('.path .base')!
      expect(dir.scrollWidth, 'the folder is cut short').toBeGreaterThan(dir.clientWidth + 1)
      if (base.scrollWidth > base.clientWidth + 1) expect(dir.clientWidth, 'no folder left before the name is cut').toBe(0)
      expect(base.getBoundingClientRect().width, 'the name shows').toBeGreaterThan(20)
      const hr = header.getBoundingClientRect()
      const boxes = parts(header)
      for (const b of boxes) expect(b.r.left >= hr.left - 0.5 && b.r.right <= hr.right + 0.5, `${b.name} inside its header`).toBe(true)
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(cross(boxes[i].r, boxes[j].r), `${boxes[i].name} × ${boxes[j].name}`).toBe(false)
    })
  })
})
