<script module lang="ts">
  import { SUGGEST } from '../lib/suggestions'
  import { NOTIFY } from '../lib/notices'
  import { SCHEDULE } from '../lib/schedule'
  // Cards the user opened or closed, by tool call: a reply far from the view
  // shows as text and its cards come back as they were left.
  const toggled = new Map<string, boolean>()
  /** What a call that ended well shows before its name; the tools not here, those of MCP servers among them, a wrench. */
  const ICONS = new Map<string, IconName>([
    ['bash', 'terminal'],
    ['read', 'file'],
    ['write', 'file'],
    ['edit', 'edit'],
    ['eval', 'code'],
    ['find', 'search'],
    ['grep', 'search'],
    ['glob', 'search'],
    ['web_search', 'search'],
    ['ask', 'chat'],
    [SUGGEST, 'chat'],
    [NOTIFY, 'bell'],
    [SCHEDULE, 'clock'],
    ['task', 'branch'],
    [BATCH, 'edit'],
  ])
</script>

<script lang="ts">
  import { getContext, onMount, untrack } from 'svelte'
  import type { ToolRun } from '../lib/transcript'
  import type { Subagent } from '../lib/tab.svelte'
  import { askOutcome, cardSummary, diffStats, editPreview, evalCells, findResult, parseArgs, parseDiff, parseNumbered, pathListing, resultImages, resultText, selectorLine, firstChange, changeStats, changesText, mediaPaths, shellSteps, splitCommand, toolArgs, toolLabel, toolSummary, withoutSelector } from '../lib/tools'
  import { fileHint, openable, openHint, openTarget, targetOf, type FileAt } from '../lib/open'
  import { svc, errorText } from '../lib/bridge'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { dataUrl } from '../lib/images'
  import { basename } from '../lib/paths'
  import ImageViewer from './ImageViewer.svelte'
  import { duration, tokens } from '../lib/format'
  import { highlight, highlightLines, langForPath, svgDataUrl } from '../lib/markdown'
  import { t, tn } from '../lib/i18n.svelte'
  import Icon, { type IconName } from './Icon.svelte'
  import { BATCH } from '../lib/fileChanges'
  import Kite from './Kite.svelte'
  import ToolCard from './ToolCard.svelte'
  import StatusDot, { runState } from './StatusDot.svelte'
  import { isRunning } from '../lib/subagents.svelte'
  import DiffView from './DiffView.svelte'
  import FileRefText from './FileRefText.svelte'
  import { approvalWaits, type ApprovalWaits } from '../lib/permission'
  import { planReviews, type PlanReviews } from '../lib/planReview.svelte'

  let {
    run,
    block,
    subagents = [],
    onOpenSubagent,
    listed = false,
  }: {
    run?: ToolRun
    block?: any
    subagents?: Subagent[]
    onOpenSubagent?: (id: string) => void
    /** one of the files a command changed: closed until asked for, as there may be many */
    listed?: boolean
  } = $props()

  const name = $derived(run?.name ?? block?.name ?? 'tool')
  const args = $derived(parseArgs(run, block))
  const status = $derived(run?.status ?? 'pending')
  const call = $derived({ status, result: run?.result })
  // bash: the commands as omp ran them, from the trace it streams while they run;
  // without one (a call moved to the background), the command split by hand.
  const details = $derived(run?.result?.details ?? run?.partial?.details)
  const steps = $derived(
    name === 'bash' ? (shellSteps(details?.trace, status === 'running' || status === 'pending') ?? splitCommand(args.command ?? '')) : null,
  )
  const stepsHtml = $derived(steps?.map((s) => highlight(s.text, 'bash')) ?? [])
  const exitCode = $derived(status === 'done' || status === 'error' ? details?.trace?.status : undefined)
  // todo: the panel above the composer shows the list; the card only says how far it got.
  const summary = $derived(cardSummary(name, args, run, steps))
  const output = $derived(resultText(run?.result ?? run?.partial))
  const found = $derived(name === 'find' && status !== 'error' ? findResult(details) : undefined)
  const keywords = $derived(Array.isArray(args.grep_keywords) ? args.grep_keywords.filter((k: unknown): k is string => typeof k === 'string' && !!k) : [])
  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  /** the tool runs on another machine: its files are there, and its output comes at its end */
  const remote = $derived(!!conversation?.tab().host)
  // A file a search found, relative to the folder omp searched from.
  function openFound(path: string, at: FileAt, e: MouseEvent) {
    conversation?.open(path, at, e, found?.cwd ?? details?.cwd)
  }
  let viewing = $state<string | null>(null)
  const diff = $derived(run?.result?.details?.diff ? parseDiff(run.result.details.diff) : null)
  /** the files a command changed, when this card is for them all */
  const changed = $derived<ToolRun[] | null>(name === BATCH ? args.changes : null)
  const stats = $derived(diff ? diffStats(diff) : changed ? changeStats(changed) : null)
  // The file the tool works on names the language: edit takes it from its input.
  const lang = $derived(langForPath(name === 'edit' ? toolSummary('edit', args) : withoutSelector(args.path ?? '')))
  const shownArgs = $derived(toolArgs(name, args))
  const listing = $derived((name === 'grep' || name === 'glob') && status !== 'error' && output ? pathListing(output) : undefined)
  const flags = $derived(shownArgs.filter((a) => a.value === ''))
  const valued = $derived(shownArgs.filter((a) => a.value !== ''))
  // Until omp applies an edit, its input shows what it will change.
  const diffLines = $derived(diff ?? (name === 'edit' && typeof args.input === 'string' ? editPreview(args.input) : null))
  // What a read, edit or write works on, and the line to open its file at, if
  // known: where the read starts, the edit's first change.
  const named = $derived(
    name === 'read' && typeof args.path === 'string'
      ? { address: args.path, line: selectorLine(args.path) }
      : name === 'edit' && toolSummary('edit', args)
        ? { address: toolSummary('edit', args), line: firstChange(diffLines) }
        : name === 'write' && typeof args.path === 'string'
          ? { address: args.path, line: undefined }
          : null,
  )
  const deleted = $derived(name === 'edit' && details?.op === 'delete')
  const target = $derived(named && !deleted && openable(conversation?.tab(), targetOf(name, named.address, details)))
  function openAt(line: number | undefined, e: MouseEvent) {
    if (!target || !conversation) return
    if ('file' in target) conversation.open(target.file, { line }, e, undefined, name === 'read' ? shots[0] : undefined)
    else openTarget(conversation.tab(), conversation.cwd(), target, {}, e, conversation.fail)
  }
  // The lines shown open too, but only those of a file on the disk.
  const onLine = $derived(conversation && target && 'file' in target ? openAt : undefined)
  const numbered = $derived(name === 'read' && status !== 'error' && output ? parseNumbered(output) : null)
  const numberedHtml = $derived(numbered ? highlightLines(numbered.lines.map((l) => l.text).join('\n'), lang) : [])
  // Shown even with the card closed: an image is what the tool was for. omp
  // reads an SVG as text; when the whole document came back, it is drawn too.
  // The text is numbered (`N:line`) or plain, depending on omp's read settings.
  const svgRead = $derived(
    name === 'read' && status !== 'error' && /\.svg$/i.test(args.path ?? '')
      ? (numbered?.lines.map((l) => l.text).join('\n') ?? output).trim()
      : '',
  )
  const shots = $derived([
    ...resultImages(run?.result ?? run?.partial).map(dataUrl),
    ...(/<svg[\s>]/i.test(svgRead) && /<\/svg>\s*$/i.test(svgRead) ? [svgDataUrl(svgRead)] : []),
  ])
  const media = $derived(mediaPaths(run))
  // An SVG that does not load is left out rather than shown as a broken image.
  let broken = $state<string[]>([])
  const children = $derived(subagents.filter((s) => s.parentToolCallId && s.parentToolCallId === (run?.id ?? block?.id)))
  // Each task's subagent, by the id omp gave it: a name asked for twice is another id the
  // second time ("Fix", "Fix-2"). The name is all there is when omp says neither id nor place.
  const taskRows = $derived.by(() => {
    if (name !== 'task') return []
    const told = [...(details?.progress ?? []), ...(details?.results ?? [])]
    return (args.tasks ?? []).map((task: any, i: number) => {
      const id: string | undefined = told.find((p) => p?.index === i)?.id
      const sub = id ? children.find((c) => c.id === id) : (children.find((c) => c.index === i) ?? children.find((c) => c.id === task.name))
      return { task, sub, label: sub?.id ?? id ?? task.name ?? `#${i + 1}` }
    })
  })
  // A task call returns while its subagents may still run: its mark says how they are doing.
  const mark = $derived.by(() => {
    if (status === 'running' || status === 'pending') return 'running'
    if (name === 'ask') {
      const how = askOutcome(call)
      return how === 'answered' ? 'done' : how === 'failed' ? 'failed' : 'stopped'
    }
    if (status === 'error') return 'failed'
    if (name !== 'task') return 'done'
    if (children.some(isRunning)) return 'running'
    const ended = children.map((c) => runState(c.status))
    return ended.includes('failed') ? 'failed' : ended.includes('stopped') ? 'stopped' : 'done'
  })
  const elapsed = $derived(run?.startedAt && run?.endedAt ? duration(run.endedAt - run.startedAt) : '')

  const cells = $derived(name === 'eval' ? evalCells(args, details, output) : [])

  // Long shell and eval output shows its end; the rest is one click away.
  const TAIL = 20
  let fullOutput = $state(false)
  function tail(text: string): { text: string; hidden: number } {
    const lines = text.split('\n')
    const hidden = !fullOutput && lines.length > TAIL + 5 ? lines.length - TAIL : 0
    return { text: hidden ? lines.slice(hidden).join('\n') : text, hidden }
  }
  const shellOut = $derived(tail(output))

  // Edits and running shells start open; the rest stay compact.
  const callId = $derived(run?.id ?? block?.id ?? '')
  // The card's call never changes: what was left on it is read once.
  let manual = $state<boolean | null>(untrack(() => toggled.get(callId)) ?? null)
  function toggle() {
    manual = !open
    if (callId) toggled.set(callId, manual)
  }
  // An approval dialog waits on this call: its own request, or one of a call it runs.
  // The dialog shows what it asks, whole; the card only points to it.
  const waits = getContext<ApprovalWaits | undefined>(approvalWaits)
  // The ask tool waits on the question the dialog shows.
  const waiting = $derived(!!callId && (!!waits?.has(callId) || (name === 'ask' && status === 'running' && !!waits?.asking())))
  // The plan this call proposed was not approved, and can be looked at again.
  const reviews = getContext<PlanReviews | undefined>(planReviews)
  const refused = $derived(!!callId && reviews?.call() === callId)
  // Search opens the card a match is hidden in (a command's later lines, the end of a long one) and closes it as it goes on.
  let revealed = $state(false)
  let card = $state<HTMLElement>()
  onMount(() => {
    // Not what a card inside this one is told.
    const on = (e: Event) => e.target === card && (revealed = (e as CustomEvent<boolean>).detail)
    card?.addEventListener('pipa-search', on)
    return () => card?.removeEventListener('pipa-search', on)
  })
  const open = $derived(revealed || (manual ?? (!waiting && !listed && (name === 'edit' || name === 'task' || (name === 'bash' && status === 'running') || (name === 'ask' ? mark === 'failed' : status === 'error')))))
</script>

<div class={['tool', { error: mark === 'failed', waiting }]} bind:this={card}>
  <div class="head" role="button" tabindex="0" aria-expanded={open} onclick={toggle} onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget && (e.preventDefault(), toggle())}>
    <span class="st">
      {#if waiting}
        <span class="ico ask">?</span>
      {:else if mark === 'running'}
        <Kite size={10} flying={!waits?.paused()} />
      {:else if mark === 'failed'}
        <span class="ico err">✕</span>
      {:else if mark === 'stopped'}
        <StatusDot state="stopped" label={name === 'ask' ? summary : t('subagents.aborted')} />
      {:else}
        <span class="ico done" role="img" aria-label={t('phase.done')}><Icon name={ICONS.get(name) ?? 'tool'} size={14} /></span>
      {/if}
    </span>
    <span class="name">{changed ? tn('tool.changed', changed.length) : toolLabel(name)}</span>
    {#if run?.intent}<span class="intent ellipsis">{run.intent}</span>{/if}
    {#if waiting}
      <button
        class="wait reach"
        title={t('tool.awaitingApprovalHint')}
        onclick={(e) => {
          e.stopPropagation()
          waits?.reach()
        }}>{t(name === 'ask' ? 'tool.ask.waiting' : 'tool.awaitingApproval')} ↓</button
      >
    {/if}
    {#if named && target && conversation}
      <span class="sum mono ellipsis">
        <button
          class="file-link"
          title={'file' in target ? fileHint(target.file) : openHint(target)}
          onclick={(e) => {
            e.stopPropagation()
            openAt(named.line, e)
          }}>{summary}</button
        >
      </span>
    {:else if name === 'bash'}
      <!-- Search reads the whole command, which the card does not always show (its steps leave out a cd, a line's end): from a copy that is not shown, or, once it opens the card for a match, from the command in the body. -->
      <span class="sum mono ellipsis"><span class="vis">{summary}</span>{#if !revealed}<span class="full" hidden>{args.command ?? ''}</span>{/if}</span>
    {:else if changed}
      <!-- For search: the files, until the card is open on theirs. -->
      <span class="sum">{#if !open}<span class="full" hidden>{changesText(changed)}</span>{/if}</span>
    {:else}
      <span class="sum mono ellipsis">{summary}</span>
    {/if}
    {#if refused}
      <button
        class="btn review"
        title={reviews?.block() ?? t('plan.reviewHint')}
        onclick={(e) => {
          e.stopPropagation()
          reviews?.open()
        }}>{t('plan.review')}</button
      >
    {/if}
    {#if deleted}<span class="faint count">{t('tool.deleted')}</span>{/if}
    {#if stats}
      <span class="mono add">+{stats.add}</span><span class="mono del">−{stats.del}</span>
    {/if}
    {#if found}
      {#if found.incomplete}<span class="wait">{t('tool.findPartial')}</span>{/if}
      <span class="faint count">{found.hits.length ? tn('tool.findFiles', found.hits.length) : t('tool.findNothing')}</span>
    {/if}
    <span class="faint time">{elapsed}</span>
    <span class={['chev', { open }]}>›</span>
  </div>

  {#if shots.some((s) => !broken.includes(s))}
    <div class="shots">
      {#each shots as src, i (i)}
        {#if !broken.includes(src)}
          <button class="shot" onclick={() => (viewing = src)} title={t('tool.enlarge')}>
            <img alt={t('tool.image')} {src} class={{ svg: src.startsWith('data:image/svg') }} onerror={() => (broken = [...broken, src])} />
          </button>
        {/if}
      {/each}
    </div>
    <ImageViewer src={viewing} onClose={() => (viewing = null)} />
  {/if}
  {#if media.length}
    <div class="media mono">
      {#each media as path, i (i)}
        <button class="path ellipsis" disabled={remote || !conversation} title={path} onclick={(e) => conversation?.media(path, e)}><span class="name">{basename(path)}</span></button>
      {/each}
    </div>
  {/if}

  {#if open && changed}
    <div class="changed">
      {#each changed as c (c.id)}<ToolCard run={c} listed />{/each}
    </div>
  {:else if open}
    <div class="body selectable">
      {#if name === 'task'}
        {#if taskRows.length}
          <div class="tasks">
            {#each taskRows as { task, sub, label }, i (i)}
              <button class="task-row" onclick={() => sub && onOpenSubagent?.(sub.id)} disabled={!sub}>
                <StatusDot state={sub && isRunning(sub) && waits?.paused() ? 'paused' : runState(sub?.status)} />
                <span class="tname">{label}</span>
                <span class="dim ellipsis">{task.task ?? task.assignment ?? ''}</span>
              </button>
            {/each}
          </div>
        {/if}
        <!-- The task result is written for the model (job ids, proc:// tips); keep it one click away. -->
        {#if output}
          <details class="raw" open={status === 'error'}>
            <summary>{t('tool.output')}</summary>
            <pre class={['out mono', { 'err-out': status === 'error' }]}><FileRefText text={output} files={false} /></pre>
          </details>
        {/if}
      {:else if diffLines?.length}
        <DiffView lines={diffLines} {lang} {onLine} />
        {#if !diff && status === 'error' && output}<pre class="out mono err-out">{output}</pre>{/if}
      {:else if numbered}
        <DiffView
          lines={numbered.lines.map((l) => ({ kind: ' ' as const, num: l.num, text: l.text }))}
          html={numberedHtml}
          header={numbered.header}
          {onLine}
        />
      {:else if name === 'write' && args.content}
        <pre class="out mono"><code class="hljs">{@html highlight(args.content, lang)}</code></pre>
        {#if status === 'error' && output}<pre class="out mono err-out">{output}</pre>{/if}
      {:else if name === 'bash'}
        {#if steps && !revealed}
          <div class="steps mono">
            {#each steps as s, i (i)}
              <div class="step {s.state}">
                <span class="tx hljs">{@html stepsHtml[i]}{#if s.joiner}<span class="joiner">{' ' + s.joiner}</span>{/if}</span>
                <span class="when">
                  {#if s.state === 'fail' && s.code != null}<span class="bad">{t('tool.exitCode', { code: s.code })}</span>{/if}
                  {#if s.state === 'running'}<Kite size={9} flying />{:else if s.ms != null}{duration(s.ms)}{/if}
                </span>
              </div>
            {/each}
          </div>
        {:else}
          <pre class="out mono cmd"><code class="hljs searchable">{@html highlight(args.command ?? '', 'bash')}</code></pre>
        {/if}
        {#if remote && status === 'running' && !output}<div class="later" role="status">{t('tool.outputAtEnd')}</div>{/if}
        {#if output || exitCode != null}
          <div class="out-head mono">
            <span>{t('tool.shellOutput')}</span>
            {#if exitCode}<span class="bad">{t('tool.exitCode', { code: exitCode })}</span>{/if}
            {#if shellOut.hidden}<button class="more" onclick={() => (fullOutput = true)}>{tn('tool.earlierLines', shellOut.hidden)}</button>{/if}
          </div>
          {#if output}<pre class="out mono"><FileRefText text={shellOut.text} /></pre>{/if}
        {/if}
      {:else if found}
        <div class="find">
          {#if (args.query ?? '').length > 60 || found.scope || keywords.length}
            <div class="ask">
              {#if (args.query ?? '').length > 60}<div class="query">{args.query}</div>{/if}
              {#if found.scope || keywords.length}
                <div class="terms">
                  {#if found.scope}<span class="faint">{t('tool.findIn')}</span> <span class="mono scope">{found.scope}</span>{/if}
                  {#each keywords as k (k)}<span class="kw mono">{k}</span>{/each}
                </div>
              {/if}
            </div>
          {/if}
          {#each found.hits as h (h.path)}
            {const hl = $derived(langForPath(h.file))}
            <div class={['hit mono', { strong: h.score >= 0.8, mid: h.score >= 0.5 && h.score < 0.8 }]}>
              <div class="file">
                <span class="bar" style:--s={h.score}></span>
                <span class="score">{h.score.toFixed(2)}</span>
                <button class="path ellipsis" disabled={remote} title={h.path} onclick={(e) => openFound(h.path, { line: h.ranges[0]?.start }, e)}><span class="dir">{h.dir}</span><span class="name">{h.file}</span></button>
                <span class="seen">{tn('tool.findSeen', h.seen)}{#if h.partial}<span title={t('tool.findPartialFile')}>{' · ' + t('tool.findPartial')}</span>{/if}</span>
              </div>
              {#each h.ranges as r, i (i)}
                <div class="range"><button class="lines" disabled={remote} onclick={(e) => openFound(h.path, { line: r.start }, e)}>:{r.lines}</button><code class="snippet hljs ellipsis">{@html highlight(r.snippet, hl)}</code></div>
              {/each}
            </div>
          {/each}
          {#if found.literal.length}
            <div class="out-head mono"><span>{t('tool.findLiteral')}</span></div>
            {#each found.literal as l, i (i)}
              <div class="literal mono">
                <button class="path ellipsis" disabled={remote} title={l.path} onclick={(e) => openFound(l.path, { line: l.line }, e)}><span class="dir">{l.dir}</span><span class="name">{l.file}</span></button>
                <button class="lines" disabled={remote} onclick={(e) => openFound(l.path, { line: l.line }, e)}>:{l.line}</button>
                <code class="snippet hljs ellipsis">{@html highlight(l.snippet, langForPath(l.file))}</code>
              </div>
            {/each}
          {/if}
          {#if found.incomplete}
            <div class="note">
              {#if found.incomplete.kind === 'timeout'}{t('tool.findTimeout', { verified: found.incomplete.verified, passages: found.incomplete.passages })}
              {:else if found.incomplete.kind === 'requests'}{t('tool.findRequests')}
              {:else}{t('tool.findUnverified', { verified: found.incomplete.verified, listed: found.incomplete.listed })}{/if}
            </div>
          {/if}
          <div
            class="stats mono faint"
            title={t('tool.findCost', { tokens: tokens(found.tokens), api: duration(found.apiMs) })}
          >
            {t('tool.findStats', { listed: found.listed, read: found.read })} · {tn('tool.findRequestsN', found.requests)} · ${found.cost.toFixed(4)}
          </div>
        </div>
      {:else if name === 'eval'}
        {#if remote && status === 'running' && !output}<div class="later" role="status">{t('tool.outputAtEnd')}</div>{/if}
        {#each cells as cell, i (i)}
          {const out = $derived(tail(cell.output))}
          {#if cells.length > 1}<div class="out-head mono"><span>{cell.title || `#${i + 1}`}</span></div>{/if}
          <pre class="out mono cmd"><code class="hljs">{@html highlight(cell.code, cell.language)}</code></pre>
          {#if cell.output || cell.failed || cell.running}
            <div class="out-head mono">
              <span>{t('tool.shellOutput')}</span>
              {#if cell.failed}<span class="bad">{t('tool.evalFailed')}</span>{/if}
              {#if cell.running}<Kite size={9} flying />{:else if cell.ms != null}<span>{duration(cell.ms)}</span>{/if}
              {#if out.hidden}<button class="more" onclick={() => (fullOutput = true)}>{tn('tool.earlierLines', out.hidden)}</button>{/if}
            </div>
            {#if cell.output}<pre class={['out mono', { 'err-out': cell.failed }]}><FileRefText text={out.text} files={false} /></pre>{/if}
          {/if}
        {/each}
      {:else}
        {#if name === 'edit' && details?.diffOmitted}<div class="later">{t('tool.diffOmitted')}</div>{:else if listed && name === 'edit' && details?.diff === '' && !args.rename}<div class="later">{t('tool.diffNone')}</div>{/if}
        {#if flags.length}
          <div class="flags">{#each flags as f (f.key)}<span class="flag mono">{f.key}</span>{/each}</div>
        {/if}
        {#if valued.length}
          <dl class="args mono">
            {#each valued as a (a.key)}
              <dt>{a.key}</dt>
              <dd>
                {#if Array.isArray(a.value)}
                  <ul>{#each a.value as v, i (i)}<li>{v}</li>{/each}</ul>
                {:else if a.value.includes('\n')}<pre>{a.value}</pre>{:else}{a.value}{/if}
              </dd>
            {/each}
          </dl>
        {/if}
        {#if listing}
          <div class="find listing">
            {#each listing.groups as g, gi (gi)}
              {#if g.root}<div class="root mono ellipsis" title={g.root}>{g.root}</div>{/if}
              {#each g.files as f (f.path)}
                {const hl = $derived(langForPath(f.file))}
                <div class="hit mono">
                  <div class="file">
                    <button class="path ellipsis" disabled={remote} title={f.path} onclick={(e) => openFound(f.path, { line: Number(f.lines.find((l) => l)?.num) || undefined }, e)}><span class="dir">{f.dir}</span><span class="name">{f.file}</span></button>
                  </div>
                  {#each f.lines as l, i (i)}
                    {#if l}
                      <div class={['range', { ctx: !l.match }]}><button class="lines" disabled={remote} onclick={(e) => openFound(f.path, { line: Number(l.num) }, e)}>{l.num}</button><code class="snippet hljs ellipsis">{@html highlight(l.text, hl)}</code></div>
                    {:else}
                      <div class="range"><span class="lines">⋮</span></div>
                    {/if}
                  {/each}
                </div>
              {/each}
            {/each}
            {#each listing.notes as n, i (i)}<div class="stats mono faint"><FileRefText text={n} files={false} /></div>{/each}
          </div>
        {:else if output && name === 'read' && lang && status !== 'error'}
          {const cut = $derived(/\n\[cut: local:\/\/[^\]\n]+\]\s*$/.exec(output))}
          <pre class="out mono"><code class="hljs">{@html highlight(cut ? output.slice(0, cut.index) : output, lang)}</code>{#if cut}<FileRefText text={cut[0]} files={false} />{/if}</pre>
        {:else if output}
          <pre class={['out mono', { 'err-out': status === 'error' }]}><FileRefText text={output} files={false} /></pre>
        {/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  /* One line in the log; the body is a panel below it, in the column of the text. */
  .tool {
    margin-left: -6px;
    /* not a margin: those of two cards would be one */
    padding-block: 1px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: calc(30px * var(--ui-scale));
    padding: 0 6px;
    border-radius: var(--radius);
    text-align: left;
    font-family: var(--mono);
    font-size: var(--fs-sm);
    cursor: pointer;
  }
  .head:hover {
    background: var(--bg-elev);
  }
  /* Inside: the box of its message, which cuts what is past it, ends where the header does. */
  .head:focus-visible {
    outline-offset: -1.5px;
  }
  .file-link {
    max-width: 100%;
    font: inherit;
    color: inherit;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .file-link:hover,
  button.lines:hover {
    color: var(--hover-fg);
    text-decoration: underline;
  }
  button.lines {
    font: inherit;
    cursor: pointer;
  }
  .head .name {
    font: 500 var(--fs-md) var(--font);
  }
  .tool.error > .head .name {
    color: var(--err);
  }
  .st {
    width: 14px;
    display: flex;
    justify-content: center;
  }
  .ico {
    font-size: var(--fs-xs);
  }
  .ico.done {
    display: flex;
    color: var(--text-faint);
  }
  .ico.err {
    color: var(--err);
  }
  .ico.ask {
    color: var(--warn);
    font-weight: 700;
  }
  .name {
    font-weight: 600;
    flex: none;
  }
  .intent {
    color: var(--text-dim);
    font-family: var(--font);
    font-size: var(--fs-sm);
    max-width: 30%;
    flex: none;
  }
  .sum {
    color: var(--text-dim);
    flex: 1;
    min-width: 0;
  }
  .add {
    color: var(--ok);
  }
  .del {
    color: var(--err);
  }
  .time {
    font-size: var(--fs-xs);
  }
  .chev {
    color: var(--text-faint);
    transition: transform 0.12s;
  }
  .chev.open {
    transform: rotate(90deg);
  }
  .body {
    margin: 2px 0 8px 6px;
    background: var(--bg-code);
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    max-height: 420px;
    overflow: auto;
  }
  /* The files of a command that changed many: their cards, under its name. */
  .changed {
    margin-left: 28px;
  }
  /* Nothing to show yet: no panel. */
  .body:not(:has(*)) {
    display: none;
  }
  .raw summary {
    cursor: pointer;
    list-style: none;
    padding: 4px 12px 6px;
    font: var(--fs-xs) var(--mono);
    color: var(--text-faint);
  }
  .raw summary::before {
    content: '› ';
  }
  .raw[open] summary::before {
    content: '⌄ ';
  }
  .raw summary:hover {
    color: var(--text-dim);
  }
  pre.out {
    white-space: pre-wrap;
    word-break: break-word;
    color: var(--text-dim);
  }
  pre.cmd {
    color: var(--text);
  }
  /* over the output, when there is one */
  pre.cmd:not(:last-child),
  .steps:not(:last-child) {
    border-bottom: 1px solid var(--border-soft);
  }
  /* the arguments the header does not show: flags that are on, then name and value */
  .flags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin: 8px 12px 6px;
  }
  .flag {
    padding: 0 6px;
    border-radius: var(--radius);
    background: var(--bg-elev);
    color: var(--text-dim);
    font-size: var(--fs-xs);
  }
  .args {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 12px;
    margin: 0;
    padding: 8px 12px;
    font-size: var(--fs-sm);
  }
  .args dt {
    color: var(--text-faint);
  }
  .args dd {
    margin: 0;
    min-width: 0;
    color: var(--text-dim);
    overflow-wrap: anywhere;
  }
  .args ul {
    margin: 0;
    padding-left: 16px;
  }
  .args pre {
    margin: 0;
    white-space: pre-wrap;
  }
  .err-out {
    color: var(--err) !important;
  }
  .tool.waiting > .head {
    background: color-mix(in srgb, var(--warn) 7%, transparent);
  }
  .wait {
    flex: none;
    font: var(--fs-xs) var(--font);
    color: var(--warn);
    border: 1px solid color-mix(in srgb, var(--warn) 45%, transparent);
    border-radius: var(--radius);
    padding: 0 6px;
  }
  .review {
    flex: none;
    font: var(--fs-xs) var(--font);
    padding: 0 6px;
  }
  .wait.reach {
    cursor: pointer;
  }
  .wait.reach:hover {
    background: color-mix(in srgb, var(--warn) 14%, transparent);
  }
  .shots {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 4px 0 6px 28px;
  }
  .media {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    margin: 4px 0 6px 28px;
  }
  .media .path {
    max-width: 100%;
  }
  .media .name {
    font-weight: inherit;
    color: var(--text-dim);
  }
  .media .path:hover:enabled .name {
    color: var(--hover-fg);
  }
  .shot {
    display: block;
    cursor: zoom-in;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .shot img {
    display: block;
    max-width: min(100%, 520px);
    max-height: 300px;
  }
  /* Most SVGs are drawn for a white page: dark strokes on no background. */
  .shot img.svg {
    background: #fff;
  }
  /* bash: one command per line, with how long it took or how it failed */
  .steps {
    padding: 6px 0 6px 10px;
    font-size: var(--fs-sm);
    line-height: 1.55;
  }
  .step {
    display: flex;
    align-items: baseline;
  }
  .step .tx {
    flex: 1;
    min-width: 0;
    /* a command can span lines (a heredoc, a loop): its line breaks and indentation are part of it */
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .step.skipped .tx,
  .step.pending .tx {
    color: var(--text-faint);
  }
  .joiner {
    color: var(--text-faint);
  }
  .when {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0 10px 0 12px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .bad {
    color: var(--err);
  }
  .out-head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 12px 0;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .out-head:last-child {
    padding-bottom: 6px;
  }
  .more {
    margin-left: auto;
    color: var(--accent-2);
    font: inherit;
  }
  .more:hover {
    text-decoration: underline;
  }
  .tasks {
    padding: 4px;
  }
  .task-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 5px 8px;
    border-radius: var(--radius);
    text-align: left;
  }
  .task-row:hover:not(:disabled) {
    background: var(--hover-bg);
  }
  .tname {
    font-weight: 600;
    font-size: var(--fs-sm);
    flex: none;
  }
  .count {
    flex: none;
    font-size: var(--fs-xs);
  }
  /* find: the files it matched, strongest first, each with its passages */
  .find {
    padding: 6px 12px 8px;
    font-size: var(--fs-sm);
  }
  .find > .ask {
    padding-bottom: 6px;
    margin-bottom: 4px;
    border-bottom: 1px solid var(--border-soft);
  }
  .query {
    color: var(--text-dim);
  }
  .terms {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    margin-top: 3px;
    font-size: var(--fs-xs);
  }
  .scope {
    color: var(--text-dim);
    margin-right: 4px;
  }
  .kw {
    color: var(--text-dim);
    background: var(--bg-elev);
    border-radius: var(--radius);
    padding: 0 5px;
  }
  /* how strongly the file matched: green, amber, then grey */
  .hit {
    --tone: var(--text-faint);
    padding: 3px 0;
    font-size: var(--fs-xs);
  }
  .hit.strong {
    --tone: var(--ok);
  }
  .hit.mid {
    --tone: var(--warn);
  }
  .file {
    display: flex;
    align-items: center;
    gap: 8px;
    line-height: 1.6;
  }
  .bar {
    flex: none;
    width: 36px;
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--tone) calc(var(--s) * 100%), var(--border) 0);
  }
  .score {
    flex: none;
    color: var(--tone);
  }
  .path {
    min-width: 0;
    font: inherit;
    font-size: var(--fs-sm);
    text-align: left;
  }
  .dir {
    color: var(--text-faint);
  }
  .name {
    color: var(--text);
  }
  .hit .name {
    color: var(--tone);
  }
  .path:hover:enabled .name {
    text-decoration: underline;
  }
  .seen {
    margin-left: auto;
    flex: none;
    color: var(--text-faint);
  }
  /* its passages hang under the path, on a thread */
  .range {
    display: flex;
    gap: 10px;
    /* the thread under the bar's middle; the passage under the score */
    margin-left: 17px;
    padding: 1px 0 1px 26px;
    border-left: 1px solid var(--border);
    line-height: 1.6;
  }
  .literal {
    display: flex;
    align-items: baseline;
    gap: 2px;
    font-size: var(--fs-xs);
    line-height: 1.6;
  }
  .literal .path {
    flex: 0 1 auto;
    font-size: var(--fs-xs);
  }
  .literal .snippet {
    margin-left: 10px;
  }
  .lines {
    flex: none;
    color: var(--text-faint);
  }
  .snippet {
    min-width: 0;
    color: var(--text-dim);
    background: none;
    padding: 0;
  }
  /* a grep or glob: files under their top folder, the matching lines under each */
  .listing .root {
    margin: 4px 0 1px;
    color: var(--text-faint);
    font-size: var(--fs-xs);
  }
  .listing .hit {
    padding: 1px 0;
  }
  .listing .range {
    margin-left: 4px;
    padding-left: 12px;
  }
  .listing .lines {
    min-width: 3ch;
    text-align: right;
  }
  .range.ctx .snippet {
    color: var(--text-faint);
  }
  .find .out-head {
    padding: 8px 0 2px;
  }
  .later {
    margin: 8px 12px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .note {
    margin-top: 6px;
    font-size: var(--fs-xs);
    color: var(--warn);
  }
  .stats {
    margin-top: 6px;
    font-size: var(--fs-xs);
  }
</style>
