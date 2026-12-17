<script lang="ts">
  import type { Msg, Transcript } from '../lib/transcript'
  import { t } from '../lib/i18n.svelte'
  import type { Subagent } from '../lib/tab.svelte'
  import { contentText, tokens } from '../lib/format'
  import Markdown from './Markdown.svelte'
  import ToolCard from './ToolCard.svelte'
  import Tail from './Tail.svelte'
  import ImageViewer from './ImageViewer.svelte'
  import { dataUrl } from '../lib/images'
  import { getContext } from 'svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { svc, errorText } from '../lib/bridge'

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
  let viewing = $state<string | null>(null)

  const conversation = getContext<ConversationLinks | undefined>(conversationLinks)
  function openMentioned(path: string) {
    if (conversation) svc.OpenPath(conversation.cwd(), path).catch((e) => conversation.fail(t('message.linkFailed', { error: errorText(e) })))
  }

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
      <div class="prompt selectable">
        {userText}{#if images.length}<div class="shots" class:below={!!userText}>
            {#each images as img, i (i)}
              <button class="shot" onclick={() => (viewing = dataUrl(img))}><img alt={t('message.attachment')} src={dataUrl(img)} /></button>
            {/each}
          </div>{/if}
      </div>
    </div>
    {#if viewing}<ImageViewer src={viewing} onClose={() => (viewing = null)} />{/if}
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
      <div class="typing"><Tail /></div>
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
  .prompt {
    max-width: 78%;
    padding: 9px 14px;
    line-height: 1.6;
    background: var(--bg-elev2);
    border: 1px solid var(--border-soft);
    border-right: 2px solid var(--accent);
    border-radius: var(--radius);
    color: var(--text);
    white-space: pre-wrap;
    word-break: break-word;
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
    margin: 6px 0 12px;
  }
  .thinking {
    margin: 4px 0 8px;
    color: var(--text-dim);
  }
  .thinking summary {
    cursor: pointer;
    font: var(--fs-xs) var(--mono);
    color: var(--text-faint);
    list-style: none;
  }
  .thinking summary::before {
    content: '◇ ';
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
  .meta {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    font-size: var(--fs-xs);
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
  .note.error {
    background: color-mix(in srgb, var(--err) 8%, transparent);
    border-left: 2px solid var(--err);
    border-radius: 0;
    color: var(--err);
  }
  .note.info {
    color: var(--text-faint);
    padding: 2px 0;
    font: var(--fs-sm)/1.6 var(--mono);
  }
  .sys {
    margin: 6px 0;
    font-size: var(--fs-sm);
    color: var(--text-faint);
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
