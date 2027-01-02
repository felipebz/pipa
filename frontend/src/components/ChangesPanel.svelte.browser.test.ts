// The changes panel's headers in a real browser, at the window and interface
// sizes and in the languages where a button used to cover the open file's
// name: nothing in a header may cross anything else, nor leave its header;
// the note on where a change came from never breaks word by word.
import { afterEach, describe, expect, test, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { mount, unmount } from 'svelte'
import '@fontsource/ibm-plex-sans/latin-400.css'
import '@fontsource/ibm-plex-sans/latin-600.css'
import '@fontsource-variable/jetbrains-mono/wght.css'
import '../style.css'

vi.mock('../lib/bridge', () => ({
  svc: {
    FileDiff: async (_tab: string, _repo: string, path: string) => ({ text: `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,1 +1,1 @@\n-old\n+new\n`, binary: false, tooLarge: false }),
    ExistingFiles: async () => [],
    CopyPatch: async () => {},
  },
  errorText: String,
}))

import ChangesPanel from './ChangesPanel.svelte'
import { setLocale, type Locale } from '../lib/i18n.svelte'
import type { TabState } from '../lib/tab.svelte'
import { SIZES } from '../lib/widths'
import type { ChangedFile } from '../lib/changes'
import { changesTab, type ChangesPanelTab } from '../lib/__fixtures__/changesTab'
import { settle } from '../test-settle'

const OPEN = 'frontend/src/components/conversation/ApprovalPreviewDetails.svelte'
const file = (path: string): ChangedFile => ({ path, status: 'modified', staged: true, unstaged: true, binary: false, stamp: '1', added: 12, deleted: 3 })
const FILES = [OPEN, ...Array.from({ length: 11 }, (_, i) => `internal/service/handler_${i}.go`)].map(file)

/** The panel with every file listed and OPEN open; `changes` sets where it came from. */
const openTab = (changes: Partial<ChangesPanelTab['changes']>) =>
  changesTab({ changes: { status: { repo: true, root: '/w', prefix: '', files: FILES }, shown: FILES, ...changes }, changesFile: OPEN, commitOffered: true })
/** The widths of its two parts in this window, until the user drags them. */
const widths = () => ({ listWidth: SIZES.changes.usual(innerWidth), diffWidth: SIZES.diff.usual(innerWidth) })

let app: Record<string, unknown> | null = null
afterEach(() => {
  if (app) unmount(app)
  app = null
  document.body.innerHTML = ''
  document.documentElement.style.removeProperty('--ui-scale')
  setLocale('en')
})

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
      const tab = $state(openTab({ toolWritten: new Map([[OPEN, 'go generate ./...']]) }))
      app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, ...widths(), onClose: () => {} } })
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
      const tab = $state(openTab(marks))
      app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, ...widths(), onClose: () => {} } })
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

// The list's header gives way in two steps: the copy button's long label first, Commit's only when that is not enough.
describe.each(['en', 'pt-BR'] as Locale[])("in %s, the list's header", (locale) => {
  const COPY = /patch/i
  const button = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('.side > header .btn')].find((b) => name.test(b.getAttribute('aria-label')!))!
  const icons = () => ({ copy: !!button(COPY).querySelector('svg'), commit: !!button(/^Commit$/).querySelector('svg') })
  const open = async (listWidth: number, scale = 100) => {
    setLocale(locale)
    document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
    await page.viewport(1440, 900)
    const tab = $state(openTab({}))
    const props = $state({ tab: tab as unknown as TabState, listWidth, diffWidth: 400, onClose: () => {} })
    app = mount(ChangesPanel, { target: document.body, props })
    await rest()
    return { tab, props }
  }
  const rest = async () => {
    await settle()
    await new Promise((r) => setTimeout(r, 50))
    await settle()
  }
  const inside = () => {
    const header = document.querySelector('.side > header')!
    const hr = header.getBoundingClientRect()
    const boxes = parts(header)
    expect(boxes.at(-1)!.r.width, 'the ✕ shows').toBeGreaterThan(4)
    for (const b of boxes) expect(b.r.left >= hr.left - 0.5 && b.r.right <= hr.right + 0.5, `${b.name} inside the header`).toBe(true)
    for (let i = 1; i < boxes.length; i++) expect(cross(boxes[i - 1].r, boxes[i].r), `${boxes[i - 1].name} × ${boxes[i].name}`).toBe(false)
  }

  test('keeps Commit written at the usual width of a 1440 px window, and gives it up only when narrower', async () => {
    const { props } = await open(SIZES.changes.usual(1440))
    expect(icons()).toEqual({ copy: true, commit: false })
    inside()
    props.listWidth = SIZES.changes.min
    await rest()
    expect(icons()).toEqual({ copy: true, commit: true })
    inside()
    props.listWidth = SIZES.changes.usual(1440)
    await rest()
    expect(icons()).toEqual({ copy: true, commit: false })
    props.listWidth = SIZES.changes.max
    await rest()
    expect(icons()).toEqual({ copy: false, commit: false })
    inside()
  })

  test.each([
    ['usual', SIZES.changes.usual(1440), 100],
    ['narrowest', SIZES.changes.min, 125],
  ])('a double click on Commit asks and sends nothing, in the %s list', async (size, width, scale) => {
    const { tab } = await open(width, scale)
    expect(icons().commit).toBe(size === 'narrowest')
    const at = button(/^Commit$/).getBoundingClientRect()
    await userEvent.dblClick(button(/^Commit$/))
    await rest()
    const strip = document.querySelector('.side > .confirm')!
    expect(tab.commit).not.toHaveBeenCalled()
    const list = document.querySelector('.side')!.getBoundingClientRect()
    for (const b of strip.querySelectorAll('.btn')) {
      const r = b.getBoundingClientRect()
      expect(cross(r, at), 'under the pointer').toBe(false)
      expect(r.left >= list.left && r.right <= list.right, 'inside the list').toBe(true)
    }
    await userEvent.click(strip.querySelector('.btn.primary')!)
    await rest()
    expect(tab.commit).toHaveBeenCalledOnce()
    expect(document.querySelector('.confirm')).toBeNull()
  })

  test('holds every button in the narrowest list at 125 percent', async () => {
    await open(SIZES.changes.min, 125)
    expect(icons()).toEqual({ copy: true, commit: true })
    inside()
  })

  test('gives the copy button its label back when Commit goes and leaves the room', async () => {
    const { tab, props } = await open(SIZES.changes.max)
    // The widest list in which the two labels do not fit together.
    while (!icons().copy) {
      props.listWidth -= 4
      await rest()
    }
    tab.commitOffered = false
    await rest()
    expect(button(COPY).querySelector('svg')).toBeNull()
    inside()
  })
})

// A repository of an added folder, in the narrowest list: what cuts short is the path it is in, not its name or branch.
test.each([100, 125])("a repository's name and branch show whole beside the path it is in, its count and its copy button, at %i percent", async (scale) => {
  document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
  await page.viewport(965, 625)
  const dir = '/home/me/projects/with/a/long/way/down/core'
  const lib = { ...file(`${dir}/src/x.go`), repo: dir }
  const status = { repo: true, root: '/home/me/app', branch: 'main', prefix: '', files: [file('a.go'), lib], repos: [{ dir, outside: true, root: dir, branch: 'dev', files: [file('src/x.go')] }] }
  app = mount(ChangesPanel, { target: document.body, props: { tab: changesTab({ changes: { status, shown: status.files } }) as unknown as TabState, home: '/home/me', ...widths(), onClose: () => {} } })
  await settle()
  const row = document.querySelectorAll('.section-row')[1]
  const cut = (sel: string) => row.querySelector(sel)!.scrollWidth > row.querySelector(sel)!.clientWidth
  expect([cut('.sdir'), cut('.sname'), cut('.branch')]).toEqual([true, false, false])
  const boxes = ['.kind', '.sdir', '.sname', '.branch', '.count', '.btn'].map((sel) => ({ name: sel, r: row.querySelector(sel)!.getBoundingClientRect() }))
  const rr = row.getBoundingClientRect()
  for (const b of boxes) expect(b.r.width > 4 && b.r.left >= rr.left && b.r.right <= rr.right + 0.5, `${b.name} inside the row`).toBe(true)
  for (let i = 1; i < boxes.length; i++) expect(boxes[i].r.left, `${boxes[i].name} after ${boxes[i - 1].name}`).toBeGreaterThanOrEqual(boxes[i - 1].r.right - 0.5)
})

test('the confirmation of a revert has the focus on Cancel, so Enter undoes nothing; Esc cancels too, and both give the focus back', async () => {
  const tab = openTab({})
  app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, ...widths(), onClose: () => {} } })
  await settle()
  const button = document.querySelector<HTMLButtonElement>('.view button[aria-label="Revert"]')!
  for (const key of ['{Escape}', '{Enter}']) {
    button.focus()
    await userEvent.keyboard('{Enter}')
    await settle()
    expect(document.querySelector('.confirm')).not.toBeNull()
    expect(document.activeElement?.textContent).toBe('Cancel')
    await userEvent.keyboard(key)
    await settle()
    expect(document.querySelector('.confirm'), key).toBeNull()
    expect(document.activeElement, key).toBe(button)
  }
  expect(tab.changes.revert).not.toHaveBeenCalled()
})

test.each(['en', 'pt-BR'] as Locale[])('in %s, a confirmation too narrow for its buttons moves both under the question, side by side', async (locale) => {
  setLocale(locale)
  await page.viewport(1280, 700)
  const tab = $state(openTab({}))
  const props = $state({ tab: tab as unknown as TabState, listWidth: 220, diffWidth: 280, onClose: () => {} })
  app = mount(ChangesPanel, { target: document.body, props })
  await settle()
  const button = [...document.querySelectorAll<HTMLButtonElement>('.view header button')].find((b) => /^(Revert|Reverter)$/.test(b.getAttribute('aria-label') ?? ''))!
  button.click()
  for (; props.diffWidth <= 640; props.diffWidth += 20) {
    await settle()
    const at = props.diffWidth
    expect(document.querySelector('.view')!.getBoundingClientRect().width, 'the width asked for').toBeCloseTo(at, 0)
    const [cancel, revert] = [...document.querySelectorAll('.confirm .btn')].map((b) => b.getBoundingClientRect())
    const box = document.querySelector('.confirm')!.getBoundingClientRect()
    expect(revert.top, `same line at ${at}`).toBeCloseTo(cancel.top, 0)
    expect(revert.left - cancel.right, `side by side at ${at}`).toBeLessThan(10)
    expect(cancel.left >= box.left && revert.right <= box.right + 0.5, `inside at ${at}`).toBe(true)
  }
})

test.each([100, 125])('at %i percent, the signs of where a change came from have one size, in the legend and in the rows, and the legend is aligned', async (scale) => {
  setLocale('pt-BR')
  document.documentElement.style.setProperty('--ui-scale', String(scale / 100))
  await page.viewport(1280, 860)
  const [a, b, c] = FILES.slice(1).map((f) => f.path)
  const tab = openTab({ touched: new Set([a]), toolWritten: new Map([[b, 'make']]), replyWritten: new Set([c]) })
  app = mount(ChangesPanel, { target: document.body, props: { tab: tab as unknown as TabState, ...widths(), onClose: () => {} } })
  await settle()

  const size = (e: Element) => {
    const r = e.getBoundingClientRect()
    return [r.width, r.height].map((v) => Math.round(v * 10) / 10)
  }
  const signs = [...document.querySelectorAll('.legend .from svg'), ...document.querySelectorAll('.file .from svg')]
  expect(signs.map(size)).toEqual(Array(6).fill([scale / 10, scale / 10]))
  const starts = [...document.querySelectorAll('.legend > span')].map((s) => {
    const text = document.createRange()
    text.selectNodeContents(s.lastChild!)
    return Math.round(text.getBoundingClientRect().left - s.getBoundingClientRect().left)
  })
  expect(new Set(starts).size, String(starts)).toBe(1)
})
