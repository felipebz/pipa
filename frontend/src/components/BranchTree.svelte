<script lang="ts">
  // The whole session tree, as omp's /tree shows it: every branch, the active path
  // marked. Choosing a point shows it: in the chat, on its branch, or here when the chat
  // no longer has it. Going back to one is the button on its row: a prompt comes back to
  // the composer. To the keyboard the rows are one stop of Tab, and that row's button the
  // next: the arrows go between the rows. Of a long one only the rows in view are on the
  // page (lib/window), with the one that has the focus and those whose text is open.
  import { flushSync, onDestroy, setContext, tick, untrack } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import type { TabState } from '../lib/tab.svelte'
  import type { TreeRow } from '../lib/branches'
  import { errorText } from '../lib/bridge'
  import { t } from '../lib/i18n.svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { arrowPlace } from '../lib/menuKeys'
  import { conversationFiles } from '../lib/open'
  import { entryMsg, newTranscript } from '../lib/transcript'
  import { DRAW_ALL, RowWindow } from '../lib/window'
  import Kite from './Kite.svelte'
  import Message from './Message.svelte'
  import Modal from './Modal.svelte'
  import Caret from './Caret.svelte'

  let { tab, onClose, onGoTo }: { tab: TabState; onClose: () => void; onGoTo: (key: string) => void } = $props()
  setContext<ConversationLinks>(conversationLinks, conversationFiles(() => tab, () => tab.cwd, () => tab.dirs.extra, (m) => tab.toast('error', m)))
  const nothing = newTranscript()

  let summarize = $state(false)
  const rows = $derived(tab.tree.rows())
  const places = $derived(new Map(rows.map((r, i) => [r.id, i])))
  const keys = $derived(tab.messageKeys())
  const block = $derived(tab.branchBlock)
  let panel = $state<HTMLElement | null>(null)
  let list = $state<HTMLElement | null>(null)
  /** the row that last had the focus */
  let focused = $state('')
  /** the row Tab stops at; as the tree opens, the current point */
  const stop = $derived((rows[places.get(focused) ?? -1] ?? rows.find((r) => r.leaf) ?? rows.at(-1))?.id)
  const stopRow = () => list?.querySelector<HTMLButtonElement>('.pick[tabindex="0"]')
  const kinds = { user: 'tree.user', assistant: 'tree.assistant', summary: 'tree.summary', compaction: 'tree.compaction' } as const
  /** the points whose text shows here, under their rows */
  const texts = new SvelteMap<string, { blocks?: string[]; error?: string }>()

  /** the room above the first row of a branch */
  const ROOM = 6
  /** how many rows the view goes before others are drawn */
  const STEP = 10
  /** the height of a row, and how many the view has: a guess until they are on the page */
  let height = $state(28)
  let view = $state(Math.ceil(innerHeight / 28))
  /** the row the view starts at, or one just above it: by its id, as others may come above; null as the tree opens, around the current point */
  let top = $state.raw<{ id: string; at: number } | null>(null)
  const all = $derived(new RowWindow(rows, (r) => r.start, height, ROOM))
  const drawn = $derived.by(() => {
    // Not by where the view is: nothing changes as a short one scrolls.
    if (rows.length <= DRAW_ALL) return all.draw(0, 0, [])
    const open = [...texts.keys(), stop ?? ''].flatMap((id) => places.get(id) ?? [])
    const first = top ? (places.get(top.id) ?? top.at) : (places.get(stop ?? '') ?? 0) - (view >> 1)
    return all.draw(first - view, first + STEP + 2 * view, open)
  })
  /** Takes the sizes the page gives the rows. */
  function measure() {
    const row = list?.querySelector('.row')?.getBoundingClientRect().height
    if (!row) return
    height = row
    view = Math.ceil(list!.clientHeight / row)
  }

  /** Has the rows around the view drawn; of a short list, they will be if it grows. */
  function look() {
    if (!list || !rows.length) return
    const y = list.getBoundingClientRect().top
    // The last child that starts above the view's top: a row, or a gap the view went into.
    const children = list.children
    let low = 0
    let high = children.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (children[mid].getBoundingClientRect().top <= y) low = mid
      else high = mid - 1
    }
    const el = children[low]
    const placeOf = (e: Element | null) => (e ? Number(e.ariaPosInSet) - 1 : undefined)
    const first = el.matches('.gap') ? all.within((placeOf(el.previousElementSibling) ?? -1) + 1, placeOf(el.nextElementSibling) ?? rows.length, y - el.getBoundingClientRect().top) : placeOf(el)!
    const at = first - (first % STEP)
    if (top?.id !== rows[at].id) top = { id: rows[at].id, at }
  }

  /** Attachment: what is in view changes as it scrolls, and its size with the window's. */
  function watch(el: HTMLElement) {
    const ro = new ResizeObserver(() => {
      measure()
      look()
    })
    ro.observe(el)
    el.addEventListener('scroll', look, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', look)
    }
  }

  /** Why a row cannot be chosen now, or null: showing a point of this branch waits for nothing but a move. */
  const rowBlock = (r: TreeRow) => (!r.active || tab.moving || tab.loading ? block : null)
  const hint = (r: TreeRow) => rowBlock(r) ?? t(!r.active ? 'tree.otherHint' : keys.has(r.id) ? 'tree.goHint' : tab.nearOlder.has(r.id) ? 'tree.loadHint' : 'tree.textHint')
  /** The reply the conversation is at has nowhere to go back to. */
  const movable = (r: TreeRow) => !r.leaf || r.kind === 'user'

  /** the row whose message is being loaded into the chat */
  let loading = $state('')
  onDestroy(() => {
    if (loading) tab.cancelOlder()
    loading = ''
  })

  async function choose(r: TreeRow) {
    if (rowBlock(r) || loading) return
    if (!r.active && !(await tab.moveTo(tab.tree.branchLeaf(r.id)))) return
    if (!keys.has(r.id) && tab.nearOlder.has(r.id) && !tab.loadingOlder) {
      loading = r.id
      await tab.loadOlder(r.id)
      // Closed meanwhile.
      if (!loading) return
      loading = ''
    }
    const key = tab.messageKeys().get(r.id)
    if (key) onGoTo(key)
    // A branch that ends at a prompt never answered: it is in the composer.
    else if (!r.active && tab.draft.edit?.target === r.id) onClose()
    else if (r.active || !texts.has(r.id)) toggleText(r.id)
  }

  function toggleText(id: string) {
    if (texts.delete(id)) return
    texts.set(id, {})
    const read = (text: { blocks?: string[]; error?: string }) => void (texts.has(id) && texts.set(id, text))
    tab.entryText(id).then(
      (blocks) => read({ blocks }),
      (e) => read({ error: errorText(e) }),
    )
  }

  /** Attachment: a text that opens below what shows is brought in, with its row. */
  function bringIn(el: HTMLElement) {
    void tick().then(() => el.closest('.item')?.scrollIntoView({ block: 'nearest' }))
  }

  async function move(r: TreeRow) {
    if (!block && (await tab.moveTo(r.id, summarize))) onClose()
  }

  // While it moves, the tree stays: Esc and a click outside wait for it.
  function close() {
    if (!tab.moving) onClose()
  }

  /** Once the dialog is open: until then its rows have no place to scroll to, and it takes the focus itself. */
  function start() {
    void tick().then(() => {
      measure()
      flushSync()
      const row = stopRow()
      row?.scrollIntoView({ block: 'center' })
      row?.focus({ preventScroll: true })
      look()
    })
  }

  function keydown(e: KeyboardEvent, at: number) {
    if (e.key === 'Enter') {
      // The Enter that opened the tree, still held, is no choice of a row.
      if (e.repeat) e.preventDefault()
      else ignoreHeld()
      return
    }
    const to = arrowPlace(e, rows.length, at, false)
    if (to === null) return
    e.preventDefault()
    // It is drawn from now on, wherever it is.
    focused = rows[to].id
    flushSync()
    const row = stopRow()
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'nearest' })
    look()
  }

  /** Nor is the one that chose a row, still held as the tree closes, a press of what has the focus next. */
  function ignoreHeld() {
    const on = (e: KeyboardEvent) => {
      if (e.type === 'keydown' && e.repeat) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      window.removeEventListener('keydown', on, true)
      window.removeEventListener('keyup', on, true)
    }
    window.addEventListener('keydown', on, true)
    window.addEventListener('keyup', on, true)
  }

  // Rows that come or go above leave the ones in view where they are.
  $effect.pre(() => {
    void rows
    untrack(() => {
      if (!list) return
      const y = list.getBoundingClientRect().top
      const el = [...list.children].find((c) => c.matches('.item') && c.getBoundingClientRect().bottom > y)
      const was = el?.getBoundingClientRect().top
      void tick().then(() => {
        if (!list || !el?.isConnected) return look()
        const off = el.getBoundingClientRect().top - was!
        if (Math.abs(off) >= 1) list.scrollTop += off
        look()
      })
    })
  })

  // A control that is disabled or goes away drops the focus out of the dialog, and the keys
  // with it: the row of the list takes it, or the panel when there is none.
  $effect.pre(() => {
    void [rows, block]
    if (!panel?.contains(document.activeElement)) return
    void tick().then(() => {
      if (!panel) return
      const now = document.activeElement
      if (!panel.contains(now) || now!.matches(':disabled')) (stopRow() ?? panel).focus({ preventScroll: true })
    })
  })
</script>

<Modal onClose={close} place="tall" labelledby="tree-title">
  <div class="panel" tabindex="-1" data-autofocus bind:this={panel}>
    <div class="head">
      <h2 id="tree-title">{t('tree.title')}</h2>
      <button class="x" onclick={onClose} disabled={!!tab.moving} title={t('tree.cancel')} aria-label={t('tree.cancel')}>✕</button>
    </div>
    <p class="faint hint">{t('tree.hint')}</p>
    {#if tab.entriesMore}
      <p class="faint hint" role="status">{tab.entriesMoreError ? t('tree.restFailed', { error: tab.entriesMoreError }) : t('tree.rest')}</p>
    {/if}
    <div class="rows" role={rows.length ? 'list' : undefined} bind:this={list} style:--room="{ROOM}px" {@attach start} {@attach watch}>
      {#each drawn.rows as { row: r, at, gap } (r.id)}
        {const text = $derived(texts.get(r.id))}
        {const folds = $derived(r.active && !keys.has(r.id) && !tab.nearOlder.has(r.id))}
        {#if gap}<div class="gap" role="presentation" style:height="{gap}px"></div>{/if}
        <div class="item" role="listitem" aria-setsize={rows.length} aria-posinset={at + 1}>
          <div class={['row', { active: r.active, user: r.kind === 'user', leaf: r.leaf, start: r.start }]} style:padding-left="{10 + r.depth * 18}px">
            <!-- One that cannot be chosen now keeps the focus, for the arrows and to say why. -->
            <button
              class="pick"
              aria-disabled={!!rowBlock(r)}
              aria-expanded={folds ? !!text : undefined}
              tabindex={r.id === stop ? 0 : -1}
              title={[r.text, hint(r)].filter(Boolean).join('\n\n')}
              onfocus={() => (focused = r.id)}
              onkeydown={(e) => keydown(e, at)}
              onclick={() => void choose(r)}
            >
              <span class="mark">{r.start ? '↳' : ''}</span>
              {#if r.label}<span class="label">[{r.label}]</span>{/if}
              <span class="kind {r.kind}">{t(kinds[r.kind])}</span>
              <span class="text ellipsis">{r.text}</span>
              {#if folds}<span class="faint" aria-hidden="true"><Caret to={text ? 'down' : 'right'} /></span>{/if}
              {#if loading === r.id}<Kite size={10} flying />{/if}
              {#if !r.active}<span class="other">{t('tree.other')}</span>{/if}
              {#if r.leaf}<span class="cur">{t('tree.current')}</span>{/if}
            </button>
            {#if movable(r)}
              <button
                class="act"
                aria-disabled={!!block}
                tabindex={r.id === stop ? 0 : -1}
                title={block ?? t(r.kind === 'user' ? 'tree.editHint' : 'tree.continueHint')}
                onfocus={() => (focused = r.id)}
                onkeydown={(e) => keydown(e, at)}
                onclick={() => void move(r)}>{t(r.kind === 'user' ? 'branch.edit' : 'tree.continue')}</button
              >
            {/if}
          </div>
          {#if text?.error}
            <p class="note err selectable" role="alert" {@attach bringIn}>{t('pins.unread', { error: text.error })}</p>
          {:else if text?.blocks}
            {#if text.blocks.join('').trim()}
              <div class="whole selectable" {@attach bringIn}><Message msg={entryMsg(tab.tree.get(r.id)!, text.blocks)} transcript={nothing} /></div>
            {:else}
              <p class="note faint" {@attach bringIn}>{t('tree.noText')}</p>
            {/if}
          {/if}
        </div>
      {/each}
      {#if drawn.rest}<div class="gap" role="presentation" style:height="{drawn.rest}px"></div>{/if}
      {#if rows.length === 0}<div class="faint none">{tab.entriesError ? t('tree.failed', { error: tab.entriesError }) : t('tree.empty')}</div>{/if}
    </div>
    <div class="foot">
      {#if tab.moving === 'summarizing'}
        <span class="busy"><Kite size={10} flying /> {t('tree.summarizing')}</span>
        <button class="btn" onclick={() => tab.abortSummary()}>{t('tree.cancel')}</button>
      {:else}
        <label class="sum"><input type="checkbox" bind:checked={summarize} disabled={!!tab.moving} /> {t('tree.summarize')}</label>
      {/if}
    </div>
  </div>
</Modal>

<style>
  .panel {
    width: 720px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
  }
  .head {
    display: flex;
    align-items: center;
    padding: 12px 16px 0;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .x {
    color: var(--text-dim);
    padding: 2px 6px;
  }
  .hint {
    margin: 4px 16px 10px;
    font-size: var(--fs-xs);
  }
  .rows {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border-top: 1px solid var(--border-soft);
    border-bottom: 1px solid var(--border-soft);
    padding: 6px 0;
  }
  /* Its height is its own, whatever is next to it: lib/window counts on it. */
  .item {
    display: flow-root;
  }
  .row {
    position: relative;
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding-right: 12px;
    color: var(--text-dim);
  }
  .row:hover {
    background: var(--hover-bg);
    color: var(--text);
  }
  .pick {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 0;
    text-align: left;
    color: inherit;
    font-weight: inherit;
  }
  .pick[aria-disabled='true'],
  .act[aria-disabled='true'] {
    cursor: default;
  }
  .pick[aria-disabled='true'] {
    opacity: 0.6;
  }
  /* Only the row in use gives it room, from its text; on the others it is out of the way, but Tab still finds it. */
  .act {
    position: absolute;
    right: 12px;
    flex: none;
    padding: 0 6px;
    border-radius: var(--radius);
    font-size: var(--fs-xs);
    font-weight: 400;
    color: var(--text);
    opacity: 0;
    pointer-events: none;
  }
  .row:hover .act,
  .row:focus-within .act {
    position: static;
    opacity: 1;
    pointer-events: auto;
  }
  .act:hover:not([aria-disabled='true']) {
    background: var(--bg-active);
  }
  .row .act[aria-disabled='true'] {
    color: var(--text-faint);
  }
  /* Your turns stand out as bands, the chat's own bubble; omp's answers sit dimmer between them. */
  .row.user {
    background: var(--bg-elev2);
    color: var(--text);
    font-weight: 600;
  }
  .row.start {
    margin-top: var(--room);
  }
  .row.start .mark {
    color: var(--text-faint);
  }
  /* Where you are: the one row selected, as in the sidebar. */
  .row.leaf {
    background: var(--sel-bg);
    color: var(--sel-fg);
  }
  /* However it came: the tree opens with it, by the mouse too. Inside the row, as the list cuts what is out of it. */
  .pick:focus {
    outline: none;
  }
  .row:has(.pick:focus) {
    outline: 1.5px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .mark {
    position: relative;
    align-self: stretch;
    width: 12px;
    flex: none;
  }
  /* The current path: a grey line down its rows, no colour. */
  .row.active .mark::before {
    content: '';
    position: absolute;
    top: -4px;
    bottom: -4px;
    left: 3px;
    width: 2px;
    background: var(--text-faint);
  }
  .row.active.start .mark::before {
    content: none;
  }
  .label {
    flex: none;
    color: var(--warn);
    font-family: var(--mono);
    font-size: var(--fs-xs);
  }
  .kind {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--text-faint);
    min-width: 44px;
  }
  .kind.user {
    color: var(--text);
  }
  .kind.summary,
  .kind.compaction {
    color: var(--accent-2);
  }
  .text {
    min-width: 0;
    flex: 1;
  }
  .cur {
    flex: none;
    font-size: var(--fs-xs);
    color: var(--sel-mark);
  }
  .other {
    flex: none;
    font-size: var(--fs-xs);
    font-weight: 400;
    color: var(--text-faint);
  }
  /* A point the chat no longer has, read here. */
  .whole {
    padding: 4px 16px 12px 34px;
    border-bottom: 1px solid var(--border-soft);
  }
  .note {
    margin: 4px 16px 8px 34px;
    font-size: var(--fs-sm);
  }
  .note.err {
    color: var(--err);
  }
  .none {
    padding: 8px 16px;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 16px;
    font-size: var(--fs-sm);
  }
  .sum {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-dim);
  }
  .busy {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    color: var(--text-dim);
  }
</style>
