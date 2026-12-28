<script lang="ts">
  // The pinned messages of a conversation: omp's labels, whose entries stay in the
  // session after a compaction or on another branch. With several, a list of them
  // over the one open; its whole text is read when it shows.
  import { setContext, tick, untrack } from 'svelte'
  import type { TabState } from '../lib/tab.svelte'
  import { errorText } from '../lib/bridge'
  import { copyError } from '../lib/clipboard'
  import { stamp } from '../lib/format'
  import { t } from '../lib/i18n.svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { conversationFiles } from '../lib/open'
  import { keepPlace } from '../lib/place'
  import { newTranscript, type Msg } from '../lib/transcript'
  import Message from './Message.svelte'

  let { tab, onClose, onGoTo }: { tab: TabState; onClose: () => void; onGoTo: (key: string) => void } = $props()
  setContext<ConversationLinks>(conversationLinks, conversationFiles(() => tab, () => tab.cwd, () => tab.dirs.extra, (m) => tab.toast('error', m)))
  const nothing = newTranscript()

  let selected = $state(untrack(() => tab.view.pins.id))
  /** the one open: the one chosen, else the last pinned */
  const pin = $derived(tab.pins.find((p) => p.id === selected) ?? tab.pins.reduce<(typeof tab.pins)[number] | undefined>((a, b) => (a && a.order > b.order ? a : b), undefined))
  const id = $derived(pin?.id)
  function choose(to: string) {
    selected = tab.view.pins.id = to
  }

  let text = $state.raw<{ id: string; blocks?: string[]; error?: string } | null>(null)
  $effect(() => {
    const of = id
    if (!of) return
    let stale = false
    untrack(() => tab.entryText(of)).then(
      (blocks) => stale || (text = { id: of, blocks }),
      (e) => stale || (text = { id: of, error: errorText(e) }),
    )
    return () => (stale = true)
  })
  const blocks = $derived(text?.id === id ? text?.blocks : undefined)
  /** The entry as a message of the conversation, to show as it does there; a summary shows as a reply. */
  const msg = $derived<Msg | null>(
    pin && blocks ? { key: pin.id, role: pin.role || 'assistant', customType: pin.customType, content: blocks.map((b) => ({ type: 'text', text: b })), streaming: false } : null,
  )

  /** Attachment: a text goes back to where it was read, and keeps where it is read. */
  const reading = (of: string) => (el: HTMLElement) => {
    void tick().then(() => (el.scrollTop = tab.view.pins.read.get(of) ?? 0))
    const scrolled = () => void tab.view.pins.read.set(of, el.scrollTop)
    el.addEventListener('scroll', scrolled, { passive: true })
    return () => el.removeEventListener('scroll', scrolled)
  }

  const shown = $derived(id ? tab.messageOf(id) : undefined)
  /** why the conversation has no message to go to */
  const away = $derived(!id || shown || tab.loading ? '' : t(tab.tree.onPath(id) ? 'pins.compacted' : 'pins.elsewhere'))
  const block = $derived(tab.blocked ? t('branch.closed') : tab.moving ? t('branch.moving') : '')

  let copied = $state<{ ok: boolean; error?: string } | null>(null)
  async function copy() {
    let now: typeof copied = { ok: true }
    try {
      await navigator.clipboard.writeText((blocks ?? []).join(''))
    } catch (e) {
      now = { ok: false, error: copyError(e) }
    }
    copied = now
    const mine = copied
    setTimeout(() => copied === mine && (copied = null), now.ok ? 1200 : 4000)
  }
</script>

<aside class="panel" tabindex="-1">
  <header>
    <span class="ttl">{t('pins.title')}</span>
    <span class="spacer"></span>
    <button class="btn ghost" onclick={onClose} title={t('pins.close')} aria-label={t('pins.close')}>✕</button>
  </header>

  {#if tab.pins.length > 1}
    <div class="list" role="group" aria-label={t('pins.title')}>
      {#each tab.pins as p (p.id)}
        <button class={['item', { on: p.id === id }]} aria-pressed={p.id === id} title={p.label} onclick={() => choose(p.id)}>
          <span class="name ellipsis">{p.label}</span>
          <time class="faint" datetime={new Date(p.time).toISOString()}>{stamp(p.time)}</time>
        </button>
      {/each}
    </div>
  {/if}

  {#if pin}
    {#if tab.pins.length === 1}
      <div class="one">
        <span class="name ellipsis" title={pin.label}>{pin.label}</span>
        <time class="faint" datetime={new Date(pin.time).toISOString()}>{stamp(pin.time)}</time>
      </div>
    {/if}
    <div class="acts">
      <button class="chip" disabled={!blocks} title={copied?.error ?? ''} onclick={copy}>{copied ? t(copied.ok ? 'pins.copied' : 'message.copyFailed') : t('pins.copy')}</button>
      <!-- The hint is on what holds the button too: one that is off may not show its own. -->
      <span title={away}><button class="chip" disabled={!shown} title={away || t('pins.goToHint')} onclick={() => shown && onGoTo(shown.key)}>{t('pins.goTo')}</button></span>
      <button class="chip" disabled={!!block || tab.pinning} title={block || t('pins.unpinHint')} onclick={() => void tab.unpin(pin.id)}>{t('pins.unpin')}</button>
    </div>
    {#if msg}
      {#key msg.key}
        <div class="text selectable" role="document" tabindex="-1" {@attach keepPlace} {@attach untrack(() => reading(msg.key))}><div><Message {msg} transcript={nothing} /></div></div>
      {/key}
    {:else if text?.id === id && text?.error}
      <p class="note err selectable" role="alert">{t('pins.unread', { error: text.error })}</p>
    {/if}
  {:else}
    <p class="note faint">{t('pins.empty')}</p>
  {/if}
</aside>

<style>
  .panel {
    flex: 1;
    min-width: 0;
    border-left: 1px solid var(--border-soft);
    background: var(--bg-elev);
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 8px 0 14px;
    border-bottom: 1px solid var(--border-soft);
    flex: none;
  }
  .ttl {
    font-weight: 600;
    min-width: 0;
  }
  .spacer {
    flex: 1;
  }
  header .btn {
    height: 26px;
    padding: 0 10px;
  }
  .list {
    flex: none;
    max-height: 30%;
    overflow-y: auto;
    padding: 6px;
    border-bottom: 1px solid var(--border-soft);
  }
  .item,
  .one {
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    text-align: left;
    font-size: var(--fs-sm);
  }
  .item {
    padding: 5px 8px;
    border-radius: var(--radius);
  }
  .item:hover {
    background: var(--hover-bg);
  }
  .item.on {
    color: var(--sel-fg);
    background: var(--sel-bg);
  }
  .one {
    padding: 10px 14px 0;
    font-weight: 600;
  }
  .name {
    flex: 1;
    min-width: 0;
  }
  time {
    flex: none;
    font-size: var(--fs-xs);
    font-weight: 400;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 6px;
    flex: none;
  }
  .acts .chip:disabled {
    color: var(--disabled-fg);
    background: none;
    cursor: default;
  }
  /* As the conversation reads. */
  .text {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 14px 20px;
    font-size: var(--fs-prose);
    line-height: var(--lh-prose);
    border-top: 1px solid var(--border-soft);
  }
  .text:focus-visible {
    outline: none;
  }
  .note {
    margin: 0;
    padding: 18px 14px;
    font-size: var(--fs-sm);
    line-height: 1.5;
  }
  .err {
    color: var(--err);
    overflow-wrap: anywhere;
  }
</style>
