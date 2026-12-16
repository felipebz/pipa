import { describe, expect, it, vi } from 'vitest'
import { markdownClick } from './markdown'

vi.mock('./i18n.svelte', () => ({ i18n: { locale: 'en' }, t: (key: string) => key }))

/** Clicks a link whose href attribute is href; returns what it asked to open. */
function click(href: string) {
  const opened: string[] = []
  const link = { getAttribute: (name: string) => (name === 'href' ? href : null) }
  const target = { closest: (sel: string) => (sel === 'a' ? link : null) }
  const preventDefault = vi.fn()
  markdownClick({ target, preventDefault } as unknown as MouseEvent, {
    openUrl: (u) => opened.push('url ' + u),
    openPath: (p) => opened.push('path ' + p),
  })
  return { opened, prevented: preventDefault.mock.calls.length > 0 }
}

describe('markdownClick', () => {
  it('opens relative, absolute and file: links as files of the conversation', () => {
    for (const href of [
      'artifacts/242508/20261216-140916/relatorio.html',
      './docs/My%20Notes.md',
      '../x.txt',
      '/home/user/report.pdf',
      'C:\\Users\\me\\report.html',
      'D:/work/out.csv',
      'file:///C:/work/out.csv',
    ]) {
      expect(click(href).opened, href).toEqual(['path ' + href])
    }
  })

  it('opens web links in the browser and never navigates the app', () => {
    expect(click('https://example.com/a?b=1')).toEqual({ opened: ['url https://example.com/a?b=1'], prevented: true })
    for (const href of ['#section', 'mailto:a@b.c', 'javascript:alert(1)', '']) {
      expect(click(href), href).toEqual({ opened: [], prevented: true })
    }
  })
})
