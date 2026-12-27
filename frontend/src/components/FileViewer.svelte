<script lang="ts">
  // A file of the conversation, to read: an image, Markdown rendered or as
  // written, or a text with its line numbers. A link in it to another such file
  // shows that one here instead (lib/viewer.svelte.ts).
  import { mod } from '../lib/mac'
  import { setContext, tick } from 'svelte'
  import { errorText, svc } from '../lib/bridge'
  import { focusOnMount } from '../lib/focus'
  import { t } from '../lib/i18n.svelte'
  import { conversationLinks, type ConversationLinks } from '../lib/markdown'
  import { conversationFiles, openFile } from '../lib/open'
  import { dirname } from '../lib/paths'
  import { MAX_RENDERED, viewer, type ViewedFile } from '../lib/viewer.svelte'
  import ImageViewer from './ImageViewer.svelte'
  import Markdown from './Markdown.svelte'
  import Modal from './Modal.svelte'
  import SourceText from './SourceText.svelte'

  let { file }: { file: ViewedFile } = $props()

  const fail = (message: string) => (viewer.failure = message)
  // Relative links and images start from the file's folder, not the conversation's.
  setContext<ConversationLinks>(conversationLinks, conversationFiles(() => file.tab, () => dirname(file.path), () => [], fail))

  const close = () => viewer.close()
  const tooLong = $derived(file.text.length > MAX_RENDERED)
  let body = $state<HTMLElement>()

  function toggle() {
    viewer.source = !viewer.source
    if (body) body.scrollTop = 0
  }
  async function showInFolder() {
    viewer.failure = ''
    await svc.ShowInFolder(file.tab.id, file.path).catch((e) => fail(errorText(e)))
  }
  function openInEditor() {
    viewer.failure = ''
    openFile(file.tab, file.base, file.path, file, undefined, fail)
  }

  /** Goes to the start or the end. For a few frames: the end moves as the parts of a long text come near and are not as tall as guessed. */
  function jump(end: boolean, frames = 6) {
    if (!body) return
    body.scrollTop = end ? body.scrollHeight : 0
    if (frames) requestAnimationFrame(() => jump(end, frames - 1))
  }

  function keydown(e: KeyboardEvent) {
    if (e.altKey || e.shiftKey || !body) return
    // Not left to the engine: WebKitGTK animates these two, and stops halfway when a part it goes by changes height.
    if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      jump(e.key === 'End')
    }
    // The file, not the window around it.
    if (mod(e) && e.key.toLowerCase() === 'a' && !file.src) {
      e.preventDefault()
      getSelection()?.selectAllChildren(body)
    }
  }
</script>

<Modal onClose={close} place="tall" labelledby="viewer-name">
  <div class={['window', { wide: !!file.src }]}>
    <div class="bar">
      <h2 id="viewer-name" class="ellipsis" title={file.path}>{file.name}</h2>
      {#if file.kind === 'markdown'}
        <button class="btn ghost" disabled={tooLong} title={tooLong ? t('viewer.tooLong') : undefined} onclick={toggle}>{t(viewer.source ? 'viewer.rendered' : 'viewer.source')}</button>
      {/if}
      {#if (!file.src || file.svg) && !file.gone}
        <button class="btn ghost" onclick={openInEditor}>{t('plan.openEditor')}</button>
      {/if}
      <button class="btn ghost" disabled={file.gone} onclick={showInFolder}>{t('export.show')}</button>
      <button class="x" title={t('viewer.close')} aria-label={t('viewer.close')} onclick={close}>✕</button>
    </div>
    {#if file.gone}<div class="note">{t('viewer.gone')}</div>{/if}
    {#if viewer.failure}<div class="note bad" role="alert">{viewer.failure}</div>{/if}
    {#key file}
      <!-- The part that scrolls takes the focus, for the keys that scroll it. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div class={['body selectable', { picture: !!file.src }]} role="region" aria-labelledby="viewer-name" tabindex="0" data-autofocus bind:this={body} {@attach focusOnMount} onkeydown={keydown}>
        {#if file.src}
          <ImageViewer src={file.src} alt={file.name} inside />
        {:else if !file.text}
          <div class="faint empty">{t('viewer.empty')}</div>
        {:else if viewer.source}
          <SourceText source={file.source!} line={file.line} root={body} />
        {:else}
          <div class="prose"><Markdown text={file.text} /></div>
        {/if}
      </div>
    {/key}
  </div>
</Modal>

<style>
  .window {
    width: 960px;
    max-width: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-elev);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
  }
  .window.wide {
    width: 100%;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 8px 10px 8px 16px;
    border-bottom: 1px solid var(--border-soft);
  }
  h2 {
    flex: 1;
    min-width: 0;
    margin: 0;
    font-size: var(--fs-md);
    font-weight: 600;
  }
  .bar button {
    flex: none;
  }
  .x {
    color: var(--text-dim);
    padding: 2px 6px;
  }
  .x:hover {
    color: var(--hover-fg);
  }
  .note {
    padding: 6px 16px;
    font-size: var(--fs-sm);
    color: var(--warn);
    border-bottom: 1px solid var(--border-soft);
    overflow-wrap: anywhere;
  }
  .note.bad {
    color: var(--err);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--bg);
  }
  .body:focus-visible {
    outline-offset: -2px;
  }
  .picture {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
    overflow: hidden;
  }
  .prose {
    padding: 14px 20px 20px;
  }
  .empty {
    padding: 14px 20px;
  }
</style>
