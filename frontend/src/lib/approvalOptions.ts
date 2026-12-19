// omp's approval options in the interface's language. The answer still
// sends omp's own text: only what shows is translated.
import { t, type Key } from './i18n.svelte'

/**
 * The options omp's tool approval offers (Kpt in its bundle), and its plan
 * approval's, by their exact text, with the part some of them carry.
 */
const APPROVAL_OPTIONS: [RegExp, Key][] = [
  [/^Approve$/, 'dialog.opt.approve'],
  [/^Approve Once$/, 'dialog.opt.once'],
  [/^Approve File$/, 'dialog.opt.file'],
  [/^Always Approve$/, 'dialog.opt.always'],
  [/^Always Approve File$/, 'dialog.opt.alwaysFile'],
  [/^Approve Directory: (.+)$/s, 'dialog.opt.dir'],
  [/^Always Approve Directory: (.+)$/s, 'dialog.opt.alwaysDir'],
  [/^Approve (.+) for this session$/s, 'dialog.opt.session'],
  [/^Deny$/, 'dialog.opt.deny'],
  [/^Approve and execute$/, 'dialog.opt.approvePlan'],
  [/^Refine plan$/, 'dialog.opt.refinePlan'],
]

/** An approval option in the interface's language; one omp may add later shows as it came. */
export function approvalOptionLabel(option: string): string {
  for (const [re, key] of APPROVAL_OPTIONS) {
    const m = re.exec(option)
    if (m) return t(key, m[1] === undefined ? undefined : { what: m[1] })
  }
  return option
}
