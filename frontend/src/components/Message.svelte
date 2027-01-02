<script module lang="ts">
  // Thinking blocks the user opened or closed, by conversation, then message
  // and block: the choice holds through the rest of the reply, and when a
  // reply far from the view comes back.
  const thinkingToggled = new WeakMap<object, Map<string, boolean>>()
  // Long command outputs the user unfolded, by conversation and message.
  const outputsShown = new WeakMap<object, Set<string>>()
  /** A command output longer than this many lines starts folded. */
  export const FOLD_LINES = 30
</script>

<script lang="ts">
  import type { Msg, Transcript } from '../lib/transcript'
  import { i18n, t, tn } from '../lib/i18n.svelte'
  import type { Subagent, TabState } from '../lib/tab.svelte'
  import { contentText, duration, stamp, tokenRate, tokens } from '../lib/format'
  import { mentionParts } from '../lib/promptMentions'
  import { isConversation, isGit } from '../lib/addresses'
  import { gitName } from '../lib/gitRefs.svelte'
  import { conversationOf, conversationOpener, fullTitle, type ConversationOpener } from '../lib/conversations.svelte'
  import { MAGIC_KEYWORDS, keywordParts } from '../lib/magicKeywords'
  import { promptParts } from '../lib/prompt'
  import { highlight } from '../lib/markdown'
  import Markdown from './Markdown.svelte'
  import ToolCard from './ToolCard.svelte'
  import ChangedFiles from './ChangedFiles.svelte'
  import ShellCard from './ShellCard.svelte'
  import FileRefText from './FileRefText.svelte'
  import WorkpoolBatch from './WorkpoolBatch.svelte'
  import Tail from './Tail.svelte'
  import ImageViewer from './ImageViewer.svelte'
  import { dataUrl } from '../lib/images'
  import { getContext, untrack } from 'svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { suggestionOf } from '../lib/suggestions'
  import SuggestionCard from './SuggestionCard.svelte'
  import { noticeOf } from '../lib/notices'
  import NoticeLine from './NoticeLine.svelte'
  import Icon from './Icon.svelte'
  import { svc, errorText } from '../lib/bridge'
  import { copyError, copyFrom } from '../lib/clipboard'
  import { markHint, markText } from '../lib/context'
  import { homeFolder, type HomeFolder } from '../lib/paths'
  import { CONTINUATION } from '../lib/goal'
  import { isBtwInject, startsTurn } from '../lib/transcript'
  import { thinkingHidden, thinkingProfile, type ThinkingProfile } from '../lib/thinking.svelte'
  import { cardJobs, resultOf } from '../lib/jobs'
  import { shownBlocks } from '../lib/lazy.svelte'
  import { jobStatus } from '../lib/jobs.svelte'
  import { readWorkpool } from '../lib/workpool'
  import TanCard from './TanCard.svelte'

  let {
    msg,
    transcript,
    subagents = [],
    onOpenSubagent,
    tab,
    onFork,
    agent,
  }: {
    msg: Msg
    transcript: Transcript
    subagents?: Subagent[]
    onOpenSubagent?: (id: string) => void
    /** the tab whose conversation this is: edits, retries and branches; none in a subagent's transcript */
    tab?: TabState
    /** a fork's session file, to open in a new tab */
    onFork?: (file: string, planLost: string) => void
    /** the id of the subagent whose transcript this is */
    agent?: string
  } = $props()

  const blocks = $derived(Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: String(msg.content ?? '') }])
  // A reply still on its way whose last block shows nothing yet: GPT models stream
  // their reasoning as a thinking block without text, for as long as they think.
  const last = $derived(blocks.at(-1))
  const waiting = $derived(msg.streaming && !(last?.type === 'toolCall' || (last?.type === 'thinking' && last.thinking) || (last?.type === 'text' && last.text)))
  const userText = $derived(msg.role === 'user' ? contentText(msg.content) : '')
  /** a reply's text, what its Copy takes */
  const replyText = $derived(contentText(msg.content))
  /** its speed; not one cut short, whose tokens may be counted in part */
  const rate = $derived(msg.streaming || msg.stopReason === 'aborted' || msg.stopReason === 'error' ? '' : tokenRate(msg.usage?.output, msg.duration))
  // Fenced and inline code show as code; the rest as typed, with mentions
  // as chips. The template keeps a prompt's parts on one line: the prompt keeps
  // its white space, so any between tags would show.
  const promptSegments = $derived(userText ? promptParts(userText) : [])
  // The magic keywords omp applied to this prompt, by the notices it sent ahead of it.
  const applied = $derived(msg.keywords ? MAGIC_KEYWORDS.filter((k) => msg.keywords!.includes(k.id)) : [])
  const images = $derived(Array.isArray(msg.content) ? msg.content.filter((b: any) => b?.type === 'image') : [])
  /** the copy button's word after a click: copied once on the clipboard, or why it is not */
  let copied = $state<{ ok: boolean; error?: string } | null>(null)
  let viewing = $state<string | null>(null)

  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  const openConversation = getContext<ConversationOpener | undefined>(conversationOpener)
  const homeOf = getContext<HomeFolder | undefined>(homeFolder)
  /** none for a conversation on another machine: this one's is not its */
  const home = () => (conversation?.tab().host ? '' : (homeOf?.() ?? ''))
  function openPage(url: string) {
    svc.OpenURL(url).catch((e) => tab?.toast('error', t('message.linkFailed', { error: errorText(e) })))
  }
  function openMentioned(path: string) {
    conversation?.mentioned(path)
  }

  // Thinking starts folded; a click opens or folds it for good. Folded while
  // it streams, its summary follows the last line of it. With omp's
  // thinkingTitles a block has short titles of the work, one per line, which
  // its titles field says: the last one stays in the summary once it ended.
  const profileOf = getContext<ThinkingProfile | undefined>(thinkingProfile)
  const hideThinking = $derived(thinkingHidden(profileOf ? profileOf() : ''))
  function toggledThinking(): Map<string, boolean> {
    let m = thinkingToggled.get(transcript)
    if (!m) thinkingToggled.set(transcript, (m = new Map()))
    return m
  }
  const thinkingKey = (i: number) => `${msg.key}:${i}`
  let thinkingOpen = $state<Record<number, boolean>>(
    untrack(() => {
      const open: Record<number, boolean> = {}
      for (const [k, v] of toggledThinking()) if (k.startsWith(`${msg.key}:`)) open[Number(k.slice(msg.key.length + 1))] = v
      return open
    }),
  )
  function toggleThinking(e: Event, i: number) {
    e.preventDefault()
    const open = !thinkingOpen[i]
    thinkingOpen[i] = open
    toggledThinking().set(thinkingKey(i), open)
  }
  const liveBlock = (i: number) => msg.streaming && i === blocks.length - 1
  /** its last row: how a reply that ended did, with its actions */
  const ended = $derived(!msg.streaming && msg.stopReason && msg.stopReason !== 'toolUse' && (replyText || msg.stopReason === 'aborted'))
  // Calls in a row, most often each a message of its own, stand together: no margin on the side a card is on.
  const seen = $derived(msg.role === 'assistant' ? blocks.filter((b, i) => shownBlocks([b], hideThinking && !liveBlock(i)).length) : [])
  const joins = $derived({ 'tool-first': seen[0]?.type === 'toolCall', 'tool-last': seen.at(-1)?.type === 'toolCall' && !waiting && !ended })
  /** the last line of a thinking, for its folded summary */
  function lastLine(text: string): string {
    const lines = text.trimEnd().split('\n')
    return (lines.at(-1) ?? '').trim()
  }
  /** the titles of a thinking that came as titles */
  const linesOf = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean)

  // A long command output starts folded; "show all" holds for the conversation.
  let outputShown = $state(untrack(() => outputsShown.get(transcript)?.has(msg.key) ?? false))
  function toggleOutput() {
    outputShown = !outputShown
    let s = outputsShown.get(transcript)
    if (!s) outputsShown.set(transcript, (s = new Set()))
    if (outputShown) s.add(msg.key)
    else s.delete(msg.key)
  }

  // Branching: the session entry of this message, the other branches at a prompt,
  // and the prompt an answer came from.
  const entry = $derived(tab && (startsTurn(msg) || (msg.role === 'assistant' && msg.attribution !== 'agent')) ? tab.tree.entryOf(msg) : undefined)
  const sib = $derived(entry && startsTurn(msg) ? tab!.tree.siblings(entry) : null)
  const block = $derived(tab?.branchBlock ?? null)
  /** a finished reply is pinned as the entry it is; one that is pinned already, whatever it is, can be unpinned */
  const pinned = $derived(!!entry && tab!.tree.label(entry) !== undefined)
  const pinnable = $derived(!!entry && (pinned || (msg.stopReason !== 'aborted' && msg.stopReason !== 'error')))
  const pinBlock = $derived(tab?.blocked ? t('branch.closed') : tab?.moving ? t('branch.moving') : null)
  const origin = $derived.by(() => {
    if (!tab || msg.role !== 'assistant') return undefined
    const list = transcript.messages
    for (let i = list.indexOf(msg) - 1; i >= 0; i--) {
      if (startsTurn(list[i])) return list[i]
    }
    return undefined
  })

  async function fork() {
    const copy = entry ? await tab!.forkAt(entry) : null
    if (copy) onFork?.(copy.file, copy.planLost)
  }

  async function copyAll() {
    try {
      await navigator.clipboard.writeText(replyText)
      copied = { ok: true }
    } catch (e) {
      copied = { ok: false, error: copyError(e) }
    }
    const shown = copied
    setTimeout(() => copied === shown && (copied = null), shown.ok ? 1200 : 4000)
  }

  function copyCode(e: MouseEvent, code: string) {
    void copyFrom(e.currentTarget as HTMLElement, code)
  }
</script>

{#snippet chat(url: string, name: string)}{const s = $derived(conversationOf(url))}{const what = $derived(isGit(url) ? gitName(url, name) : s ? fullTitle(s) : name)}{const item = $derived(tab?.forge.item(url))}{#if item}<span class="mdl chat" role="link" tabindex="0" data-address={url} title={t('forge.open', { title: item.title })} onclick={() => openPage(item.url)} onkeydown={(e) => e.key === 'Enter' && openPage(item.url)}>{name}</span>{:else if openConversation && !tab?.host && isConversation(url)}<span class="mdl chat" role="link" tabindex="0" data-address={url} title={t('message.openConversation', { title: what })} onclick={() => openConversation(url)} onkeydown={(e) => e.key === 'Enter' && openConversation(url)}>{name}</span>{:else}<span class="mdl" data-address={url} title={what}>{name}</span>{/if}{/snippet}

{#if msg.cut}<div class="note info">{t('message.cut')}</div>{/if}
{#if msg.mark}
  <div class="mark" role="separator" title={markHint(msg.mark)}><span>{markText(msg.mark, home())}</span></div>
{:else if msg.tan}
  <TanCard tan={msg.tan} sub={subagents.find((s) => s.id === msg.tan!.id)} {onOpenSubagent} />
{:else if msg.role === 'custom' && msg.customType === CONTINUATION}
  <div class="mark cont" role="separator"><span>↻ {t('goal.continued')}</span></div>
{:else if msg.advisor}
  <!-- An advisor's notes for the agent: one block per note, the serious ones standing out. -->
  {const blockers = $derived(msg.advisor.filter((n) => n.severity === 'blocker').length)}
  <div class="advisor" role="group" aria-label={t('advisor.card')}>
    <div class="adv-head">
      <span class="adv-tag">{t('advisor.card')}</span>
      <span class="faint">{tn('advisor.notes', msg.advisor.length)}</span>
      {#if blockers}<span class="sev blocker">{tn('advisor.blockers', blockers)}</span>{/if}
    </div>
    {#each msg.advisor as n, i (i)}
      <div class="adv-note {n.severity ?? 'none'}">
        {#if n.severity || n.advisor || n.turnsAgo}
          <div class="adv-meta">
            {#if n.severity}<span class="sev {n.severity}">{t(`advisor.severity.${n.severity}`)}</span>{/if}
            {#if n.advisor}<span class="adv-who">{n.advisor}</span>{/if}
            {#if n.turnsAgo}<span class="faint">{tn('advisor.turnsAgo', n.turnsAgo)}</span>{/if}
          </div>
        {/if}
        <div class="adv-text selectable"><Markdown text={n.note} /></div>
      </div>
    {/each}
  </div>
{:else if isBtwInject(msg)}
  <!-- A request passed from the /btw panel: it starts a turn as a prompt does. -->
  <div class="user">
    <div class="prompt btw">
      {#if tab}
        <button class="from" title={t('btw.fromAsideHint')} onclick={() => (tab.sideRequest = 'btw')}>↪ {t('btw.fromAside')}</button>
      {:else}
        <div class="from">↪ {t('btw.fromAside')}</div>
      {/if}
      {#if contentText(msg.content)}<div class="btw-text selectable"><Markdown text={contentText(msg.content)} /></div>{/if}
      {#if images.length}<div class={['shots', { below: !!contentText(msg.content) }]}>
          {#each images as img, i (i)}
            <button class="shot" onclick={() => (viewing = dataUrl(img))}><img alt={t('message.attachment')} src={dataUrl(img)} /></button>
          {/each}
        </div>{/if}
    </div>
  </div>
  {@render turnActions(false)}
  {#if viewing}<ImageViewer src={viewing} onClose={() => (viewing = null)} />{/if}
{:else if msg.role === 'user' && msg.attribution === 'agent'}
  {const work = $derived(readWorkpool(userText))}
  {#if work}
    <div class="work selectable"><WorkpoolBatch {work} {agent} /></div>
  {:else}
    <details class="sys">
      <summary>{t('message.internal')}</summary>
      <div class="sys-body selectable">{userText}</div>
    </details>
  {/if}
{:else if msg.role === 'user'}
  {#if userText || images.length}
    <div class="user">
      <div class="prompt selectable">
        {#if msg.scheduled}<div class="from scheduled"><Icon name="clock" size={11} />{t('message.scheduled')}</div>{/if}{#each promptSegments as s, i (i)}{#if s.kind === 'code'}<div class="code"><div class="code-head"><span>{s.lang || t('message.plainText')}</span><button class="copy" onclick={(e) => copyCode(e, s.text)}>{t('message.copy')}</button></div><pre><code class="hljs">{@html highlight(s.text, s.lang)}</code></pre></div>{:else if s.kind === 'inline'}<code class="inline">{s.text}</code>{:else}{#each mentionParts(s.text, msg.mentions) as p, j (j)}{#if p.mention?.url}{@render chat(p.mention.url, p.text)}{:else if p.mention}<span class="mdl" title={[p.mention.selector, p.mention.agent].filter(Boolean).join(' · ')}>{p.text}</span>{:else if applied.length}{#each keywordParts(p.text, applied) as w, k (k)}{#if w.keyword}<span class="magic kw-{w.keyword.id}" title={t('magic.applied', { word: w.keyword.word, what: t(w.keyword.hint) })}>{w.text}</span>{:else}{w.text}{/if}{/each}{:else}{p.text}{/if}{/each}{/if}{/each}{#if images.length}<div class={['shots', { below: !!userText }]}>
            {#each images as img, i (i)}
              <button class="shot" onclick={() => (viewing = dataUrl(img))}><img alt={t('message.attachment')} src={dataUrl(img)} /></button>
            {/each}
          </div>{/if}
      </div>
    </div>
    {@render turnActions(true)}
    {#if viewing}<ImageViewer src={viewing} onClose={() => (viewing = null)} />{/if}
  {/if}
{:else if msg.role === 'assistant'}
  <div class={['assistant', joins]}>
    {#each blocks as b, i (i)}
      {#if b?.type === 'thinking' && b.thinking && hideThinking}
        {#if liveBlock(i)}
          <div class="thinking hidden-think">
            {#if b.titles === true && lastLine(b.thinking)}<span class="line">{lastLine(b.thinking)}</span>{:else}{t('message.thinkingLive')}{/if}
          </div>
        {/if}
      {:else if b?.type === 'thinking' && b.thinking}
        <details class="thinking" open={thinkingOpen[i] ?? false}>
          <summary onclick={(e) => toggleThinking(e, i)}>
            <span class="what">{liveBlock(i) ? t('message.thinkingLive') : t('message.thinking')}</span>
            {#if (liveBlock(i) || b.titles === true) && !thinkingOpen[i]}<span class="line">{lastLine(b.thinking)}</span>{/if}
          </summary>
          {#if b.titles === true}
            <ul class="think-body titles selectable">
              {#each linesOf(b.thinking) as title, n (n)}<li>{title}</li>{/each}
            </ul>
          {:else}
            <div class="think-body selectable">{b.thinking}</div>
          {/if}
        </details>
      {:else if b?.type === 'text' && b.text}
        <Markdown text={b.text} />
      {:else if b?.type === 'toolCall'}
        {const suggestion = $derived(suggestionOf(transcript.tools[b.id], b))}
        {const notice = $derived(noticeOf(transcript.tools[b.id], b))}
        {#if suggestion}<SuggestionCard {suggestion} />{:else if notice !== null}<NoticeLine text={notice} />{:else}<ToolCard run={transcript.tools[b.id]} block={b} {subagents} {onOpenSubagent} />{/if}
        <ChangedFiles run={transcript.tools[b.id]} />
      {/if}
    {/each}
    {#if waiting}
      <div class="typing"><Tail /></div>
    {/if}
    {#if ended}
      <div class="meta">
        <!-- A stopped reply says so all along; the rest of the row shows on hover or focus. -->
        {#if msg.stopReason === 'aborted'}<span class="warn">{t('message.aborted')}</span>{/if}
        <span class="hover">
          {#if replyText}<button class={['chip', { fail: copied && !copied.ok }]} title={copied?.error ?? ''} onclick={copyAll}>{copied ? t(copied.ok ? 'button.copied' : 'button.copyFailed') : t('button.copy')}</button>{/if}
          {#if replyText && pinnable}<button class="chip pin" disabled={!!pinBlock || tab!.pinning} title={pinBlock ?? t(pinned ? 'pins.unpinHint' : 'pins.pinHint')} onclick={() => void (pinned ? tab!.unpin(entry!) : tab!.pin(entry!, replyText))}>{t(pinned ? 'pins.unpin' : 'pins.pin')}</button>{/if}
          <span class="facts faint">
            {#if msg.model}<span class="model" title={msg.model}>{msg.model}</span>{/if}
            <span class="rest">
              {#if msg.usage?.output}<span>· {t('message.tokens', { n: tokens(msg.usage.output) })}</span>{/if}
              {#if rate}<span class="rate" title={msg.ttft ? t('message.tookFirst', { time: duration(msg.duration), first: duration(msg.ttft) }) : t('message.took', { time: duration(msg.duration) })}>· {t('message.rate', { n: rate })}</span>{/if}
              {#if msg.timestamp}{@render time('· ')}{/if}
            </span>
          </span>
          {#if origin && tab?.tree.entryOf(origin)}
            <button class="chip" disabled={!!block} title={block ?? t('branch.retry')} onclick={() => tab!.retry(origin)}>{@render name(t('branch.retry'), t('branch.retryShort'))}</button>
            {#if entry}<button class="chip" disabled={!!block} title={block ?? t('branch.fork')} onclick={fork}>{@render name(t('branch.fork'), t('branch.forkShort'))}</button>{/if}
          {/if}
        </span>
      </div>
    {/if}
  </div>
{:else if msg.role === 'fileMention' && msg.files?.length}
  <div class="mentioned faint">
    {t('message.attached')}
    {#each msg.files as f, i (i)}
      <span
        ><button
          class="link mono"
          onclick={() => openMentioned(f.path)}
          title={f.skippedReason ? t(f.skippedReason === 'tooLarge' ? 'message.mentionTooLarge' : 'message.mentionBinary') : f.path}
          >{f.path}</button
        >{#if f.skippedReason}*{/if}{#if i < msg.files.length - 1},{/if}</span
      >
    {/each}
  </div>
{:else if msg.role === 'command'}
  {#if msg.command}
    <!-- The / command typed, as the user's: what the output below answers. -->
    <div class="user"><div class="prompt slash mono selectable">{msg.command}</div></div>
  {/if}
  {#if contentText(msg.content)}
    {const long = $derived(contentText(msg.content).split('\n').length > FOLD_LINES)}
    {const folded = $derived(long && !outputShown)}
    <div class={['note command out', { linked: !!msg.command, folded }]}>
      <div class="out-body selectable"><Markdown text={contentText(msg.content)} breaks /></div>
      {#if long}<button class="link more" aria-expanded={!folded} onclick={toggleOutput}>{folded ? t('message.showAll') : t('message.showLess')}</button>{/if}
    </div>
  {/if}
{:else if msg.role === 'error'}
  <div class="note error selectable">{msg.content}{#if tab?.retryNote === msg.key && !tab.busy}<div class="again"><button class="btn" disabled={!!block} title={block ?? t('cut.retryHint')} onclick={() => void tab!.retryTurn()}>{t('cut.retry')}</button></div>{/if}</div>
{:else if msg.role === 'info'}
  <div class="note info">{msg.content}</div>
{:else if msg.role === 'bashExecution' && msg.shell}
  {const long = $derived(msg.shell.output.split('\n').length > FOLD_LINES)}
  <ShellCard command={msg.command ?? ''} run={msg.shell} startedAt={msg.timestamp} {long} folded={long && !outputShown} onToggle={toggleOutput} onCancel={tab && (() => tab.abortShell())} />
{:else if msg.jobs}
  <!-- Background jobs that finished, with what they gave the agent folded. -->
  {const jobs = $derived(cardJobs(msg.jobs))}
  {#if jobs.length}
    <details class="sys job">
      <summary>
        {#each jobs as j, i (i)}
          <span class="job-line">
            <span class="job-name ellipsis" title={j.name}>{t('jobs.finished', { name: j.name })}</span>
            <span class="job-facts">
              {#if j.status}<span class="status {j.status}">{jobStatus(j.status)}</span>{/if}
              {#if j.exitCode != null}<span>{t('tool.exitCode', { code: j.exitCode })}</span>{/if}
              {#if j.durationMs != null}<span>{duration(j.durationMs)}</span>{/if}
            </span>
          </span>
        {/each}
      </summary>
      <div class="sys-body selectable"><FileRefText text={resultOf(contentText(msg.content))} files={false} /></div>
    </details>
  {/if}
{:else if msg.role !== 'toolResult' && msg.display !== false && contentText(msg.content)}
  <!-- A skill the user invoked: what omp sent the model for it, folded under the skill's name. -->
  <details class={['sys', { skill: msg.skill != null }]}>
    <summary>{msg.skill != null ? t('message.skill', { name: msg.skill }) : msg.customType ? t('message.notice', { type: msg.customType }) : t('message.systemNotice')}</summary>
    <div class="sys-body selectable">{contentText(msg.content)}</div>
  </details>
{/if}

<!-- A button's name, whose end leaves when the row is narrow. -->
{#snippet name(full: string, short: string)}{#if full.startsWith(short)}{short}<span class="end">{full.slice(short.length)}</span>{:else}{full}{/if}{/snippet}

<!-- When the message was sent, the full date in its hint. -->
{#snippet time(before: string)}<time class="faint" datetime={new Date(msg.timestamp!).toISOString()} title={new Date(msg.timestamp!).toLocaleString(i18n.locale)}>{before}{stamp(msg.timestamp!)}</time>{/snippet}

<!-- Below a turn's start: its time, edit (a typed prompt only), retry and fork on hover, and its branches. -->
{#snippet turnActions(editable: boolean)}
  {#if entry || msg.timestamp}
    <div class="uactions">
      <span class="hover">
        {#if msg.timestamp}{@render time('')}{/if}
        {#if entry}
          {#if editable}<button class="chip" disabled={!!block} title={block ?? ''} onclick={() => tab!.edit(msg)}>{t('branch.edit')}</button>{/if}
          <button class="chip" disabled={!!block} title={block ?? t('branch.retry')} onclick={() => tab!.retry(msg)}>{@render name(t('branch.retry'), t('branch.retryShort'))}</button>
          <button class="chip" disabled={!!block} title={block ?? t('branch.fork')} onclick={fork}>{@render name(t('branch.fork'), t('branch.forkShort'))}</button>
        {/if}
      </span>
      {#if sib && sib.ids.length > 1}
        <span class="sibs">
          <button disabled={!!block || sib.index === 0} title={block ?? t('branch.prev')} aria-label={t('branch.prev')} onclick={() => tab!.switchBranch(sib.ids[sib.index - 1])}>‹</button>
          <span class="faint">{sib.index + 1}/{sib.ids.length}</span>
          <button disabled={!!block || sib.index === sib.ids.length - 1} title={block ?? t('branch.next')} aria-label={t('branch.next')} onclick={() => tab!.switchBranch(sib.ids[sib.index + 1])}>›</button>
        </span>
      {/if}
    </div>
  {/if}
{/snippet}

<style>
  .mark {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 14px 0;
    color: var(--text-faint);
    font: var(--fs-xs)/1.4 var(--mono);
  }
  .mark span {
    min-width: 0;
    overflow-wrap: anywhere;
    text-align: center;
  }
  .mark::before,
  .mark::after {
    content: '';
    flex: 1;
    min-width: 24px;
    border-top: 1px solid var(--border);
  }
  .mark.cont {
    margin: 8px 0;
    color: var(--text-faint);
  }
  /* An advisor's card: a header, then each note on a rail the colour of its severity. */
  .advisor {
    margin: 10px 0;
    font-size: var(--fs-sm);
  }
  .adv-head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin-bottom: 4px;
    font: var(--fs-xs)/1.4 var(--mono);
  }
  .adv-tag {
    color: var(--text-dim);
    font-weight: 600;
  }
  .adv-note {
    margin: 3px 0;
    padding: 2px 0 2px 10px;
    border-left: 2px solid var(--border);
  }
  .adv-note.concern {
    border-left-color: var(--warn);
  }
  .adv-note.blocker {
    border-left-color: var(--err);
    background: color-mix(in srgb, var(--err) 7%, transparent);
  }
  .adv-meta {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 2px 8px;
    font: var(--fs-xs)/1.5 var(--mono);
  }
  .sev {
    color: var(--text-faint);
  }
  .sev.concern {
    color: var(--warn);
  }
  .sev.blocker {
    color: var(--err);
    font-weight: 600;
  }
  .adv-who {
    color: var(--text-dim);
  }
  .adv-text {
    color: var(--text-dim);
  }
  .adv-note.blocker .adv-text,
  .adv-note.concern .adv-text {
    color: var(--text);
  }
  .adv-text :global(.md > :first-child) {
    margin-top: 0;
  }
  .adv-text :global(.md > :last-child) {
    margin-bottom: 0;
  }
  .uactions {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    gap: 8px;
    margin: -8px 0 14px;
    min-height: 24px;
    font-size: var(--fs-xs);
  }
  /* As a block: a chip's flex would drop the space before the end of its name. */
  .uactions .chip {
    display: block;
    flex: none;
  }
  .uactions .sibs {
    flex: none;
  }
  /* Short of room, a long date gives way, not the buttons. */
  .uactions time {
    min-width: 0;
    margin-right: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .uactions .hover {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
    white-space: nowrap;
    opacity: 0;
    transition: opacity 0.12s;
  }
  .user:hover + .uactions .hover,
  .uactions:hover .hover,
  .uactions:focus-within .hover {
    opacity: 1;
  }
  .sibs {
    display: flex;
    align-items: center;
    gap: 2px;
    font-family: var(--mono);
  }
  .sibs button {
    padding: 0 6px;
    color: var(--text-dim);
    border-radius: var(--radius);
  }
  .sibs button:hover:not(:disabled) {
    background: var(--hover-bg);
    color: var(--text);
  }
  .sibs button:disabled {
    color: var(--disabled-fg);
  }
  .mentioned {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0 6px;
    /* right under the prompt it belongs to */
    margin: -8px 0 16px;
    font-size: var(--fs-xs);
  }
  .mentioned .link {
    color: var(--accent-2);
    font-size: inherit;
  }
  .mentioned .link:hover {
    text-decoration: underline;
  }
  .user {
    display: flex;
    justify-content: flex-end;
    margin: 28px 0 14px;
  }
  .user:first-child {
    margin-top: 0;
  }
  /* A model the prompt tagged, as its chip in the composer. */
  .mdl {
    padding: 0 4px;
    border-radius: 3px;
    background: var(--match-bg);
  }
  .mdl.chat {
    cursor: pointer;
  }
  .mdl.chat:hover {
    text-decoration: underline;
  }
  /* A magic keyword omp applied: in its color too, as text the composer cannot color. */
  .prompt .magic {
    /* lightened, to read on the bubble */
    color: color-mix(in srgb, var(--kw) 70%, var(--text));
    text-shadow: 0 0 8px color-mix(in srgb, var(--kw) 40%, transparent);
  }
  .prompt {
    max-width: 78%;
    padding: 10px 16px;
    line-height: 1.6;
    background: var(--bg-active);
    border-radius: var(--radius);
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
  }
  /* From /btw: a label on top in the panel's tone, the text as Markdown. */
  .prompt.btw {
    white-space: normal;
  }
  .from {
    display: block;
    margin-bottom: 2px;
    font: var(--fs-xs) / 1.4 var(--mono);
    color: var(--accent-2);
    text-align: left;
  }
  .from.scheduled {
    display: flex;
    align-items: center;
    gap: 5px;
    color: var(--text-dim);
  }
  button.from:hover {
    text-decoration: underline;
  }
  .btw-text :global(.md > :first-child) {
    margin-top: 0;
  }
  .btw-text :global(.md > :last-child) {
    margin-bottom: 0;
  }
  .prompt .code {
    margin: 0.4em 0;
    white-space: normal;
  }
  .prompt .code pre {
    white-space: pre;
  }
  .prompt code.inline {
    font: calc(0.86em * var(--code-scale)) var(--mono);
    background: rgba(255, 255, 255, 0.07);
    border-radius: var(--radius);
    padding: 0.12em 0.3em;
  }
  .shots {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    white-space: normal;
  }
  .shots.below {
    margin-top: 8px;
  }
  .shot {
    display: block;
    cursor: zoom-in;
  }
  .shot img {
    display: block;
    max-width: 240px;
    max-height: 180px;
    border-radius: var(--radius);
  }
  .assistant {
    margin: 10px 0 12px;
  }
  .assistant.tool-first {
    margin-top: 0;
  }
  .assistant.tool-last {
    margin-bottom: 0;
  }
  .assistant > :global(.md + .tool),
  .assistant > :global(.tool + .md) {
    margin-top: 10px;
  }
  .thinking {
    margin: 4px 0 8px;
    color: var(--text-dim);
  }
  .thinking summary,
  .hidden-think {
    font: var(--fs-xs) var(--mono);
    color: var(--text-faint);
  }
  .hidden-think {
    display: flex;
    min-width: 0;
  }
  .hidden-think .line {
    margin-left: 0;
  }
  .thinking summary {
    display: flex;
    min-width: 0;
    cursor: pointer;
    list-style: none;
  }
  .thinking summary::-webkit-details-marker {
    display: none;
  }
  .thinking summary::before,
  .hidden-think::before {
    content: '◇ ';
    white-space: pre;
  }
  .what {
    flex: none;
  }
  /* The last line of a thinking on its way, or its last title, on one line. */
  .line {
    flex: 1;
    min-width: 0;
    margin-left: 8px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: var(--font);
    font-style: italic;
    color: var(--text-dim);
  }
  .think-body {
    white-space: pre-wrap;
    font-size: 0.92em;
    line-height: 1.6;
    font-style: italic;
    border-left: 1px solid var(--border);
    padding: 2px 0 2px 10px;
    margin-top: 4px;
  }
  .titles {
    margin-bottom: 0;
    list-style: none;
  }
  /* On one baseline: its texts are of two sizes and line heights. */
  .meta {
    display: flex;
    align-items: baseline;
    gap: 6px;
    margin-top: 4px;
    font-size: var(--fs-xs);
  }
  .meta .hover {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
    opacity: 0;
    transition: opacity 0.15s;
  }
  /* One line: short of room, the buttons take their short names, then the facts give way,
     the model's name first. The factor is so large that what comes later loses no fraction
     of a pixel, which would put an ellipsis on it. In em: it follows the interface's size. */
  .meta,
  .uactions {
    container-type: inline-size;
  }
  @container (max-width: 48em) {
    .end {
      display: none;
    }
    .meta .hover {
      gap: 2px;
    }
  }
  .meta .warn {
    flex: none;
  }
  .meta .chip:first-child,
  .meta .chip.pin {
    flex: none;
  }
  .meta .chip:not(:first-child, .pin) {
    display: block;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .facts {
    display: flex;
    align-items: baseline;
    flex-shrink: 1000000;
    gap: 6px;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
  }
  .facts .model {
    flex-shrink: 1000000;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* What does not fit wraps to a second line, out of sight: each leaves whole, the last first. */
  .rest {
    display: flex;
    flex-wrap: wrap;
    gap: 0 6px;
    min-width: 0;
    height: 1.5em;
    line-height: 1.5;
    overflow: hidden;
  }
  .assistant:hover .meta .hover,
  .meta:focus-within .hover {
    opacity: 1;
  }
  .warn {
    color: var(--warn);
  }
  .note {
    margin: 8px 0;
    padding: 8px 12px;
    border-radius: var(--radius);
    font-size: var(--fs-sm);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .note.command {
    border-left: 1px solid var(--border);
    border-radius: 0;
    padding: 2px 12px;
    color: var(--text-dim);
  }
  /* A command's output, as Markdown; under the command it answers. */
  .note.command.out {
    white-space: normal;
  }
  .note.command.out.linked {
    margin-top: 6px;
  }
  .folded .out-body {
    max-height: calc(1.55em * 16);
    overflow: hidden;
    mask-image: linear-gradient(to bottom, #000 70%, transparent);
  }
  .more {
    margin-top: 4px;
    font-size: var(--fs-xs);
  }
  /* The / command typed: one compact line, in mono. */
  .prompt.slash {
    padding: 4px 12px;
    font-size: var(--fs-sm);
  }
  .note.error {
    background: color-mix(in srgb, var(--err) 8%, transparent);
    border-left: 2px solid var(--err);
    border-radius: 0;
    color: var(--err);
  }
  .note .again {
    margin-top: 10px;
    white-space: normal;
  }
  .note.info {
    color: var(--text-faint);
    padding: 2px 0;
    font: var(--fs-sm)/1.6 var(--mono);
  }
  /* A later batch of a workpool: a card as that of the subagent's task. */
  .work {
    margin: 14px 0;
    padding: 6px 12px 8px;
    background: var(--bg-elev2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
  }
  .sys {
    margin: 6px 0;
    font-size: var(--fs-sm);
    color: var(--text-faint);
  }
  /* A skill invoked reads as the user's step, not as a notice. */
  .sys.skill summary {
    font-family: var(--font);
    font-size: var(--fs-sm);
    color: var(--text-dim);
  }
  .sys summary {
    cursor: pointer;
    list-style: none;
    font-family: var(--mono);
    font-size: var(--fs-xs);
  }
  .sys summary::before {
    content: '› ';
  }
  .sys[open] summary::before {
    content: '⌄ ';
  }
  .sys.job {
    padding: 6px 10px;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    color: var(--text-dim);
  }
  .sys.job summary::before {
    content: none;
  }
  .job-line {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .job-name {
    min-width: 0;
  }
  .job-facts {
    display: flex;
    flex: none;
    gap: 10px;
    margin-left: auto;
    color: var(--text-faint);
  }
  .status.completed {
    color: var(--ok);
  }
  .status.failed {
    color: var(--err);
  }
  .sys-body {
    white-space: pre-wrap;
    word-break: break-word;
    max-height: 260px;
    overflow: auto;
    border-left: 2px solid var(--border);
    padding: 2px 0 2px 10px;
    margin-top: 4px;
    font-family: var(--mono);
    font-size: var(--fs-xs);
  }
  .typing {
    display: flex;
    padding: 6px 0;
  }
</style>
