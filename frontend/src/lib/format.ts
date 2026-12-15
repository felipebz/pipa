import { i18n, t } from './i18n.svelte'

export function basename(p: string): string {
  const parts = p.replace(/\/+$/, '').split('/')
  return parts[parts.length - 1] || p
}

export function shortPath(p: string, home: string): string {
  if (home && (p === home || p.startsWith(home + '/'))) return '~' + p.slice(home.length)
  return p
}

export function tokens(n: number | undefined | null): string {
  if (n == null) return '–'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(n >= 10_000 ? 0 : 1) + 'k'
  return String(n)
}

export function money(n: number | undefined | null): string {
  if (!n) return '$0'
  if (n < 0.01) return '<$0.01'
  return '$' + n.toFixed(2)
}

export function duration(ms: number | undefined | null): string {
  if (ms == null) return ''
  if (ms < 1000) return `${Math.round(ms)}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`
  const m = Math.floor(s / 60)
  return `${m}m${Math.round(s % 60)}s`
}

export function relTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  const diff = (Date.now() - d.getTime()) / 1000
  if (diff < 60) return t('time.now')
  if (diff < 3600) return `${Math.floor(diff / 60)} min`
  if (diff < 86400) return `${Math.floor(diff / 3600)} h`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d`
  return d.toLocaleDateString(i18n.locale, { day: '2-digit', month: 'short' })
}

/** Text of a message content field: a string or an array of blocks. */
export function contentText(content: any): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((b) => b && b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n) + '…' : s
}

export function bytes(n: number | undefined | null): string {
  if (!n) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

/** "anthropic/claude-opus-5-5" -> "claude-opus-5-5" */
export function modelName(id: string | undefined | null): string {
  if (!id) return ''
  const i = id.indexOf('/')
  return i >= 0 ? id.slice(i + 1) : id
}
