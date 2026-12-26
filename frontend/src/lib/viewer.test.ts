// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'

const go = vi.hoisted(() => {
  /** what is on the disk, by whole path: a text, or an image as `image:…` */
  const disk = new Map<string, string>()
  const svc = {
    ExistingFiles: vi.fn(async (_tab: string, bases: string[], targets: string[]) => {
      const out: Record<string, { base: string; path: string; dir: boolean }> = {}
      for (const target of targets) {
        const name = decodeURIComponent(target.replace(/[?#].*/, ''))
        const path = /^(\/|[A-Z]:)/.test(name) ? name : `${bases[0]}/${name}`
        if (disk.has(path)) out[target] = { base: bases[0], path, dir: disk.get(path) === 'dir' }
      }
      return out
    }),
    ReadText: vi.fn(async (_tab: string, target: string) => {
      const text = disk.get(decodeURIComponent(target))!
      if (text.startsWith('error:')) throw new Error(text.slice(6))
      return text
    }),
    ReadImage: vi.fn(async (_tab: string, base: string, target: string) => {
      if (target.startsWith('//')) return { error: 'network' }
      const name = decodeURIComponent(target)
      const file = disk.get(/^(\/|[A-Z]:)/.test(name) ? name : `${base}/${name}`)
      if (!file) return { error: 'unreadable' }
      return file.startsWith('error:') ? { error: file.slice(6) } : { error: '', mimeType: 'image/png', data: file.slice(6) }
    }),
  }
  return { disk, svc }
})
vi.mock('./bridge', () => ({ svc: go.svc, errorText: String }))

import { MAX_RENDERED, viewer, viewKind, type ViewRequest } from './viewer.svelte'

const decode = vi.fn(async (_src: string) => {})
beforeEach(() => {
  viewer.close()
  go.disk.clear()
  decode.mockReset()
  HTMLImageElement.prototype.decode = function () {
    return decode(this.src)
  }
})

/** Opens a file; whether it went the usual way instead. */
async function open(address: string, req: Partial<ViewRequest> = {}): Promise<boolean> {
  const otherwise = vi.fn()
  await viewer.open({ tab: { id: 'tab-1', host: '' }, base: '/w', address, otherwise, ...req })
  return otherwise.mock.calls.length > 0
}

describe('viewKind', () => {
  it.each([
    ['shot.png', 'image'],
    ['a/b.JPG', 'image'],
    ['b.jpeg', 'image'],
    ['b.gif', 'image'],
    ['b.webp', 'image'],
    ['b.bmp', 'image'],
    ['draw.svg', 'image'],
    ['/w/docs/README.md', 'markdown'],
    ['docs/a.md#intro', 'markdown'],
    ['notes.txt', 'text'],
    [String.raw`C:\my docs\Notes.TXT`, 'text'],
    ['file:///C:/my%20docs/a.md', 'markdown'],
    ['C%23/a.md', 'markdown'],
  ])('%s', (address, kind) => {
    expect(viewKind(address)).toBe(kind)
  })

  it.each(['app.go', 'README', 'data.json', 'page.html', 'doc.pdf', 'a.md.bak', 'n.md%23L42', 'docs/', 'x.constructor', 'png', 'a.go?x=.md'])('leaves %s', (address) => {
    expect(viewKind(address)).toBeUndefined()
  })
})

describe('what it shows', () => {
  it('Markdown rendered, or as written at a line; a text always as written', async () => {
    go.disk.set('/w/a.md', '# A').set('/w/b.txt', 'one\ntwo')
    expect(await open('a.md')).toBe(false)
    expect([viewer.file?.kind, viewer.file?.name, viewer.file?.path, viewer.source]).toEqual(['markdown', 'a.md', '/w/a.md', false])
    await open('a.md', { line: 1 })
    expect([viewer.source, viewer.file?.line]).toEqual([true, 1])
    await open('b.txt')
    expect([viewer.source, viewer.file?.source?.lines]).toEqual([true, 2])
  })

  it('Markdown too long to render as written', async () => {
    go.disk.set('/w/a.md', 'x'.repeat(MAX_RENDERED + 1))
    await open('a.md')
    expect(viewer.source).toBe(true)
  })

  it('names with spaces, % and #, and Windows paths', async () => {
    go.disk.set('/w/C#/my 100%.md', '# A').set('C:/my docs/a.txt', 'x')
    expect(await open('C%23/my 100%25.md')).toBe(false)
    expect(viewer.file?.path).toBe('/w/C#/my 100%.md')
    expect(await open('C:/my%20docs/a.txt')).toBe(false)
    expect(viewer.file?.name).toBe('a.txt')
  })

  it('an image as it is on the disk, not as its read returned it', async () => {
    go.disk.set('/w/a.png', 'image:NOW')
    await open('a.png', { image: 'data:image/png;base64,THEN' })
    expect([viewer.file?.src, viewer.file?.gone]).toEqual(['data:image/png;base64,NOW', false])
  })

  it('the image its read returned once the file is gone', async () => {
    expect(await open('/w/a.png', { image: 'data:image/png;base64,THEN' })).toBe(false)
    expect([viewer.file?.src, viewer.file?.gone, viewer.file?.path]).toEqual(['data:image/png;base64,THEN', true, '/w/a.png'])
  })
})

describe('what it leaves to open the usual way', () => {
  it.each([
    ['a file that is not there', 'none.md', {}],
    ['an image that is not there, with none returned', 'none.png', {}],
    ['a folder', 'dir.md', {}],
    ['a text too large', 'large.txt', {}],
    ['a binary one', 'binary.txt', {}],
    ['one not in UTF-8', 'latin.txt', {}],
    ['an image too large', 'large.png', { image: 'data:image/png;base64,THEN' }],
    ['a file that is no image', 'text.png', {}],
    ['a network path, whatever its read returned', '//host/share/a.png', { image: 'data:image/png;base64,THEN' }],
  ])('%s', async (_, address, req) => {
    go.disk.set('/w/dir.md', 'dir').set('/w/large.txt', 'error:tooLarge').set('/w/binary.txt', 'error:binary').set('/w/latin.txt', 'error:encoding').set('/w/large.png', 'error:tooLarge').set('/w/text.png', 'error:notImage')
    expect(await open(address, req)).toBe(true)
    expect(viewer.file).toBeNull()
  })

  it('an image the page cannot draw', async () => {
    go.disk.set('/w/a.png', 'image:BROKEN')
    decode.mockRejectedValueOnce(new Error('EncodingError'))
    expect(await open('a.png')).toBe(true)
  })

  it('a text with more lines than a page can show', async () => {
    go.disk.set('/w/a.txt', '\n'.repeat(1_000_001))
    expect(await open('a.txt')).toBe(true)
  })

  it('what the viewer showed stays, for a link in it', async () => {
    go.disk.set('/w/a.md', '# A')
    await open('a.md')
    expect(await open('none.md')).toBe(true)
    expect(viewer.file?.name).toBe('a.md')
  })
})

describe('two files at once', () => {
  /** Holds the next text read until it is let go. */
  function hold() {
    let go_ = (_: string) => {}
    go.svc.ReadText.mockImplementationOnce(() => new Promise((r) => (go_ = r)))
    return (text: string) => go_(text)
  }

  it('shows the last one asked for, whichever is read first', async () => {
    go.disk.set('/w/slow.md', '-').set('/w/b.md', '# B')
    const release = hold()
    const slow = open('slow.md')
    await new Promise((r) => setTimeout(r))
    await open('b.md')
    release('# slow')
    expect(await slow).toBe(false)
    expect(viewer.file?.name).toBe('b.md')
  })

  it('does not come up once something else opened, or it was closed', async () => {
    go.disk.set('/w/slow.md', '-')
    for (const leave of [() => viewer.forget(), () => viewer.close()]) {
      const release = hold()
      const slow = open('slow.md')
      await new Promise((r) => setTimeout(r))
      leave()
      release('# slow')
      expect(await slow).toBe(false)
      expect(viewer.file).toBeNull()
    }
  })
})
