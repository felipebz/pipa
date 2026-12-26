// Files the Go side read (picked, pasted from a file manager, dropped), attached in a real browser
// under the app's own connect-src: there, a data: URL cannot be fetched.
import { beforeAll, expect, test } from 'vitest'
import type { DroppedFile } from './bridge'
import { CONNECT_SRC } from './csp'
import { Draft } from './draft.svelte'
import { t } from './i18n.svelte'

beforeAll(() => {
  const meta = document.createElement('meta')
  meta.httpEquiv = 'Content-Security-Policy'
  meta.content = `connect-src ${CONNECT_SRC}`
  document.head.append(meta)
})

/** A 2×2 PNG, as Go sends it: small enough to go as it is. */
const PNG = (() => {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2
  canvas.getContext('2d')!.fillRect(0, 0, 1, 1)
  return canvas.toDataURL('image/png').split(',')[1]
})()

const image = (name: string, data: string): DroppedFile => ({ name, kind: 'image', mimeType: 'image/png', data, path: '', size: data.length, error: '' })
const notes: DroppedFile = { name: 'notes.txt', kind: 'text', mimeType: '', data: '', path: '/work/notes.txt', size: 5, error: '' }

async function attach(files: DroppedFile[], host = '') {
  const toasts: string[] = []
  const draft = new Draft({ toast: (_level, text) => toasts.push(text), modelInput: () => ['text', 'image'], host })
  await draft.attachDropped(files)
  return { toasts, images: draft.images.map((i) => ({ ...i })), files: draft.files.map((f) => f.path) }
}

test("the app's policy is in force here: a data: URL cannot be fetched", async () => {
  await expect(fetch('data:text/plain,hi')).rejects.toThrow()
})

test('an image and a text file are both attached, the image as it was read', async () => {
  expect(await attach([image('shot.png', PNG), notes])).toEqual({
    toasts: [],
    images: [{ mimeType: 'image/png', data: PNG, name: 'shot.png' }],
    files: ['/work/notes.txt'],
  })
})

test.each([
  // A PNG's signature is all Go looks at.
  ['no picture after its signature', btoa('\x89PNG\r\n\x1a\nnothing more')],
  ['bytes that did not arrive whole', 'iVBORw0KGgo*'],
])('an image that fails (%s) is told by name, and the rest is attached', async (_name, data) => {
  expect(await attach([image('broken.png', data), image('shot.png', PNG), notes])).toEqual({
    toasts: [t('composer.imageUnreadable', { name: 'broken.png' })],
    images: [{ mimeType: 'image/png', data: PNG, name: 'shot.png' }],
    files: ['/work/notes.txt'],
  })
})

test('a file goes by its path, which another machine does not have: only the image is attached there', async () => {
  const got = await attach([image('shot.png', PNG), notes], 'box')
  expect(got.images).toHaveLength(1)
  expect(got.files).toEqual([])
  expect(got.toasts).toHaveLength(1)
})
