// omp's approval options in the interface's language. The answer still
// sends omp's own text: only what shows is translated.
import { t, type Key } from './i18n.svelte'
import type { UiRequest } from './tab.svelte'

/**
 * The options omp's tool approval offers (Kpt in its bundle), and its plan
 * approval's, by their exact text, with the part some of them carry. The
 * last field marks those that write a permission later sessions keep.
 */
const APPROVAL_OPTIONS: [RegExp, Key, permanent?: true][] = [
  [/^Approve$/, 'dialog.opt.approve'],
  [/^Approve Once$/, 'dialog.opt.once'],
  [/^Approve File$/, 'dialog.opt.file'],
  [/^Always Approve$/, 'dialog.opt.always', true],
  [/^Always Approve File$/, 'dialog.opt.alwaysFile', true],
  [/^Approve Directory: (.+)$/s, 'dialog.opt.dir'],
  [/^Always Approve Directory: (.+)$/s, 'dialog.opt.alwaysDir', true],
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

/**
 * The answers when omp asks whether a model's tool calls written as plain text
 * may run (since 19.8.12). It comes as any choice does, not as an approval, so
 * the two texts are all that tells it: worded otherwise, it is any choice.
 */
const TEXT_TOOL_CALLS = ['Keep off (recommended)', 'Dangerously enable for this model (saved)']

/**
 * Whether a request's option writes a permission that later sessions keep:
 * one that a key pressed a moment too soon must not choose.
 */
export function permanentOption(req: UiRequest, option: string): boolean {
  if (req.approval) return APPROVAL_OPTIONS.some(([re, , permanent]) => permanent && re.test(option))
  const offered: string[] = req.options ?? []
  return option === TEXT_TOOL_CALLS[1] && offered.length === 2 && offered[0] === TEXT_TOOL_CALLS[0]
}
