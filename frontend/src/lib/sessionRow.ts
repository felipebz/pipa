import type { SessionSummary } from './bridge'
import { bytes } from './format'
import { t } from './i18n.svelte'
import { shortPath } from './paths'

/** What a saved conversation's row leaves for its tooltip, a line each: its folder, model, variants and size. */
export function sessionTip(s: Pick<SessionSummary, 'cwd' | 'model' | 'branches' | 'size'>, home: string): string {
  return [s.cwd && shortPath(s.cwd, home), s.model, s.branches > 1 && t('sidebar.branches', { n: s.branches }), s.size && bytes(s.size)].filter(Boolean).join('\n')
}
