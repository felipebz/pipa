// Draws the mermaid blocks renderMarkdown emits. mermaid is large, so it
// loads on the first diagram, not with the app.
import type { Mermaid } from 'mermaid'

let loading: Promise<Mermaid> | null = null
/** SVG by source; null for a source that does not parse (yet, while streaming). */
const drawn = new Map<string, string | null>()
let ids = 0

function load(): Promise<Mermaid> {
  loading ??= import('mermaid').then(({ default: mermaid }) => {
    const css = getComputedStyle(document.documentElement)
    const color = (name: string) => css.getPropertyValue(name).trim()
    mermaid.initialize({
      startOnLoad: false,
      // Labels are the model's text: no HTML, no scripts, no click handlers.
      securityLevel: 'strict',
      theme: 'base',
      fontFamily: color('--font'),
      themeVariables: {
        darkMode: true,
        background: 'transparent',
        fontSize: '14px',
        primaryColor: color('--bg-active'),
        primaryTextColor: color('--text'),
        primaryBorderColor: color('--accent'),
        secondaryColor: color('--bg-hover'),
        tertiaryColor: color('--bg-elev2'),
        lineColor: color('--text-dim'),
        textColor: color('--text'),
        noteBkgColor: color('--bg-hover'),
        noteTextColor: color('--text'),
        noteBorderColor: color('--accent-2'),
      },
    })
    return mermaid
  })
  return loading
}

/**
 * Draws the mermaid blocks under root that are not drawn yet. A source that
 * does not parse keeps showing as code: a reply still streaming its diagram,
 * or a diagram with a mistake. With known, only sources drawn before are
 * used, at once: a reply re-rendered while streaming keeps its diagrams
 * without a flash of code.
 */
export async function drawDiagrams(root: HTMLElement, known = false): Promise<void> {
  for (const block of root.querySelectorAll<HTMLElement>('[data-mermaid]:not(.drawn)')) {
    const source = block.querySelector('code')?.textContent ?? ''
    let svg = drawn.get(source)
    if (svg === undefined) {
      if (known) continue
      const mermaid = await load()
      svg = null
      // parse first: render on a bad source leaves an error graphic in the page.
      if (await mermaid.parse(source, { suppressErrors: true })) {
        try {
          svg = (await mermaid.render(`mermaid-${++ids}`, source)).svg
        } catch {
          // A diagram type parse accepts but cannot lay out stays as code.
        }
      }
      if (drawn.size > 100) drawn.clear()
      drawn.set(source, svg)
    }
    const target = block.querySelector('.diagram')
    // The reply may have changed while mermaid worked: only a block still on the page takes it.
    if (svg && target && block.isConnected && block.querySelector('code')?.textContent === source) {
      target.innerHTML = svg
      block.classList.add('drawn')
    }
  }
}
