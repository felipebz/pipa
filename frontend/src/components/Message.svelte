<script lang="ts">
  import type { Msg, Transcript } from '../lib/transcript'
  import { t } from '../lib/i18n.svelte'
  import type { Subagent } from '../lib/tab.svelte'
  import { contentText, tokens } from '../lib/format'
  import Markdown from './Markdown.svelte'
  import ToolCard from './ToolCard.svelte'

  let {
    msg,
    transcript,
    subagents = [],
    onOpenSubagent,
  }: {
    msg: Msg
    transcript: Transcript
    subagents?: Subagent[]
    onOpenSubagent?: (id: string) => void
  } = $props()

  const blocks = $derived(Array.isArray(msg.content) ? msg.content : [{ type: 'text', text: String(msg.content ?? '') }])
  const userText = $derived(msg.role === 'user' ? contentText(msg.content) : '')
  const images = $derived(Array.isArray(msg.content) ? msg.content.filter((b: any) => b?.type === 'image') : [])
  let copied = $state(false)

  function copyAll() {
    void navigator.clipboard.writeText(contentText(msg.content))
    copied = true
    setTimeout(() => (copied = false), 1200)
  }
</script>

{#if msg.role === 'user' && msg.attribution === 'agent'}
  <details class="sys">
    <summary>{t('message.internal')}</summary>
    <div class="sys-body selectable">{userText}</div>
  </details>
{:else if msg.role === 'user'}
  {#if userText || images.length}
    <div class="user">
      <div class="bubble selectable">
        {userText}
        {#each images as img, i (i)}
          <img alt={t('message.attachment')} src={`data:${img.mimeType};base64,${img.data}`} />
        {/each}
      </div>
    </div>
  {/if}
{:else if msg.role === 'assistant'}
  <div class="assistant">
    {#each blocks as b, i (i)}
      {#if b?.type === 'thinking' && b.thinking}
        <details class="thinking" open={msg.streaming && i === blocks.length - 1}>
          <summary>{msg.streaming && i === blocks.length - 1 ? t('message.thinkingLive') : t('message.thinking')}</summary>
          <div class="think-body selectable">{b.thinking}</div>
        </details>
      {:else if b?.type === 'text' && b.text}
        <Markdown text={b.text} />
      {:else if b?.type === 'toolCall'}
        <ToolCard run={transcript.tools[b.id]} block={b} {subagents} {onOpenSubagent} />
      {/if}
    {/each}
    {#if msg.streaming && blocks.length === 0}
      <div class="typing"><span></span><span></span><span></span></div>
    {/if}
    {#if !msg.streaming && msg.stopReason && msg.stopReason !== 'toolUse' && contentText(msg.content)}
      <div class="meta">
        <button class="chip" onclick={copyAll}>{copied ? t('message.copied') : t('message.copy')}</button>
        {#if msg.model}<span class="faint">{msg.model}</span>{/if}
        {#if msg.usage?.output}<span class="faint">· {t('message.tokens', { n: tokens(msg.usage.output) })}</span>{/if}
        {#if msg.stopReason === 'aborted'}<span class="warn">· {t('message.aborted')}</span>{/if}
      </div>
    {/if}
  </div>
{:else if msg.role === 'command'}
  <pre class="note command mono selectable">{msg.content}</pre>
{:else if msg.role === 'error'}
  <div class="note error selectable">{msg.content}</div>
{:else if msg.role === 'info'}
  <div class="note info">{msg.content}</div>
{:else if msg.role === 'bashExecution'}
  <pre class="note command mono selectable">$ {(msg as any).content}</pre>
{:else if msg.role !== 'toolResult' && msg.display !== false && contentText(msg.content)}
  <details class="sys">
    <summary>{msg.customType ? t('message.notice', { type: msg.customType }) : t('message.systemNotice')}</summary>
    <div class="sys-body selectable">{contentText(msg.content)}</div>
  </details>
{/if}

<style>
  .user {
    display: flex;
    justify-content: flex-end;
    margin: 18px 0 10px;
  }
  .bubble {
    max-width: 78%;
    background: var(--bg-elev2);
    border: 1px solid var(--border-soft);
    border-radius: 14px 14px 4px 14px;
    padding: 8px 13px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .bubble img {
    display: block;
    max-width: 240px;
    border-radius: 6px;
    margin-top: 6px;
  }
  .assistant {
    margin: 6px 0 14px;
  }
  .thinking {
    margin: 4px 0 8px;
    color: var(--text-dim);
  }
  .thinking summary {
    cursor: pointer;
    font-size: 12.5px;
    color: var(--text-faint);
    list-style: none;
  }
  .thinking summary::before {
    content: '◇ ';
  }
  .think-body {
    white-space: pre-wrap;
    font-size: 12.5px;
    border-left: 2px solid var(--border);
    padding: 2px 0 2px 10px;
    margin-top: 4px;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    font-size: 11.5px;
    opacity: 0;
    transition: opacity 0.15s;
  }
  .assistant:hover .meta {
    opacity: 1;
  }
  .warn {
    color: var(--warn);
  }
  .note {
    margin: 8px 0;
    padding: 8px 12px;
    border-radius: var(--radius);
    font-size: 12.5px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .note.command {
    background: var(--bg-elev);
    border: 1px solid var(--border-soft);
    color: var(--text-dim);
  }
  .note.error {
    background: rgba(240, 113, 120, 0.08);
    border: 1px solid rgba(240, 113, 120, 0.3);
    color: #f3a3a8;
  }
  .note.info {
    color: var(--text-faint);
    padding: 2px 0;
  }
  .sys {
    margin: 6px 0;
    font-size: 12px;
    color: var(--text-faint);
  }
  .sys summary {
    cursor: pointer;
    list-style: none;
  }
  .sys summary::before {
    content: '› ';
  }
  .sys[open] summary::before {
    content: '⌄ ';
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
    font-size: 11.5px;
  }
  .typing {
    display: flex;
    gap: 4px;
    padding: 6px 0;
  }
  .typing span {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--text-faint);
    animation: pulse 1s infinite;
  }
  .typing span:nth-child(2) {
    animation-delay: 0.15s;
  }
  .typing span:nth-child(3) {
    animation-delay: 0.3s;
  }
</style>
