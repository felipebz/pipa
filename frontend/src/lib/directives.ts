// omp's rich Markdown blocks (omp 19.6.1+, packages/tui/src/text/markdown/directives.ts):
// `:::name Title` … `:::` directives and `> [!KIND] Title` alerts, read as omp
// reads them. Only a closed block draws: one still open (a reply streaming, or
// one the model never closed) shows as the text it is, so nothing disappears
// and a block changes look once, when its closer arrives.
import type { Lexer, Token, Tokens, TokenizerAndRendererExtension } from 'marked'

/** A block's canonical name. */
export type DirectiveName =
  | 'note'
  | 'tip'
  | 'important'
  | 'warning'
  | 'caution'
  | 'insight'
  | 'details'
  | 'tabs'
  | 'tab'
  | 'columns'
  | 'column'
  | 'steps'
  | 'stats'
  | 'tree'
  | 'cards'
  | 'card'

export const CALLOUTS: readonly DirectiveName[] = ['note', 'tip', 'important', 'warning', 'caution', 'insight']

const CANONICAL: DirectiveName[] = [...CALLOUTS, 'details', 'tabs', 'tab', 'columns', 'column', 'steps', 'stats', 'tree', 'cards', 'card']

/** Names and aliases (lowercase) → canonical name, as omp has them. */
const NAMES = new Map<string, DirectiveName>([
  ...CANONICAL.map((n) => [n, n] as const),
  ['info', 'note'],
  ['hint', 'tip'],
  ['warn', 'warning'],
  ['danger', 'caution'],
  ['error', 'caution'],
  ['fold', 'details'],
  ['timeline', 'steps'],
  ['metrics', 'stats'],
  ['grid', 'cards'],
])

/** The canonical name of a block name or alias; undefined outside omp's vocabulary. */
export function directiveName(word: string): DirectiveName | undefined {
  return NAMES.get(word.toLowerCase())
}

/** Group → its members' name, and back. */
const GROUP_MEMBER: Partial<Record<DirectiveName, DirectiveName>> = { tabs: 'tab', columns: 'column', cards: 'card' }
const MEMBER_GROUP: Partial<Record<DirectiveName, DirectiveName>> = { tab: 'tabs', column: 'columns', card: 'cards' }

export type StepStatus = 'done' | 'failed' | 'pending'

/** A closed block. */
export interface DirectiveToken {
  type: 'directive'
  raw: string
  name: DirectiveName
  /** the title's inline tokens; empty for none */
  title: Token[]
  tokens: Token[]
  /** a group formed from sibling `tab`/`column`/`card` blocks written without their group */
  implicit?: true
}

/** A step of a `steps` block: its status, and its content without the status marker. */
export interface Step {
  status: StepStatus
  tokens: Token[]
}

/** A list in a `steps` block, its items read as steps. */
export type StepsList = Tokens.List & { steps?: Step[] }

/** A block's opener or closer line shown as text: inside a block still open, or the opener of one. */
export interface DirectiveTextToken {
  type: 'directiveText'
  raw: string
  text: string
}

const OPENER = /^ {0,3}(:{3,})[ \t]*([A-Za-z][A-Za-z0-9-]*)(?![A-Za-z0-9-])(?=[ \t[]|$)(.*)$/
const CLOSER = /^ {0,3}(:{3,})[ \t]*$/
const FENCE_OPENER = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/
const LEAD = /^ {0,3}(\S)/

function lineEnd(src: string, pos: number): number {
  const nl = src.indexOf('\n', pos)
  return nl === -1 ? src.length : nl
}

function nextLine(src: string, end: number): number {
  return end < src.length ? end + 1 : end
}

interface Fence {
  char: string
  length: number
}

function fenceOpener(line: string): Fence | undefined {
  const m = FENCE_OPENER.exec(line)
  const marker = m?.[1] ?? m?.[2]
  return marker ? { char: marker[0], length: marker.length } : undefined
}

function closesFence(line: string, fence: Fence): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  return !!m && m[1][0] === fence.char && m[1].length >= fence.length
}

/**
 * Index in `open` (colon counts, outermost first) of the block a closer of
 * `colons` colons closes: the innermost opened with as many, else the
 * innermost opened with fewer; -1 for none.
 */
function closedIndex(open: readonly number[], colons: number): number {
  for (let i = open.length - 1; i >= 0; i--) if (open[i] === colons) return i
  for (let i = open.length - 1; i >= 0; i--) if (open[i] < colons) return i
  return -1
}

/**
 * Where the block opened with `colons` colons, its body starting at `pos`,
 * ends: openers inside nest (unknown names too, so their closer stays
 * theirs), colon lines in fenced code are code. null when nothing closes it.
 */
function blockEnd(src: string, pos: number, colons: number): { bodyEnd: number; end: number } | null {
  const open = [colons]
  let fence: Fence | undefined
  while (pos < src.length) {
    const end = lineEnd(src, pos)
    const line = src.slice(pos, end)
    const next = nextLine(src, end)
    if (fence) {
      if (closesFence(line, fence)) fence = undefined
    } else {
      const lead = LEAD.exec(line)?.[1]
      if (lead === ':') {
        const closer = CLOSER.exec(line)
        if (closer) {
          const at = closedIndex(open, closer[1].length)
          if (at === 0) return { bodyEnd: pos, end: next }
          if (at > 0) open.length = at
        } else {
          const opener = OPENER.exec(line)
          if (opener) open.push(opener[1].length)
        }
      } else if (lead === '`' || lead === '~') fence = fenceOpener(line)
    }
    pos = next
  }
  return null
}

interface Opener {
  name: DirectiveName
  colons: number
  title: string
  line: string
  bodyStart: number
}

function openerAt(src: string): Opener | undefined {
  const end = lineEnd(src, 0)
  const line = src.slice(0, end)
  const m = OPENER.exec(line)
  const name = m && directiveName(m[2])
  if (!m || !name) return undefined
  let title = m[3].trim()
  if (title.startsWith('[') && title.endsWith(']')) title = title.slice(1, -1).trim()
  return { name, colons: m[1].length, title, line, bodyStart: nextLine(src, end) }
}

/** While a block still open is lexed: its inner openers and closers are text too. */
let open = 0

/** On a group's body: the member name whose blocks there form no group of their own. */
const groupMember = Symbol('directive.groupMember')
type Body = Token[] & { [groupMember]?: DirectiveName }

const STEP_MARKER = /^(✓|✔|\[[xX]\]|✗|✘|\[!\]|○|\[ \])\s+/
const STEP_STATUS: Record<string, StepStatus> = {
  '✓': 'done',
  '✔': 'done',
  '[x]': 'done',
  '[X]': 'done',
  '✗': 'failed',
  '✘': 'failed',
  '[!]': 'failed',
  '○': 'pending',
  '[ ]': 'pending',
}

/** A step's status and its text without the marker; a GFM task box counts as one. No marker: pending. */
export function stepOf(item: Pick<Tokens.ListItem, 'task' | 'checked' | 'text'>): { status: StepStatus; text: string } {
  if (item.task) return { status: item.checked ? 'done' : 'pending', text: item.text }
  const m = STEP_MARKER.exec(item.text)
  return m ? { status: STEP_STATUS[m[1]], text: item.text.slice(m[0].length) } : { status: 'pending', text: item.text }
}

function makeDirective(lexer: Lexer, name: DirectiveName, raw: string, title: string, body: string): DirectiveToken {
  const titleTokens: Token[] = []
  if (title) lexer.inline(title, titleTokens)
  const tokens: Body = []
  const member = GROUP_MEMBER[name]
  if (member) tokens[groupMember] = member
  lexer.blockTokens(body, tokens)
  if (name === 'steps') {
    for (const child of tokens) {
      if (child.type !== 'list') continue
      ;(child as StepsList).steps = (child as Tokens.List).items.map((item) => {
        const { status, text } = stepOf(item)
        return { status, tokens: lexer.blockTokens(text, []) }
      })
    }
  }
  return { type: 'directive', raw, name, title: titleTokens, tokens }
}

/** The block `src` starts with, or null when nothing closes it. */
function closedBlock(lexer: Lexer, src: string, opener: Opener): DirectiveToken | null {
  const end = blockEnd(src, opener.bodyStart, opener.colons)
  if (!end) return null
  return makeDirective(lexer, opener.name, src.slice(0, end.end), opener.title, src.slice(opener.bodyStart, end.bodyEnd))
}

/** A `tab` (`column`, `card`) outside its group, with the closed siblings of its name after it past blank lines: a group. */
function implicitGroup(lexer: Lexer, src: string, first: DirectiveToken): DirectiveToken {
  const members: Token[] = [first]
  let end = first.raw.length
  for (;;) {
    let pos = end
    while (pos < src.length) {
      const stop = lineEnd(src, pos)
      if (src.slice(pos, stop).trim() !== '') break
      pos = nextLine(src, stop)
    }
    if (pos >= src.length) break
    const opener = openerAt(src.slice(pos))
    if (opener?.name !== first.name) break
    const next = closedBlock(lexer, src.slice(pos), opener)
    if (!next) break
    if (pos > end) members.push({ type: 'space', raw: src.slice(end, pos) })
    members.push(next)
    end = pos + next.raw.length
  }
  return { type: 'directive', raw: src.slice(0, end), name: MEMBER_GROUP[first.name]!, title: [], tokens: members, implicit: true }
}

/** `:::name Title` … `:::`. */
export const directiveExtension: TokenizerAndRendererExtension = {
  name: 'directive',
  level: 'block',
  childTokens: ['title', 'tokens'],
  // Where a paragraph stops for a block: an opener at the start of a later line. marked passes the paragraph
  // from its second character on, so a match at 0 is in the middle of its first line.
  start(src) {
    // While a block is open, its closers are text lines too.
    const re = open ? /(?<=\n) {0,3}:{3,}/g : /(?<=\n) {0,3}:{3,}[ \t]*([A-Za-z][A-Za-z0-9-]*)/g
    for (let m = re.exec(src); m; m = re.exec(src)) if (open || directiveName(m[1])) return m.index
    return undefined
  },
  tokenizer(src, tokens) {
    if (!/^ {0,3}:/.test(src)) return undefined
    if (open) {
      // Inside a block still open: an opener or closer line is a line of text.
      const end = lineEnd(src, 0)
      const line = src.slice(0, end)
      if (!CLOSER.test(line) && !openerAt(src)) return undefined
      return { type: 'directiveText', raw: src.slice(0, nextLine(src, end)), text: line.trim() } satisfies DirectiveTextToken
    }
    const opener = openerAt(src)
    if (!opener) return undefined
    const block = closedBlock(this.lexer, src, opener)
    if (block) {
      if (MEMBER_GROUP[block.name] && (tokens as Body)[groupMember] !== block.name) return implicitGroup(this.lexer, src, block) as unknown as Tokens.Generic
      return block as unknown as Tokens.Generic
    }
    // Still open: the opener is a line of text, its body the Markdown it is, to the end of its container.
    const body: Token[] = []
    open++
    try {
      this.lexer.blockTokens(src.slice(opener.bodyStart), body)
    } finally {
      open--
    }
    return { type: 'directiveOpen', raw: src, text: opener.line.trim(), tokens: body }
  },
}

/** A block still open: its opener as text, its body as it is. */
export const directiveOpenRenderer: TokenizerAndRendererExtension = {
  name: 'directiveOpen',
  level: 'block',
  childTokens: ['tokens'],
  renderer(tok) {
    return `<p class="directive-text">${escape(tok.text)}</p>${this.parser.parse(tok.tokens ?? [])}`
  },
}

export const directiveTextRenderer: TokenizerAndRendererExtension = {
  name: 'directiveText',
  level: 'block',
  renderer(tok) {
    return `<p class="directive-text">${escape(tok.text)}</p>`
  },
}

const ALERT = /^ {0,3}>[ \t]*\[!([A-Za-z][A-Za-z0-9-]*)\]([^\n]*)/

/** `> [!NOTE] Title` and the quote's lines after it: a callout. Up to a blank line or a line out of the quote. */
export const alertExtension: TokenizerAndRendererExtension = {
  name: 'alert',
  level: 'block',
  childTokens: ['title', 'tokens'],
  start(src) {
    const re = /(?<=\n) {0,3}>[ \t]*\[!([A-Za-z][A-Za-z0-9-]*)\]/g
    for (let m = re.exec(src); m; m = re.exec(src)) if (CALLOUTS.includes(directiveName(m[1])!)) return m.index
    return undefined
  },
  tokenizer(src) {
    const m = ALERT.exec(src)
    const name = m && directiveName(m[1])
    if (!m || !name || !CALLOUTS.includes(name)) return undefined
    let pos = nextLine(src, lineEnd(src, 0))
    const body: string[] = []
    while (pos < src.length) {
      const stop = lineEnd(src, pos)
      const q = /^ {0,3}>[ \t]?(.*)$/.exec(src.slice(pos, stop))
      if (!q) break
      body.push(q[1])
      pos = nextLine(src, stop)
    }
    const token = makeDirective(this.lexer, name, src.slice(0, pos), m[2].trim(), body.join('\n'))
    return token as unknown as Tokens.Generic
  },
}

function escape(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** One tab or column of a group: its member block and the group's blocks that follow it (those before the first join the first). */
export interface Panel {
  member: DirectiveToken
  blocks: Token[]
}

/** A group's panels; a lone member is a group of one. undefined when the body holds no member. */
export function groupPanels(token: DirectiveToken): Panel[] | undefined {
  const member = GROUP_MEMBER[token.name]
  if (!member) return [{ member: token, blocks: token.tokens }]
  const panels: Panel[] = []
  const leading: Token[] = []
  for (const child of token.tokens) {
    const d = child as unknown as DirectiveToken
    if (child.type === 'directive' && d.name === member) panels.push({ member: d, blocks: d.tokens.slice() })
    else if (panels.length) panels[panels.length - 1].blocks.push(child)
    else leading.push(child)
  }
  if (!panels.length) return undefined
  panels[0].blocks.unshift(...leading)
  return panels
}
