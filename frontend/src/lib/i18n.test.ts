import { parse } from 'svelte/compiler'
import { expect, test } from 'vitest'

// Every user-visible string in markup goes through t(): literal words in text or in
// these attributes would stay English in every locale.
const sources = import.meta.glob('../**/*.svelte', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const TEXT_ATTRS = new Set(['title', 'placeholder', 'alt', 'label', 'aria-label', 'aria-description', 'aria-placeholder', 'aria-roledescription', 'aria-valuetext'])
// Names, not prose: the app's name, keys (<kbd>), and identifiers set in code or monospace.
const NAMES = new Set(['pipa'])
const LETTER = /\p{L}/u

type Node = { type?: string; [key: string]: unknown }

function literalStrings(source: string): string[] {
  const found: string[] = []
  const visit = (v: unknown, exempt: boolean) => {
    if (Array.isArray(v)) {
      for (const x of v) visit(x, exempt)
      return
    }
    if (!v || typeof v !== 'object') return
    const n = v as Node
    if (n.type === 'Text') {
      const text = (n.data as string).trim()
      if (!exempt && LETTER.test(text) && !NAMES.has(text)) found.push(text)
      return
    }
    if (n.type === 'Attribute') {
      if (TEXT_ATTRS.has(n.name as string) && Array.isArray(n.value)) {
        for (const part of n.value as Node[]) if (part.type === 'Text' && LETTER.test(part.data as string)) found.push(`${n.name}="${part.data}"`)
      }
      return
    }
    // Directives (style:, class:, bind:…) hold CSS and code, and expressions are code.
    if (n.type?.endsWith('Directive') || n.type === 'ExpressionTag') return
    let inner = exempt
    if (n.type === 'RegularElement') {
      const cls = (n.attributes as Node[]).find((a) => a.type === 'Attribute' && a.name === 'class')
      const classText = Array.isArray(cls?.value) ? (cls.value as Node[]).map((p) => (p.type === 'Text' ? p.data : '')).join(' ') : ''
      inner ||= n.name === 'kbd' || n.name === 'code' || /\bmono\b/.test(classText)
    }
    for (const [k, x] of Object.entries(n)) if (k !== 'metadata' && x && typeof x === 'object') visit(x, inner)
  }
  visit(parse(source, { modern: true }).fragment, false)
  return found
}

test.each(Object.keys(sources))('%s has no untranslated text', (file) => {
  expect(literalStrings(sources[file])).toEqual([])
})

test("the empty composer's hint names the keys: / commands, @ mentions, ^ models", async () => {
  const { default: en } = await import('./locales/en')
  const { default: pt } = await import('./locales/pt-BR')
  for (const l of [en, pt]) for (const k of ['/ ', '@ ', '^ ']) expect(l['composer.placeholder']).toContain(k)
})
