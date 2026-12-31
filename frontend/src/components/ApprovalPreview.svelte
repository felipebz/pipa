<script lang="ts">
  // What an approval request approves, from the call's arguments: an edit's
  // diff, the file a write makes, the whole shell command, the code of an
  // eval; the arguments for the rest. A call made inside another (a tool an
  // eval cell calls) shows the request's own text first, then the call it runs in.
  import type { ToolRun } from '../lib/transcript'
  import { editPreview, evalCells, toolLabel, toolSummary } from '../lib/tools'
  import { highlight, langForPath, type TabOrigin } from '../lib/markdown'
  import { taskItems } from '../lib/permission'
  import { callWhen, SCHEDULE } from '../lib/schedule'
  import { t } from '../lib/i18n.svelte'
  import { openable, openHint, openTarget, targetOf } from '../lib/open'
  import DiffView from './DiffView.svelte'
  import Markdown from './Markdown.svelte'

  let { run, nested, tab, cwd, onFail }: { run: ToolRun; nested?: string; tab: TabOrigin; cwd: string; onFail?: (message: string) => void } = $props()

  const args = $derived(run.args && typeof run.args === 'object' ? run.args : {})
  const path = $derived(run.name === 'edit' ? toolSummary('edit', args) : typeof args.path === 'string' ? args.path : '')
  const lang = $derived(langForPath(path))
  const diff = $derived(run.name === 'edit' && typeof args.input === 'string' ? editPreview(args.input) : null)
  const target = $derived(run.name === 'edit' ? openable(tab, targetOf('edit', path)) : null)
  const open = $derived(onFail && target ? (line: number, e: MouseEvent) => openTarget(tab, cwd, target, { line }, e, onFail) : undefined)
  const cells = $derived(run.name === 'eval' ? evalCells(args, undefined, '') : [])
  const tasks = $derived(run.name === 'task' ? taskItems(args) : [])
</script>

<div class="preview selectable">
  {#if nested}
    <div class="asked">
      <div class="label">{t('permission.asked')}</div>
      <pre class="mono">{nested}</pre>
    </div>
    <div class="label">{t('permission.inside', { tool: toolLabel(run.name) })}</div>
  {/if}
  {#if run.name === 'edit' && diff}
    {@render fileName()}
    <DiffView lines={diff} {lang} onLine={target && 'file' in target ? open : undefined} />
  {:else if run.name === 'write' && typeof args.content === 'string'}
    <div class="file mono">{path}</div>
    <pre class="code mono"><code class="hljs">{@html highlight(args.content, lang)}</code></pre>
  {:else if run.name === 'bash' && typeof args.command === 'string'}
    <div class="file mono">{t('permission.in', { dir: typeof args.cwd === 'string' && args.cwd ? args.cwd : cwd })}</div>
    <pre class="code mono wrap"><code class="hljs">$ {@html highlight(args.command, 'bash')}</code></pre>
  {:else if tasks.length}
    <!-- Subagents run in yolo mode: approving the task approves all they do. -->
    <div class="asked warn">{t('permission.taskWarning')}</div>
    {#if typeof args.context === 'string' && args.context.trim()}
      <div class="label">{t('permission.taskContext')}</div>
      <div class="prose"><Markdown text={args.context} /></div>
    {/if}
    {#each tasks as task, i (i)}
      <div class="task">
        <div class="file mono">
          <strong>{task.name ?? `#${i + 1}`}</strong> · {[
            task.agent,
            task.model,
            task.effort && t('permission.taskEffort', { effort: task.effort }),
            task.isolated ? t('permission.taskIsolated') : t('permission.taskIn', { dir: cwd }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {#if task.text}<div class="prose"><Markdown text={task.text} /></div>{/if}
      </div>
    {/each}
  {:else if cells.length}
    {#each cells as cell, i (i)}
      {#if cells.length > 1 || cell.title}<div class="file mono">{cell.title || `#${i + 1}`}</div>{/if}
      <pre class="code mono"><code class="hljs">{@html highlight(cell.code, cell.language)}</code></pre>
    {/each}
  {:else if run.name === SCHEDULE && callWhen(args)}
    <div class="file">{callWhen(args)}</div>
    {#if typeof args.prompt === 'string'}<pre class="code wrap">{args.prompt}</pre>{/if}
  {:else if Object.keys(args).length}
    <pre class="code mono wrap">{JSON.stringify(args, null, 2)}</pre>
  {/if}
</div>

<!-- The file an edit changes, which opens in the editor; a write's may not exist yet, and where one of omp's own places is on disk only the result says. -->
{#snippet fileName()}
  {#if open && target}
    <div class="file mono"><button class="open" title={openHint(target)} onclick={(e) => open(1, e)}>{path}</button></div>
  {:else}
    <div class="file mono">{path}</div>
  {/if}
{/snippet}

<style>
  /* Long previews scroll here; the options below stay in view. */
  .preview {
    max-height: min(46vh, 440px);
    overflow: auto;
    margin-bottom: 10px;
    border: 1px solid var(--border-soft);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .label,
  .file {
    padding: 5px 10px;
    font-size: var(--fs-xs);
    color: var(--text-faint);
  }
  .file {
    border-bottom: 1px solid var(--border-soft);
  }
  .open {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  .open:hover {
    color: var(--hover-fg);
    text-decoration: underline;
  }
  .asked {
    border-bottom: 1px solid var(--border-soft);
    background: color-mix(in srgb, var(--warn) 7%, transparent);
  }
  .asked .label {
    color: var(--warn);
  }
  .asked pre {
    margin: 0;
    padding: 0 10px 8px;
    white-space: pre-wrap;
    word-break: break-word;
    font-size: var(--fs-sm);
    color: var(--text);
  }
  pre.code {
    margin: 0;
    padding: 8px 10px;
    font-size: var(--fs-sm);
    line-height: 1.55;
    tab-size: 4;
  }
  pre.wrap {
    white-space: pre-wrap;
    word-break: break-word;
  }
  .warn {
    padding: 6px 10px;
    font-size: var(--fs-sm);
    color: var(--warn);
  }
  .prose {
    padding: 6px 12px 8px;
    font-size: var(--fs-sm);
  }
  .task {
    border-top: 1px solid var(--border-soft);
  }
</style>
