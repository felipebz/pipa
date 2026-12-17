<script module lang="ts">
  // Cards the user opened or closed, by tool call: a reply far from the view
  // shows as text and its cards come back as they were left.
  const toggled = new Map<string, boolean>()
</script>

<script lang="ts">
  import { untrack } from 'svelte'
  import type { ToolRun } from '../lib/transcript'
  import type { Subagent } from '../lib/tab.svelte'
  import { diffStats, editPreview, evalCells, highlightDiff, parseArgs, parseDiff, parseNumbered, resultImages, resultText, shellSteps, splitCommand, toolLabel, toolSummary } from '../lib/tools'
  import { dataUrl } from '../lib/images'
  import ImageViewer from './ImageViewer.svelte'
  import { duration } from '../lib/format'
  import { highlight, highlightLines, langForPath, svgDataUrl } from '../lib/markdown'
  import { t, tn } from '../lib/i18n.svelte'
  import Kite from './Kite.svelte'
  import { phasesFrom, progress } from '../lib/todos'

  let {
    run,
    block,
    subagents = [],
    onOpenSubagent,
  }: {
    run?: ToolRun
    block?: any
    subagents?: Subagent[]
    onOpenSubagent?: (id: string) => void
  } = $props()

  const name = $derived(run?.name ?? block?.name ?? 'tool')
  const args = $derived(parseArgs(run, block))
  const status = $derived(run?.status ?? 'pending')
  // bash: the commands as omp ran them, from the trace it streams while they run;
  // without one (a call moved to the background), the command split by hand.
  const details = $derived(run?.result?.details ?? run?.partial?.details)
  const steps = $derived(
    name === 'bash' ? (shellSteps(details?.trace, status === 'running' || status === 'pending') ?? splitCommand(args.command ?? '')) : null,
  )
  const stepsHtml = $derived(steps?.map((s) => highlight(s.text, 'bash')) ?? [])
  const exitCode = $derived(status === 'done' || status === 'error' ? details?.trace?.status : undefined)
  // todo: the panel above the composer shows the list; the card only says how far it got.
  const todoProgress = $derived(name === 'todo' && Array.isArray(details?.phases) ? progress(phasesFrom(details.phases)) : null)
  const summary = $derived(
    todoProgress
      ? t('todo.updated', { done: todoProgress.done, total: todoProgress.total })
      : steps && steps.length > 1
        ? `${steps[0].text} ${tn('tool.moreCommands', steps.length - 1)}`
        : toolSummary(name, args, status),
  )
  const output = $derived(resultText(run?.result ?? run?.partial))
  let viewing = $state<string | null>(null)
  const diff = $derived(run?.result?.details?.diff ? parseDiff(run.result.details.diff) : null)
  const stats = $derived(diff ? diffStats(diff) : null)
  // The file the tool works on names the language: edit takes it from its input.
  const lang = $derived(langForPath(name === 'edit' ? toolSummary('edit', args) : args.path))
  // Until omp applies an edit, its input shows what it will change.
  const diffLines = $derived(diff ?? (name === 'edit' && typeof args.input === 'string' ? editPreview(args.input) : null))
  const diffHtml = $derived(diffLines ? highlightDiff(diffLines, lang) : [])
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
  // An SVG that does not load is left out rather than shown as a broken image.
  let broken = $state<string[]>([])
  const children = $derived(subagents.filter((s) => s.parentToolCallId && s.parentToolCallId === (run?.id ?? block?.id)))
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
  const open = $derived(manual ?? (name === 'edit' || name === 'task' || (name === 'bash' && status === 'running') || status === 'error'))
</script>

<div class="tool" class:error={status === 'error'}>
  <button class="head" onclick={toggle}>
    <span class="st">
      {#if status === 'running' || status === 'pending'}
        <Kite size={10} flying />
      {:else if status === 'error'}
        <span class="ico err">✕</span>
      {:else}
        <span class="ico ok">✓</span>
      {/if}
    </span>
    <span class="name">{toolLabel(name)}</span>
    {#if run?.intent}<span class="intent ellipsis">{run.intent}</span>{/if}
    <span class="sum mono ellipsis">{summary}</span>
    {#if stats}
      <span class="mono add">+{stats.add}</span><span class="mono del">−{stats.del}</span>
    {/if}
    <span class="faint time">{elapsed}</span>
    <span class="chev" class:open>›</span>
  </button>

  {#if shots.some((s) => !broken.includes(s))}
    <div class="shots">
      {#each shots as src, i (i)}
        {#if !broken.includes(src)}
          <button class="shot" onclick={() => (viewing = src)} title={t('tool.enlarge')}>
            <img alt={t('tool.image')} {src} class:svg={src.startsWith('data:image/svg')} onerror={() => (broken = [...broken, src])} />
          </button>
        {/if}
      {/each}
    </div>
    <ImageViewer src={viewing} onClose={() => (viewing = null)} />
  {/if}

  {#if open}
    <div class="body selectable">
      {#if name === 'task'}
        <div class="tasks">
          {#each (args.tasks ?? []) as task, i (i)}
            {@const s = children.find((c) => c.id === task.name) ?? children[i]}
            <button class="task-row" onclick={() => s && onOpenSubagent?.(s.id)} disabled={!s}>
              <span class="dot" class:busy={s && (s.status === 'started' || s.status === 'running')} class:ok={s?.status === 'completed'} class:err={s?.status === 'failed'} class:warn={s?.status === 'aborted'}></span>
              <span class="tname">{task.name ?? s?.id ?? `#${i + 1}`}</span>
              <span class="dim ellipsis">{task.task ?? task.assignment ?? ''}</span>
            </button>
          {/each}
        </div>
        <!-- The task result is written for the model (job ids, proc:// tips); keep it one click away. -->
        {#if output}
          <details class="raw" open={status === 'error'}>
            <summary>{t('tool.output')}</summary>
            <pre class="out mono" class:err-out={status === 'error'}>{output}</pre>
          </details>
        {/if}
      {:else if diffLines}
        <div class="diff mono">
          {#each diffLines as l, i (i)}
            <div class="dl" class:a={l.kind === '+'} class:d={l.kind === '-'}>
              <span class="ln">{l.num}</span><span class="sg">{l.kind === ' ' ? '' : l.kind}</span><span class="tx hljs">{@html diffHtml[i]}</span>
            </div>
          {/each}
        </div>
        {#if !diff && status === 'error' && output}<pre class="out mono err-out">{output}</pre>{/if}
      {:else if numbered}
        <div class="diff mono">
          {#if numbered.header}<div class="dl faint"><span class="ln"></span><span class="sg"></span><span class="tx">{numbered.header}</span></div>{/if}
          {#each numbered.lines as l, i (i)}
            <div class="dl"><span class="ln">{l.num}</span><span class="sg"></span><span class="tx hljs">{@html numberedHtml[i]}</span></div>
          {/each}
        </div>
      {:else if name === 'write' && args.content}
        <pre class="out mono"><code class="hljs">{@html highlight(args.content, lang)}</code></pre>
        {#if status === 'error' && output}<pre class="out mono err-out">{output}</pre>{/if}
      {:else if name === 'bash'}
        {#if steps}
          <div class="steps mono">
            {#each steps as s, i (i)}
              <div class="step {s.state}">
                <span class="sg">{i === 0 ? '$' : ''}</span>
                <span class="tx hljs">{@html stepsHtml[i]}{#if s.joiner}<span class="joiner">{' ' + s.joiner}</span>{/if}</span>
                <span class="when">
                  {#if s.state === 'fail' && s.code != null}<span class="bad">{t('tool.exitCode', { code: s.code })}</span>{/if}
                  {#if s.state === 'running'}<Kite size={9} flying />{:else if s.ms != null}{duration(s.ms)}{/if}
                </span>
              </div>
            {/each}
          </div>
        {:else}
          <pre class="out mono cmd"><code class="hljs">$ {@html highlight(args.command ?? '', 'bash')}</code></pre>
        {/if}
        {#if output || exitCode != null}
          <div class="out-head mono">
            <span>{t('tool.shellOutput')}</span>
            {#if exitCode}<span class="bad">{t('tool.exitCode', { code: exitCode })}</span>{/if}
            {#if shellOut.hidden}<button class="more" onclick={() => (fullOutput = true)}>{tn('tool.earlierLines', shellOut.hidden)}</button>{/if}
          </div>
          {#if output}<pre class="out mono">{shellOut.text}</pre>{/if}
        {/if}
      {:else if name === 'eval'}
        {#each cells as cell, i (i)}
          {@const out = tail(cell.output)}
          {#if cells.length > 1}<div class="out-head mono"><span>{cell.title || `#${i + 1}`}</span></div>{/if}
          <pre class="out mono cmd"><code class="hljs">{@html highlight(cell.code, cell.language)}</code></pre>
          {#if cell.output || cell.failed || cell.running}
            <div class="out-head mono">
              <span>{t('tool.shellOutput')}</span>
              {#if cell.failed}<span class="bad">{t('tool.evalFailed')}</span>{/if}
              {#if cell.running}<Kite size={9} flying />{:else if cell.ms != null}<span>{duration(cell.ms)}</span>{/if}
              {#if out.hidden}<button class="more" onclick={() => (fullOutput = true)}>{tn('tool.earlierLines', out.hidden)}</button>{/if}
            </div>
            {#if cell.output}<pre class="out mono" class:err-out={cell.failed}>{out.text}</pre>{/if}
          {/if}
        {/each}
      {:else}
        {#if Object.keys(args).length}
          <pre class="out mono args">{JSON.stringify(args, null, 2)}</pre>
        {/if}
        {#if output}<pre class="out mono" class:err-out={status === 'error'}>{output}</pre>{/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  /* One line in the log; the body hangs below it on a thread. */
  .tool {
    margin: 2px 0 2px -6px;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 26px;
    padding: 0 6px;
    border-radius: var(--radius);
    text-align: left;
    font-family: var(--mono);
    font-size: var(--fs-sm);
  }
  .head:hover {
    background: var(--bg-elev);
  }
  .tool.error .name {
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
  .ico.ok {
    color: var(--ok);
  }
  .ico.err {
    color: var(--err);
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
    margin: 2px 0 8px 13px;
    border-left: 1px solid var(--border);
    max-height: 420px;
    overflow: auto;
  }
  .raw summary {
    cursor: pointer;
    list-style: none;
    padding: 2px 12px 4px;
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
    border-bottom: 1px solid var(--border-soft);
  }
  pre.args {
    color: var(--text-faint);
  }
  .err-out {
    color: var(--err) !important;
  }
  .diff {
    padding: 6px 0;
    font-size: var(--fs-sm);
    line-height: 1.55;
  }
  .dl {
    display: flex;
    white-space: pre;
  }
  .dl.a {
    background: var(--add);
  }
  .dl.d {
    background: var(--del);
  }
  .ln {
    width: 44px;
    text-align: right;
    padding-right: 8px;
    color: var(--text-faint);
    flex: none;
  }
  .sg {
    width: 14px;
    flex: none;
    color: var(--text-faint);
  }
  .dl.a .sg {
    color: var(--ok);
  }
  .dl.d .sg {
    color: var(--err);
  }
  .tx {
    white-space: pre-wrap;
    word-break: break-word;
    padding-right: 10px;
  }
  .shots {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 4px 0 6px 28px;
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
    border-bottom: 1px solid var(--border-soft);
  }
  .step {
    display: flex;
    align-items: baseline;
  }
  .step .tx {
    flex: 1;
    min-width: 0;
  }
  .step.skipped .tx,
  .step.pending .tx {
    opacity: 0.45;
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
    background: var(--bg-hover);
  }
  .tname {
    font-weight: 600;
    font-size: var(--fs-sm);
    flex: none;
  }
</style>
