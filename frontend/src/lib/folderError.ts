// Why omp cannot work in a folder of this machine: Go's FolderError
// (internal/agent/folder.go) names the reason. Only one that is gone lets a
// conversation go on elsewhere; the others may be back.
import { t } from './i18n.svelte'

const KINDS = ['gone', 'unmounted', 'closed'] as const
export type FolderProblem = (typeof KINDS)[number]

/** The reason in an error, and its detail; null for an error that is not about the folder. */
export function folderError(error: string): { kind: FolderProblem; detail: string } | null {
  const m = /folder\((\w+)\): ?([\s\S]*)$/.exec(error)
  const kind = KINDS.find((k) => k === m?.[1])
  return kind ? { kind, detail: m![2].trim() } : null
}

export const folderGone = (error: string) => folderError(error)?.kind === 'gone'

/** The error as shown; any other error stays as it is. */
export function folderErrorText(error: string, dir: string): string {
  const e = folderError(error)
  if (!e) return error
  const text = t(`folderError.${e.kind}`, { dir, disk: e.detail })
  return e.kind === 'closed' ? `${text}\n\n${e.detail}` : text
}
