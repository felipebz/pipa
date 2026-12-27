import en, { type Key } from './locales/en'
import ptBR from './locales/pt-BR'
import { keyNames } from './mac'

export type { Key }

/** Available UI languages, in the order the picker shows them. */
export const LOCALES = [
  { id: 'en', name: 'English' },
  { id: 'pt-BR', name: 'Português (Brasil)' },
] as const

export type Locale = (typeof LOCALES)[number]['id']

const dicts: Record<Locale, Record<Key, string>> = { en, 'pt-BR': ptBR }
const STORAGE = 'pipa.locale'

/** Best match for a BCP 47 or POSIX tag (pt_BR.UTF-8, pt-PT, en-US), or undefined. */
export function matchLocale(tag: string | undefined | null): Locale | undefined {
  if (!tag) return undefined
  const lang = tag.split(/[._@]/)[0].replace('_', '-').toLowerCase()
  if (lang === 'c' || lang === 'posix') return undefined
  if (lang.startsWith('pt')) return 'pt-BR'
  if (lang.startsWith('en')) return 'en'
  return undefined
}

function saved(): Locale | undefined {
  const v = localStorage.getItem(STORAGE)
  return LOCALES.some((l) => l.id === v) ? (v as Locale) : undefined
}

function fromBrowser(): Locale | undefined {
  for (const tag of navigator.languages ?? [navigator.language]) {
    const m = matchLocale(tag)
    if (m) return m
  }
  return undefined
}

export const i18n = $state({ locale: saved() ?? fromBrowser() ?? ('en' as Locale) })
document.documentElement.lang = i18n.locale

/** Picks a language for good: it is remembered between runs. */
export function setLocale(locale: Locale) {
  i18n.locale = locale
  localStorage.setItem(STORAGE, locale)
  document.documentElement.lang = locale
}

/**
 * Applies the system language (LANG/LC_* from the Go side) unless the user
 * already chose one. WebKitGTK does not always report it in navigator.language.
 */
export function useSystemLocale(tag: string | undefined) {
  if (saved()) return
  const m = matchLocale(tag)
  if (m) {
    i18n.locale = m
    document.documentElement.lang = m
  }
}

function fill(s: string, params?: Record<string, string | number>): string {
  if (!params) return s
  return s.replace(/\{(\w+)\}/g, (all, k) => (k in params ? String(params[k]) : all))
}

/** The string for key in the active language. Reactive inside components. */
export function t(key: Key, params?: Record<string, string | number>): string {
  return fill(keyNames(dicts[i18n.locale][key] ?? en[key] ?? key), params)
}

/** Whether key exists, for lookups built at runtime (tool names). */
export function has(key: string): key is Key {
  return key in en
}

/** Plural form: uses `${base}.one` / `${base}.other` with {n} = count. */
export function tn(base: string, n: number, params?: Record<string, string | number>): string {
  const form = new Intl.PluralRules(i18n.locale).select(n)
  const key = has(`${base}.${form}`) ? `${base}.${form}` : `${base}.other`
  return has(key) ? t(key, { n, ...params }) : String(n)
}
