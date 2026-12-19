<script lang="ts">
  // The images and files attached to the next message: each removable, an image opens big.
  import type { TabState } from '../lib/tab.svelte'
  import { t } from '../lib/i18n.svelte'
  import { bytes } from '../lib/format'
  import { dataUrl } from '../lib/images'
  import Icon from './Icon.svelte'
  import ImageViewer from './ImageViewer.svelte'

  let { tab }: { tab: TabState } = $props()

  /** the image shown big, as a data URL */
  let viewing = $state<string | null>(null)
</script>

<div class="thumbs">
  {#each tab.draft.images as a, i (i)}
    <div class="thumb">
      <button class="open" onclick={() => (viewing = dataUrl(a))} title={a.name || t('message.attachment')}>
        <img src={dataUrl(a)} alt={a.name || t('message.attachment')} />
      </button>
      <button class="rm" onclick={() => tab.draft.images.splice(i, 1)} title={t('composer.removeImage')} aria-label={t('composer.removeImage')}>✕</button>
    </div>
  {/each}
  {#each tab.draft.files as f, i (i)}
    <div class="file-chip" title={f.pathOnly ? t('composer.filePathHint', { path: f.path ?? '' }) : f.path ? t('composer.fileHint', { path: f.path }) : t('composer.fileInlineHint')}>
      <Icon name="file" size={13} />
      <span class="fname ellipsis">{f.name}</span>
      <span class="fsize faint">{bytes(f.size) || '0 B'}</span>
      {#if f.pathOnly}<span class="fkind faint">{t('composer.filePathOnly')}</span>{/if}
      <button class="frm" onclick={() => tab.draft.files.splice(i, 1)} title={t('composer.removeFile')} aria-label={`${t('composer.removeFile')} ${f.name}`}>✕</button>
    </div>
  {/each}
</div>

<ImageViewer src={viewing} onClose={() => (viewing = null)} />

<style>
  .thumbs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px 0 30px;
  }
  .thumb {
    position: relative;
  }
  .thumb .open {
    display: block;
    cursor: zoom-in;
  }
  .thumb img {
    display: block;
    width: 64px;
    height: 64px;
    object-fit: cover;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
  }
  .thumb .rm {
    position: absolute;
    top: -6px;
    right: -6px;
    width: 18px;
    height: 18px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: calc(10px * var(--ui-scale));
    color: var(--text);
    background: var(--bg-active);
    border: 1px solid var(--border);
    border-radius: 50%;
  }
  .thumb .rm:hover {
    background: var(--err);
    color: var(--accent-ink);
  }
  /* a text file: its name and size, removable */
  .file-chip {
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 280px;
    height: 28px;
    padding: 0 4px 0 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--bg);
    font-size: var(--fs-sm);
    color: var(--text-dim);
    align-self: flex-end;
  }
  .file-chip .fname {
    min-width: 0;
    color: var(--text);
  }
  .file-chip .fsize {
    flex: none;
    font-size: var(--fs-xs);
  }
  .file-chip .fkind {
    flex: none;
    font-size: var(--fs-xs);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 4px;
  }
  .file-chip .frm {
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    font-size: calc(10px * var(--ui-scale));
    color: var(--text-dim);
  }
  .file-chip .frm:hover {
    background: var(--err);
    color: var(--accent-ink);
  }
</style>
