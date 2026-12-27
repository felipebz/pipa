import { i18n, t } from './i18n.svelte'

export function tokens(n: number | undefined | null): string {
  if (n == null) return '–'
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(n >= 10_000 ? 0 : 1) + 'k'
  return String(n)
}

/**
 * Output tokens per second over a reply's duration, rounded; '' without either or
 * below 100 ms, where a rate means nothing. The formula and the cut are omp's (outputRate).
 */
export function tokenRate(output: number | undefined | null, ms: number | undefined | null): string {
  if (!output || !ms || !(output > 0) || !(ms >= 100)) return ''
  const rate = (output * 1000) / ms
  if (!Number.isFinite(rate)) return ''
  return rate < 9.95 ? rate.toFixed(1) : String(Math.round(rate))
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

/** How long ago, in short; past a week the day, or the month and year of another year. */
export function relTime(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso
  const diff = (Date.now() - d.getTime()) / 1000
  if (diff < 60) return t('time.now')
  if (diff < 3600) return `${Math.floor(diff / 60)} min`
  if (diff < 86400) return `${Math.floor(diff / 3600)} h`
  if (diff < 86400 * 7) return `${Math.floor(diff / 86400)} d`
  const thisYear = d.getFullYear() === new Date().getFullYear()
  // In the locale's order, without its "de" and full stops.
  return new Intl.DateTimeFormat(i18n.locale, thisYear ? { day: 'numeric', month: 'short' } : { month: 'short', year: 'numeric' })
    .formatToParts(d)
    .filter((p) => p.type !== 'literal')
    .map((p) => p.value.replace('.', ''))
    .join(' ')
}

/** When a message was sent: the time today, else the day and time, with the year when not this one. */
export function stamp(ms: number, now = new Date()): string {
  const d = new Date(ms)
  const time = d.toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === now.toDateString()) return time
  const day = d.toLocaleDateString(i18n.locale, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' })
  return `${day}, ${time}`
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
