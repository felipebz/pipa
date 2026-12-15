import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import diff from 'highlight.js/lib/languages/diff'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import kotlin from 'highlight.js/lib/languages/kotlin'
import markdown from 'highlight.js/lib/languages/markdown'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'

const langs: Record<string, any> = {
  bash, c, cpp, css, diff, go, java, javascript, json, kotlin, markdown, python, rust, sql, typescript, xml, yaml,
}
for (const [name, def] of Object.entries(langs)) hljs.registerLanguage(name, def)
hljs.registerAliases(['sh', 'shell', 'zsh', 'console'], { languageName: 'bash' })
hljs.registerAliases(['js', 'jsx', 'mjs'], { languageName: 'javascript' })
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' })
hljs.registerAliases(['html', 'svg'], { languageName: 'xml' })
hljs.registerAliases(['yml'], { languageName: 'yaml' })
hljs.registerAliases(['py'], { languageName: 'python' })
hljs.registerAliases(['rs'], { languageName: 'rust' })
hljs.registerAliases(['kt'], { languageName: 'kotlin' })
hljs.registerAliases(['patch'], { languageName: 'diff' })

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)
}

export function highlight(code: string, lang?: string): string {
  const l = (lang ?? '').trim().split(/\s+/)[0].toLowerCase()
  if (l && hljs.getLanguage(l)) {
    try {
      return hljs.highlight(code, { language: l, ignoreIllegals: true }).value
    } catch {
      /* fall through */
    }
  }
  return escapeHtml(code)
}

const md = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    // Raw HTML from the model is shown as text, never rendered.
    html({ text }) {
      return escapeHtml(text)
    },
    code({ text, lang }) {
      const label = (lang ?? '').trim().split(/\s+/)[0]
      return (
        `<div class="code"><div class="code-head"><span>${escapeHtml(label || 'texto')}</span>` +
        `<button class="copy" data-copy>copiar</button></div>` +
        `<pre><code class="hljs">${highlight(text, label)}</code></pre></div>`
      )
    },
  },
})

const cache = new Map<string, string>()

export function renderMarkdown(src: string): string {
  const hit = cache.get(src)
  if (hit != null) return hit
  const html = DOMPurify.sanitize(md.parse(src, { async: false }) as string, {
    ADD_ATTR: ['data-copy'],
  })
  if (cache.size > 400) cache.clear()
  cache.set(src, html)
  return html
}

/** Handles clicks on copy buttons and links inside rendered markdown. */
export function markdownClick(ev: MouseEvent, openUrl: (u: string) => void) {
  const target = ev.target as HTMLElement
  const copy = target.closest('[data-copy]')
  if (copy) {
    const code = copy.closest('.code')?.querySelector('code')?.textContent ?? ''
    void navigator.clipboard.writeText(code)
    copy.textContent = 'copiado'
    setTimeout(() => (copy.textContent = 'copiar'), 1200)
    ev.preventDefault()
    return
  }
  const a = target.closest('a') as HTMLAnchorElement | null
  if (a?.href) {
    ev.preventDefault()
    if (/^https?:/.test(a.href)) openUrl(a.href)
  }
}
