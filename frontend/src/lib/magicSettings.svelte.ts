// omp's magicKeywords.* settings, by profile: a keyword turned off there adds
// no notice, so the composer does not mark it. Read once per profile; an omp
// that cannot say has them all on, as omp's defaults are.
import { svc } from './bridge'
import { MAGIC_KEYWORDS, type MagicKeyword } from './magicKeywords'

const settings = $state<Record<string, Record<string, boolean | undefined>>>({})
const asked = new Set<string>()

/** The keywords omp applies in profile; reads the settings the first time. */
export function keywordsOn(profile: string): readonly MagicKeyword[] {
  if (!asked.has(profile)) void read(profile).catch(() => {})
  const s = settings[profile]
  if (!s) return MAGIC_KEYWORDS
  if (s.enabled === false) return []
  return MAGIC_KEYWORDS.filter((k) => s[k.id] !== false)
}

async function read(profile: string) {
  asked.add(profile)
  settings[profile] = (await svc.MagicKeywords(profile)) ?? {}
}
