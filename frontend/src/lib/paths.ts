// Windows paths accept either separator and compare case-insensitively;
// POSIX paths compare exactly.

const isWindows = (p: string) => /^[A-Za-z]:([\\/]|$)/.test(p) || /^[\\/]{2}[^\\/]/.test(p)

/** Length of the root (`/`, `C:\`, `\\server\share\`), which trimming keeps. */
function rootLength(p: string): number {
  if (!isWindows(p)) return p.startsWith('/') ? 1 : 0
  if (/^[A-Za-z]:/.test(p)) return /^[A-Za-z]:[\\/]/.test(p) ? 3 : 2
  const m = /^[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/]?/.exec(p)
  return m ? m[0].length : p.length
}

function trimEnd(p: string): string {
  const root = rootLength(p)
  let end = p.length
  const sep = isWindows(p) ? /[\\/]/ : /\//
  while (end > root && sep.test(p[end - 1])) end--
  return p.slice(0, end)
}

function key(p: string): string {
  const t = trimEnd(p)
  return isWindows(t) ? t.replaceAll('/', '\\').toLowerCase() : t
}

export function samePath(a: string, b: string): boolean {
  return !!a && !!b && key(a) === key(b)
}

/** False when `p` equals `dir`. */
export function isInside(p: string, dir: string): boolean {
  if (!p || !dir) return false
  const d = key(dir)
  const k = key(p)
  const sep = isWindows(dir) ? '\\' : '/'
  return k.length > d.length && k.startsWith(d.endsWith(sep) ? d : d + sep)
}

export function dirname(p: string): string {
  const t = trimEnd(p)
  const root = rootLength(t)
  const i = Math.max(t.lastIndexOf('/'), isWindows(t) ? t.lastIndexOf('\\') : -1)
  if (i < root) return root > 0 && t.length > root ? t.slice(0, root) : ''
  return t.slice(0, i)
}

export function basename(p: string): string {
  const t = trimEnd(p)
  const i = Math.max(t.lastIndexOf('/'), isWindows(t) ? t.lastIndexOf('\\') : -1)
  return t.slice(i + 1) || p
}

export function shortPath(p: string, home: string): string {
  if (!home || !p) return p
  if (samePath(p, home)) return '~'
  if (!isInside(p, home)) return p
  return '~' + p.slice(trimEnd(home).length)
}

/** The key of the context the app gives its home folder in, '' until it is known. */
export const homeFolder = Symbol('homeFolder')
export type HomeFolder = () => string
