// The files omp keeps for a session under local:// (plans, notes, long outputs:
// local://PLAN.md, local://3.log). Where they are on the disk is omp's to say,
// and only as one opens; subagents have those of the conversation they are of.
import { call, errorText } from './bridge'
import { selectorLine, withoutSelector } from './tools'

/** The address a whole text is, as agents write one in inline code, with the lines read takes at its end; undefined for any other, a folder's or a pattern's too. */
export function localAddress(text: string): string | undefined {
  const s = text.trim()
  return /^local:\/\/[^\s<>*?"|{}][^<>*?"|{}\n]*$/i.test(s) && !/[\\/]$/.test(withoutSelector(s)) ? s : undefined
}

export interface FoundLocal {
  local: string
  index: number
  length: number
}

/** The addresses in an output, as in omp's "[cut: local://3.log]", without the punctuation of the sentence around them. */
export function findLocals(text: string): FoundLocal[] {
  const out: FoundLocal[] = []
  for (const m of text.matchAll(/(?<![\w.+-])local:\/\/[^\s<>*?"'`|(){}[\]]+/gi)) {
    let end = m[0].length
    while ('.,;:!'.includes(m[0][end - 1])) end--
    const local = localAddress(m[0].slice(0, end))
    if (local) out.push({ local, index: m.index, length: end })
  }
  return out
}

/** The file of an address and the line it starts at, when it names one. */
export const localFile = (address: string) => ({ file: withoutSelector(address), line: selectorLine(address) })

/** Whether omp refused a file for it is not there. */
export const localGone = (e: unknown) => /local file not found/i.test(errorText(e))

export type LocalFilesDeps = {
  id: string
  /** waits for the omp of a tab that sleeps; false when it has none */
  ready: () => Promise<boolean>
}

export class LocalFiles {
  /** the tab's omp says where these files are (19.9.2 on); not known until something asks */
  offered = $state(false)
  private wanted = false
  private known = false
  private asking = false
  private run = 0

  constructor(private readonly d: LocalFilesDeps) {}

  /** An address shows: omp is asked whether it takes them, once. */
  want() {
    if (this.known || this.asking) return
    this.wanted = true
    void this.ask()
  }

  /** Another omp serves the tab, maybe of another version. */
  started() {
    this.known = false
    if (this.wanted) void this.ask()
  }

  private async ask() {
    const run = ++this.run
    this.asking = true
    let offered: boolean | undefined
    try {
      // It came with the other command, and as one that only reads does not wake the tab.
      await call(this.d.id, 'get_local_files')
      offered = true
    } catch (e) {
      // Any other failure says nothing of it: the next address that shows asks again.
      if (/unknown command/i.test(errorText(e))) offered = false
    }
    if (run !== this.run) return
    this.asking = false
    if (offered === undefined) return
    this.known = true
    this.offered = offered
  }

  /** The whole path of a file, null when the tab has no omp to ask. */
  async path(file: string): Promise<string | null> {
    if (!(await this.d.ready())) return null
    const r = (await call(this.d.id, 'resolve_local_file', { target: file })) as { path?: string } | null
    return r?.path ?? null
  }
}
